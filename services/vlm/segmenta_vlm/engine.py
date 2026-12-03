"""Motores de pré-anotação: YOLOE (texto ou exemplos), DINOv2/DINOv3 + SAM 2.1 (exemplos)
e SAM 3 (texto, opcional).

Tudo que sai daqui está em porcentagem da imagem (0 a 100), o mesmo sistema de
coordenadas das marcações do app (docs/02-arquitetura.md, D5): caixa com x, y no
canto superior esquerdo; polígono com a lista de pontos.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

log = logging.getLogger("segmenta_vlm")

# Pesos do YOLOE baixados da release do ultralytics na primeira vez que o modelo é usado.
DEFAULT_YOLOE = "yoloe-26s-seg.pt"
# Pesos do SAM 3 são liberados sob pedido no Hugging Face: o usuário copia o arquivo
# para a pasta de modelos; sem ele, o motor SAM 3 fica indisponível.
SAM3_FILES = ("sam3.1_multiplex.pt", "sam3.pt")

MAX_POLYGON_POINTS = 48


@dataclass
class Prompt:
    key: str  # chave da classe no projeto
    text: str  # o que o modelo procura (ex.: "brown cell nucleus")


@dataclass
class Example:
    key: str
    # Caixa do exemplo em % da imagem.
    x: float
    y: float
    width: float
    height: float


@dataclass
class Detection:
    key: str
    conf: float | None
    box: dict
    polygon: list[dict] | None = None


@dataclass
class Result:
    engine: str
    model: str
    width: int
    height: int
    ms: int
    detections: list[Detection] = field(default_factory=list)


def _pct_box(x1: float, y1: float, x2: float, y2: float, w: int, h: int) -> dict:
    return {
        "x": round(100 * x1 / w, 3),
        "y": round(100 * y1 / h, 3),
        "width": round(100 * (x2 - x1) / w, 3),
        "height": round(100 * (y2 - y1) / h, 3),
    }


def _pct_polygon(xy: np.ndarray, w: int, h: int) -> list[dict] | None:
    """Contorno da máscara (pixels) simplificado e convertido para %."""
    if xy is None or len(xy) < 3:
        return None
    pts = xy.astype(np.float32).reshape(-1, 1, 2)
    eps = 0.004 * cv2.arcLength(pts, True)
    approx = cv2.approxPolyDP(pts, eps, True).reshape(-1, 2)
    while len(approx) > MAX_POLYGON_POINTS:
        eps *= 1.5
        approx = cv2.approxPolyDP(pts, eps, True).reshape(-1, 2)
    if len(approx) < 3:
        return None
    return [{"x": round(100 * float(px) / w, 3), "y": round(100 * float(py) / h, 3)} for px, py in approx]


def _collect(results, keys: list[str], w: int, h: int, with_polygons: bool) -> list[Detection]:
    out: list[Detection] = []
    r = results[0]
    if r.boxes is None or len(r.boxes) == 0:
        return out
    boxes = r.boxes.xyxy.cpu().numpy()
    confs = r.boxes.conf.cpu().numpy() if r.boxes.conf is not None else [None] * len(boxes)
    classes = r.boxes.cls.cpu().numpy().astype(int)
    contours = r.masks.xy if (with_polygons and r.masks is not None) else None
    for i, (b, c, k) in enumerate(zip(boxes, confs, classes, strict=True)):
        if k < 0 or k >= len(keys):
            continue
        poly = _pct_polygon(contours[i], w, h) if contours is not None else None
        out.append(
            Detection(
                key=keys[k],
                conf=None if c is None else round(float(c), 4),
                box=_pct_box(*map(float, b), w, h),
                polygon=poly,
            )
        )
    return out


class Engines:
    """Carrega os modelos sob demanda e serializa o uso de cada um (não são thread-safe)."""

    def __init__(self, models_dir: Path, yoloe_weights: str = DEFAULT_YOLOE, device: str | None = None):
        self.models_dir = models_dir
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self.yoloe_weights = yoloe_weights
        self.device = device
        self._yoloe_text = None
        self._yoloe_visual = None
        self._text_classes: tuple[str, ...] | None = None
        self._lock_text = threading.Lock()
        self._lock_visual = threading.Lock()
        self._lock_sam = threading.Lock()
        self._lock_load = threading.Lock()
        from .dino import DinoFinder

        self.dino = DinoFinder(models_dir, device)

    # --- estado -----------------------------------------------------------------

    def yoloe_path(self) -> Path:
        return self.models_dir / self.yoloe_weights

    def sam3_path(self) -> Path | None:
        for name in SAM3_FILES:
            p = self.models_dir / name
            if p.exists():
                return p
        return None

    def status(self) -> dict:
        import torch

        return {
            "models_dir": str(self.models_dir),
            "device": self.device or ("cuda" if torch.cuda.is_available() else "cpu"),
            "engines": {
                "yoloe": {
                    "weights": self.yoloe_weights,
                    "downloaded": self.yoloe_path().exists(),
                    "loaded": self._yoloe_text is not None or self._yoloe_visual is not None,
                    "modes": ["texto", "exemplos"],
                },
                "dinov2": {"downloaded": self.dino.is_downloaded("dinov2"), "modes": ["exemplos"], "gated": False},
                "dinov3": {
                    "downloaded": self.dino.is_downloaded("dinov3"),
                    "modes": ["exemplos"],
                    "gated": True,
                    "note": "Aceite a licença em huggingface.co/facebook/dinov3-vits16-pretrain-lvd1689m e defina HF_TOKEN.",
                },
                "sam2": {"downloaded": self.dino.sam_downloaded(), "role": "recorta os achados do DINO como polígonos"},
                "sam3": {
                    "weights": self.sam3_path().name if self.sam3_path() else None,
                    "downloaded": self.sam3_path() is not None,
                    "modes": ["texto"],
                    "note": "Pesos sob pedido em huggingface.co/facebook/sam3; copie o .pt para a pasta de modelos.",
                },
            },
        }

    # --- YOLOE ------------------------------------------------------------------

    def _load_yoloe(self):
        from ultralytics import YOLOE

        # O ultralytics baixa o .pt (e, no primeiro set_classes, o codificador de texto)
        # para a pasta atual: o servidor roda com cwd = models_dir.
        return YOLOE(str(self.yoloe_path()) if self.yoloe_path().exists() else self.yoloe_weights)

    def download_yoloe(self) -> dict:
        """Baixa os pesos e prepara o codificador de texto (precisa de internet uma vez)."""
        with self._lock_load:
            model = self._load_yoloe()
            model.set_classes(["cell nucleus"])  # força o download do codificador de texto
            self._yoloe_text = model
            self._text_classes = ("cell nucleus",)
        return self.status()

    def yoloe_text(self, img: Image.Image, prompts: list[Prompt], conf: float, imgsz: int, polygons: bool) -> Result:
        names = [p.text.strip() for p in prompts]
        keys = [p.key for p in prompts]
        t0 = time.perf_counter()
        with self._lock_text:
            if self._yoloe_text is None:
                with self._lock_load:
                    self._yoloe_text = self._load_yoloe()
            model = self._yoloe_text
            if self._text_classes != tuple(names):
                model.set_classes(names)
                self._text_classes = tuple(names)
            results = model.predict(img, conf=conf, imgsz=imgsz, device=self.device, verbose=False, retina_masks=polygons)
        w, h = img.size
        return Result(
            engine="yoloe",
            model=self.yoloe_weights,
            width=w,
            height=h,
            ms=int(1000 * (time.perf_counter() - t0)),
            detections=_collect(results, keys, w, h, polygons),
        )

    def yoloe_examples(self, img: Image.Image, examples: list[Example], conf: float, imgsz: int, polygons: bool) -> Result:
        """Prompt visual: as caixas dos exemplos marcados pelo avaliador dizem o que procurar."""
        from ultralytics.models.yolo.yoloe import YOLOEVPSegPredictor

        w, h = img.size
        keys = list(dict.fromkeys(e.key for e in examples))  # ordem estável, sem repetição
        bboxes = np.array(
            [
                [e.x * w / 100, e.y * h / 100, (e.x + e.width) * w / 100, (e.y + e.height) * h / 100]
                for e in examples
            ],
            dtype=np.float32,
        )
        cls = np.array([keys.index(e.key) for e in examples], dtype=np.int32)
        t0 = time.perf_counter()
        with self._lock_visual:
            if self._yoloe_visual is None:
                with self._lock_load:
                    self._yoloe_visual = self._load_yoloe()
            results = self._yoloe_visual.predict(
                img,
                visual_prompts={"bboxes": bboxes, "cls": cls},
                predictor=YOLOEVPSegPredictor,
                conf=conf,
                imgsz=imgsz,
                device=self.device,
                verbose=False,
                retina_masks=polygons,
            )
        dets = _collect(results, keys, w, h, polygons)
        return Result(
            engine="yoloe",
            model=self.yoloe_weights,
            width=w,
            height=h,
            ms=int(1000 * (time.perf_counter() - t0)),
            detections=_drop_examples(dets, examples),
        )

    # --- DINO + SAM 2.1 ----------------------------------------------------------

    def download_dino(self, version: str) -> dict:
        self.dino.download(version, with_sam=True)
        return self.status()

    def dino_examples(
        self, img: Image.Image, examples: list[Example], version: str, sensitivity: float, polygons: bool
    ) -> Result:
        t0 = time.perf_counter()
        w, h = img.size
        cands = self.dino.find(img, examples, version, sensitivity)
        dets: list[Detection] = []
        if polygons:
            for c, poly, (x1, y1, x2, y2) in self.dino.refine(img, cands):
                dets.append(
                    Detection(
                        key=c.key,
                        conf=round(c.score, 4),
                        box=_pct_box(x1, y1, x2, y2, w, h),
                        polygon=_pct_polygon(poly, w, h) if poly is not None else None,
                    )
                )
        else:
            for c in cands:
                half = c.size / 2
                dets.append(
                    Detection(
                        key=c.key,
                        conf=round(c.score, 4),
                        box=_pct_box(max(0, c.cx - half), max(0, c.cy - half), min(w, c.cx + half), min(h, c.cy + half), w, h),
                    )
                )
        return Result(
            engine=version,
            model=f"{version}+sam2.1" if polygons else version,
            width=w,
            height=h,
            ms=int(1000 * (time.perf_counter() - t0)),
            detections=_dedupe(_drop_examples(dets, examples)),
        )

    # --- SAM 3 ------------------------------------------------------------------

    def sam3_text(self, img: Image.Image, prompts: list[Prompt], conf: float, polygons: bool) -> Result:
        from ultralytics.models.sam import SAM3SemanticPredictor

        weights = self.sam3_path()
        if weights is None:
            raise FileNotFoundError("Pesos do SAM 3 não encontrados na pasta de modelos.")
        names = [p.text.strip() for p in prompts]
        keys = [p.key for p in prompts]
        t0 = time.perf_counter()
        with self._lock_sam:
            predictor = SAM3SemanticPredictor(
                overrides={"conf": conf, "task": "segment", "mode": "predict", "model": str(weights), "save": False, "verbose": False}
            )
            predictor.set_image(np.asarray(img)[:, :, ::-1].copy())  # PIL RGB -> BGR
            results = predictor(text=names)
        w, h = img.size
        return Result(
            engine="sam3",
            model=weights.name,
            width=w,
            height=h,
            ms=int(1000 * (time.perf_counter() - t0)),
            detections=_collect(results, keys, w, h, polygons),
        )


def _iou(a: dict, b: dict) -> float:
    ax2, ay2 = a["x"] + a["width"], a["y"] + a["height"]
    bx2, by2 = b["x"] + b["width"], b["y"] + b["height"]
    iw = max(0.0, min(ax2, bx2) - max(a["x"], b["x"]))
    ih = max(0.0, min(ay2, by2) - max(a["y"], b["y"]))
    inter = iw * ih
    union = a["width"] * a["height"] + b["width"] * b["height"] - inter
    return inter / union if union > 0 else 0.0


def _drop_examples(dets: list[Detection], examples: list[Example]) -> list[Detection]:
    """O modelo reencontra os próprios exemplos: não os devolve como sugestão.

    Vale também para exemplos marcados como ponto, cuja caixa é só uma estimativa: basta
    o centro de um cair dentro do outro."""
    ex = [{"x": e.x, "y": e.y, "width": e.width, "height": e.height} for e in examples]
    return [
        d
        for d in dets
        if all(_iou(d.box, b) < 0.3 and not _center_inside(d.box, b) and not _center_inside(b, d.box) for b in ex)
    ]


def _center_inside(a: dict, b: dict) -> bool:
    cx, cy = a["x"] + a["width"] / 2, a["y"] + a["height"] / 2
    return b["x"] <= cx <= b["x"] + b["width"] and b["y"] <= cy <= b["y"] + b["height"]


def _dedupe(dets: list[Detection], iou: float = 0.3) -> list[Detection]:
    """Dois picos que o SAM recortou como o mesmo objeto: fica o de maior nota.

    É o mesmo objeto quando as caixas se sobrepõem bastante ou quando o centro de uma
    cai dentro da outra (núcleos encostados têm o centro de cada um fora do vizinho)."""
    kept: list[Detection] = []
    for d in sorted(dets, key=lambda d: -(d.conf or 0)):
        dup = any(
            k.key == d.key and (_iou(d.box, k.box) >= iou or _center_inside(d.box, k.box) or _center_inside(k.box, d.box))
            for k in kept
        )
        if not dup:
            kept.append(d)
    return kept
