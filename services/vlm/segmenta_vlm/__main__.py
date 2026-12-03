"""python -m segmenta_vlm --port 47900 --models-dir <pasta>

O app de desktop sobe este processo, espera a linha SEGMENTA_VLM_READY e passa a chamar
http://127.0.0.1:<porta>. Em servidor, use --host 0.0.0.0 atrás de um proxy com HTTPS.
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
from pathlib import Path


def default_models_dir() -> Path:
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
    else:
        base = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share"))
    return base / "SegmentaStudio" / "models"


def main() -> None:
    parser = argparse.ArgumentParser(prog="segmenta_vlm")
    parser.add_argument("--host", default=os.environ.get("SEGMENTA_VLM_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("SEGMENTA_VLM_PORT", "47900")))
    parser.add_argument("--models-dir", type=Path, default=Path(os.environ.get("SEGMENTA_VLM_MODELS_DIR", default_models_dir())))
    parser.add_argument("--device", default=os.environ.get("SEGMENTA_VLM_DEVICE") or None, help="cpu, cuda:0, mps...")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    models_dir: Path = args.models_dir.expanduser().resolve()
    models_dir.mkdir(parents=True, exist_ok=True)
    # O ultralytics baixa pesos e o codificador de texto na pasta atual.
    os.chdir(models_dir)
    os.environ.setdefault("YOLO_CONFIG_DIR", str(models_dir / "config"))
    # No pacote de IA tudo já vem instalado: o ultralytics não deve rodar pip sozinho.
    os.environ.setdefault("YOLO_AUTOINSTALL", "false")
    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

    import uvicorn

    from .app import create_app
    from .engine import Engines

    engines = Engines(models_dir, device=args.device)
    app = create_app(engines)

    config = uvicorn.Config(app, host=args.host, port=args.port, log_level="info", access_log=False)
    server = uvicorn.Server(config)

    original_startup = server.startup

    async def startup(sockets=None):
        await original_startup(sockets)
        print(f"SEGMENTA_VLM_READY port={args.port}", flush=True)

    server.startup = startup  # type: ignore[method-assign]
    server.run()


if __name__ == "__main__":
    main()
