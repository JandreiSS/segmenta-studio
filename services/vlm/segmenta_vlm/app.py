"""API HTTP do serviço de pré-anotação.

Hoje roda dentro do app de desktop, ouvindo só em 127.0.0.1, protegido por um token que
o Electron sorteia a cada abertura. O mesmo código pode rodar num servidor com GPU: aí a
autenticação passa a ser o token de sessão do Supabase (SEGMENTA_VLM_SUPABASE_URL).
"""

from __future__ import annotations

import hmac
import io
import json
import logging
import os
import time
from dataclasses import asdict

import httpx
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, ImageOps

from .engine import Engines, Example, Prompt

log = logging.getLogger("segmenta_vlm")

MAX_UPLOAD_MB = float(os.environ.get("SEGMENTA_VLM_MAX_UPLOAD_MB", "60"))
MAX_PROMPTS = 20  # o projeto tem até 20 classes ativas (R-24)
MAX_EXAMPLES = 200
Image.MAX_IMAGE_PIXELS = 200_000_000  # lâminas grandes, mas não infinitas


def _origins() -> list[str]:
    raw = os.environ.get("SEGMENTA_VLM_CORS_ORIGINS", "app://segmenta,http://localhost:8081")
    return [o.strip() for o in raw.split(",") if o.strip()]


def create_app(engines: Engines) -> FastAPI:
    app = FastAPI(title="Segmenta Studio · pré-anotação", version="0.1.0", docs_url=None, redoc_url=None)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_origins(),
        allow_methods=["GET", "POST"],
        allow_headers=["Authorization", "Content-Type"],
    )

    local_token = os.environ.get("SEGMENTA_VLM_TOKEN", "")
    supabase_url = os.environ.get("SEGMENTA_VLM_SUPABASE_URL", "").rstrip("/")
    supabase_key = os.environ.get("SEGMENTA_VLM_SUPABASE_KEY", "")
    if not local_token and not supabase_url:
        log.warning("Sem SEGMENTA_VLM_TOKEN nem SEGMENTA_VLM_SUPABASE_URL: a API está SEM autenticação.")
    seen: dict[str, float] = {}  # tokens do Supabase já conferidos, por 60 s

    async def auth(authorization: str = Header(default="")) -> None:
        token = authorization.removeprefix("Bearer ").strip()
        if local_token and token and hmac.compare_digest(token, local_token):
            return
        if supabase_url and token:
            now = time.time()
            if seen.get(token, 0) > now:
                return
            async with httpx.AsyncClient(timeout=10) as client:
                r = await client.get(
                    f"{supabase_url}/auth/v1/user",
                    headers={"Authorization": f"Bearer {token}", "apikey": supabase_key},
                )
            if r.status_code == 200:
                if len(seen) > 1000:
                    seen.clear()
                seen[token] = now + 60
                return
        if not local_token and not supabase_url:
            return
        raise HTTPException(status_code=401, detail="Não autorizado.")

    @app.get("/health")
    def health() -> dict:
        return {"ok": True}

    @app.get("/status", dependencies=[Depends(auth)])
    def status() -> dict:
        return engines.status()

    @app.post("/models/{name}/download", dependencies=[Depends(auth)])
    def download_model(name: str) -> dict:
        try:
            if name == "yoloe":
                return engines.download_yoloe()
            if name in ("dinov2", "dinov3"):
                return engines.download_dino(name)
        except Exception as e:  # sem internet, disco cheio, repositório fechado (DINOv3 sem aceite)
            log.exception("Falha ao baixar %s", name)
            hint = " Para o DINOv3, aceite a licença no Hugging Face e defina HF_TOKEN." if name == "dinov3" else ""
            raise HTTPException(status_code=502, detail=f"Não foi possível baixar o modelo: {e}.{hint}") from e
        raise HTTPException(status_code=404, detail="Modelo desconhecido.")

    @app.post("/predict", dependencies=[Depends(auth)])
    def predict(
        file: UploadFile = File(...),
        engine: str = Form("yoloe"),
        mode: str = Form("texto"),
        prompts: str = Form("[]"),
        examples: str = Form("[]"),
        conf: float = Form(0.25),
        imgsz: int = Form(1024),
        shape: str = Form("polygon"),
        sensitivity: float = Form(0.5),
    ) -> dict:
        data = file.file.read(int(MAX_UPLOAD_MB * 1024 * 1024) + 1)
        if len(data) > MAX_UPLOAD_MB * 1024 * 1024:
            raise HTTPException(status_code=413, detail=f"Imagem maior que {MAX_UPLOAD_MB:g} MB.")
        try:
            img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
        except Exception as e:
            raise HTTPException(status_code=400, detail="Arquivo não é uma imagem válida.") from e

        conf = min(max(conf, 0.01), 0.95)
        imgsz = min(max(int(imgsz) // 32 * 32, 320), 2048)
        polygons = shape == "polygon"
        try:
            prompt_list = [Prompt(key=str(p["key"]), text=str(p["text"])) for p in json.loads(prompts) if str(p.get("text", "")).strip()]
            example_list = [
                Example(key=str(e["key"]), x=float(e["x"]), y=float(e["y"]), width=float(e["width"]), height=float(e["height"]))
                for e in json.loads(examples)
            ]
        except (ValueError, KeyError, TypeError) as e:
            raise HTTPException(status_code=400, detail="prompts ou examples inválidos.") from e
        example_list = [e for e in example_list if e.width > 0 and e.height > 0]

        try:
            if engine == "sam3":
                if not prompt_list or len(prompt_list) > MAX_PROMPTS:
                    raise HTTPException(status_code=400, detail=f"Informe de 1 a {MAX_PROMPTS} descrições.")
                result = engines.sam3_text(img, prompt_list, conf, polygons)
            elif engine in ("dinov2", "dinov3"):
                if not example_list or len(example_list) > MAX_EXAMPLES:
                    raise HTTPException(status_code=400, detail=f"Marque de 1 a {MAX_EXAMPLES} exemplos.")
                result = engines.dino_examples(img, example_list, engine, min(max(sensitivity, 0.0), 1.0), polygons)
            elif engine == "yoloe" and mode == "exemplos":
                if not example_list or len(example_list) > MAX_EXAMPLES:
                    raise HTTPException(status_code=400, detail=f"Marque de 1 a {MAX_EXAMPLES} exemplos.")
                result = engines.yoloe_examples(img, example_list, conf, imgsz, polygons)
            elif engine == "yoloe":
                if not prompt_list or len(prompt_list) > MAX_PROMPTS:
                    raise HTTPException(status_code=400, detail=f"Informe de 1 a {MAX_PROMPTS} descrições.")
                result = engines.yoloe_text(img, prompt_list, conf, imgsz, polygons)
            else:
                raise HTTPException(status_code=400, detail="Motor desconhecido.")
        except FileNotFoundError as e:
            raise HTTPException(status_code=409, detail=str(e)) from e

        out = asdict(result)
        if not polygons:
            for d in out["detections"]:
                d["polygon"] = None
        return out

    return app
