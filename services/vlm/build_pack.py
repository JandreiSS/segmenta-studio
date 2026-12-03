"""Monta o "pacote de IA" que o app de desktop baixa sob demanda.

O pacote é um Python 3.12 portátil (python-build-standalone, obtido pelo uv) com o
torch para CPU, o ultralytics, o transformers e o serviço segmenta_vlm já instalados.
Não leva pesos de modelo: cada modelo é baixado pelo próprio serviço quando a pessoa
escolhe usá-lo. Rode numa máquina do mesmo sistema do pacote (o CI roda um por sistema):

    python build_pack.py            # gera dist/segmenta-ai-<versão>-<sistema>-x64.(zip|tar.gz)

Precisa de: uv no PATH (pip install uv) e git (para o CLIP do ultralytics).
"""

from __future__ import annotations

import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
BUILD = HERE / "build" / "pack"
DIST = HERE / "dist"
PY_VERSION = "3.12"
TORCH_INDEX = "https://download.pytorch.org/whl/cpu"
EXTRA = ["git+https://github.com/ultralytics/CLIP.git"]  # o YOLOE instala isso sozinho; aqui vai pronto


def version() -> str:
    for line in (HERE / "pyproject.toml").read_text(encoding="utf-8").splitlines():
        if line.startswith("version"):
            return line.split("=", 1)[1].strip().strip('"')
    raise SystemExit("versão não encontrada no pyproject.toml")


def os_name() -> str:
    return {"win32": "windows", "linux": "linux", "darwin": "macos"}[sys.platform]


def run(*cmd: str | Path) -> str:
    print("$", " ".join(map(str, cmd)), flush=True)
    return subprocess.run(list(map(str, cmd)), check=True, text=True, capture_output=True).stdout.strip()


def main() -> None:
    uv = shutil.which("uv") or str(Path(sys.executable).parent / ("uv.exe" if os.name == "nt" else "uv"))
    run(uv, "python", "install", PY_VERSION)
    py_src = Path(run(uv, "python", "find", "--managed-python", PY_VERSION)).resolve()
    py_home = py_src.parent if os.name == "nt" else py_src.parent.parent

    shutil.rmtree(BUILD, ignore_errors=True)
    BUILD.mkdir(parents=True)
    pack_py = BUILD / "python"
    shutil.copytree(py_home, pack_py, symlinks=True)
    exe = pack_py / ("python.exe" if os.name == "nt" else "bin/python3")
    # O python-build-standalone marca a instalação como "gerenciada": o pip recusa
    # instalar nela sem esta remoção (PEP 668). Dentro do pacote, ela é só nossa.
    for marker in pack_py.rglob("EXTERNALLY-MANAGED"):
        marker.unlink()

    pip = [uv, "pip", "install", "--python", exe, "--no-cache", "--link-mode", "copy"]
    if sys.platform != "darwin":
        run(*pip, "--index-url", TORCH_INDEX, "torch", "torchvision")
    else:
        run(*pip, "torch", "torchvision")
    run(*pip, *EXTRA)
    run(*pip, HERE)

    # Enxuga: caches, testes e cabeçalhos que não servem para rodar.
    for junk in list(pack_py.rglob("__pycache__")) + list(pack_py.rglob("tests")) + [pack_py / "include"]:
        if junk.is_dir() and "torch" not in junk.parts[-3:-1]:
            shutil.rmtree(junk, ignore_errors=True)

    manifest = {
        "name": "segmenta-ai",
        "version": version(),
        "os": os_name(),
        "arch": platform.machine().lower().replace("amd64", "x64").replace("x86_64", "x64"),
        "python": PY_VERSION,
        "entry": [str(exe.relative_to(BUILD)).replace("\\", "/"), "-I", "-m", "segmenta_vlm"],
        "engines": ["yoloe", "dinov2", "dinov3", "sam2.1", "sam3"],
    }
    (BUILD / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    DIST.mkdir(exist_ok=True)
    stem = f"segmenta-ai-{manifest['version']}-{manifest['os']}-{manifest['arch']}"
    if os.name == "nt":
        out = DIST / f"{stem}.zip"
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
            for f in BUILD.rglob("*"):
                if f.is_file():
                    z.write(f, f.relative_to(BUILD))
    else:
        out = DIST / f"{stem}.tar.gz"
        with tarfile.open(out, "w:gz") as t:
            t.add(BUILD, arcname=".")

    digest = hashlib.sha256(out.read_bytes()).hexdigest()
    (out.parent / f"{out.name}.sha256").write_text(f"{digest}  {out.name}\n", encoding="utf-8")
    size = sum(f.stat().st_size for f in BUILD.rglob("*") if f.is_file())
    print(f"\n{out.name}: {out.stat().st_size / 2**20:.0f} MB (instalado: {size / 2**20:.0f} MB)\nsha256 {digest}")


if __name__ == "__main__":
    main()
