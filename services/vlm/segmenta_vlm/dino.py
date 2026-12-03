"""Busca por exemplos com DINOv2/DINOv3 e recorte com SAM 2.1.

1. O DINO transforma a imagem numa grade de vetores (um por pedaço de 14 ou 16 px).
2. Cada classe ganha protótipos: os vetores do centro de cada exemplo marcado.
3. Cada pedaço da imagem recebe a semelhança com o protótipo mais parecido; as classes
   competem entre si (um núcleo marrom não vira "azul" se parece mais com marrom).
4. Os picos do mapa de semelhança, afastados pelo tamanho típico dos exemplos, viram
   candidatos; o SAM 2.1 recorta cada candidato como polígono (opcional).

O limiar é adaptativo: fica entre a semelhança típica da imagem e a dos próprios exemplos,
na fração dada pela sensibilidade.
"""

from __future__ import annotations

import logging
import threading
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

log = logging.getLogger("segmenta_vlm")

DINO_MODELS = {
    # Apache-2.0, baixa sem login (cerca de 90 MB).
    "dinov2": "facebook/dinov2-small",
    # Licença DINOv3 da Meta: o repositório no Hugging Face exige aceite e token (HF_TOKEN).
    "dinov3": "facebook/dinov3-vits16-pretrain-lvd1689m",
}
SAM_WEIGHTS = "sam2.1_t.pt"  # o menor SAM 2.1 (cerca de 80 MB), rápido o bastante na CPU
MAX_SIDE = 896  # lado maior da imagem enviada ao DINO


@dataclass
class Candidate:
    key: str
    cx: float  # centro em pixels da imagem original
    cy: float
    size: float  # lado típico em pixels
    score: float


class DinoFinder:
    def __init__(self, models_dir: Path, device: str | None):
        self.models_dir = models_dir
        self.device = device or "cpu"
        self._models: dict[str, tuple] = {}
        self._sam = None
        self._lock = threading.Lock()

    # --- estado e download -------------------------------------------------------

    def _hf_dir(self) -> Path:
        return self.models_dir / "huggingface"

    def is_downloaded(self, version: str) -> bool:
        repo = DINO_MODELS[version].replace("/", "--")
        snap = self._hf_dir() / f"models--{repo}" / "snapshots"
        return snap.exists() and any(snap.iterdir())

    def sam_downloaded(self) -> bool:
        return (self.models_dir / SAM_WEIGHTS).exists()

    def _load(self, version: str):
        if version not in self._models:
            from transformers import AutoImageProcessor, AutoModel

            repo = DINO_MODELS[version]
            processor = AutoImageProcessor.from_pretrained(repo, cache_dir=self._hf_dir())
            model = AutoModel.from_pretrained(repo, cache_dir=self._hf_dir()).to(self.device).eval()
            self._models[version] = (processor, model)
        return self._models[version]

    def _load_sam(self):
        if self._sam is None:
            from ultralytics import SAM

            self._sam = SAM(str(self.models_dir / SAM_WEIGHTS) if self.sam_downloaded() else SAM_WEIGHTS)
        return self._sam

    def download(self, version: str, with_sam: bool = True) -> None:
        with self._lock:
            self._load(version)
            if with_sam:
                self._load_sam()

    # --- busca ------------------------------------------------------------------

    def _features(self, img: Image.Image, version: str) -> tuple[np.ndarray, int, int]:
        """Vetores normalizados de cada pedaço: (linhas, colunas, dimensão)."""
        import torch

        processor, model = self._load(version)
        patch = int(getattr(model.config, "patch_size", 14))
        w, h = img.size
        scale = min(1.0, MAX_SIDE / max(w, h))
        cols = max(4, round(w * scale / patch))
        rows = max(4, round(h * scale / patch))
        resized = img.resize((cols * patch, rows * patch), Image.BICUBIC)
        mean = np.array(processor.image_mean, dtype=np.float32)
        std = np.array(processor.image_std, dtype=np.float32)
        arr = (np.asarray(resized, dtype=np.float32) / 255.0 - mean) / std
        tensor = torch.from_numpy(arr.transpose(2, 0, 1)).unsqueeze(0).to(self.device)
        with torch.inference_mode():
            out = model(pixel_values=tensor)
        tokens = out.last_hidden_state[0]
        tokens = tokens[-rows * cols :]  # descarta o CLS e os registradores (DINOv3)
        feats = tokens.reshape(rows, cols, -1).float().cpu().numpy()
        feats /= np.linalg.norm(feats, axis=-1, keepdims=True) + 1e-6
        return feats, rows, cols

    def find(
        self,
        img: Image.Image,
        examples: list,  # engine.Example, coordenadas em %
        version: str,
        sensitivity: float,  # 0 (só muito parecidos) a 1 (aceita bem diferentes)
    ) -> list[Candidate]:
        w, h = img.size
        with self._lock:
            feats, rows, cols = self._features(img, version)
        keys = list(dict.fromkeys(e.key for e in examples))

        protos: dict[str, list[np.ndarray]] = {k: [] for k in keys}
        sizes: dict[str, list[float]] = {k: [] for k in keys}
        for e in examples:
            # Centro do exemplo, em pedaços (metade central da caixa).
            x0, x1 = (e.x + e.width * 0.25) / 100 * cols, (e.x + e.width * 0.75) / 100 * cols
            y0, y1 = (e.y + e.height * 0.25) / 100 * rows, (e.y + e.height * 0.75) / 100 * rows
            c0, c1 = int(np.clip(np.floor(x0), 0, cols - 1)), int(np.clip(np.ceil(x1), 1, cols))
            r0, r1 = int(np.clip(np.floor(y0), 0, rows - 1)), int(np.clip(np.ceil(y1), 1, rows))
            v = feats[r0:r1, c0:c1].reshape(-1, feats.shape[-1]).mean(axis=0)
            protos[e.key].append(v / (np.linalg.norm(v) + 1e-6))
            sizes[e.key].append(float(np.sqrt((e.width / 100 * w) * (e.height / 100 * h))))

        flat = feats.reshape(-1, feats.shape[-1])
        # Semelhança de cada pedaço com cada classe (o melhor protótipo da classe).
        sims = np.stack([(flat @ np.stack(protos[k]).T).max(axis=1) for k in keys], axis=1)
        best = sims.argmax(axis=1)
        best_sim = sims.max(axis=1)

        out: list[Candidate] = []
        for ki, key in enumerate(keys):
            size_px = float(np.median(sizes[key]))
            # Semelhança "de exemplo": o quanto cada protótipo se reencontra na imagem.
            ex_sim = float(np.median([(flat @ p).max() for p in protos[key]]))
            base = float(np.median(sims[:, ki]))
            thr = base + (ex_sim - base) * (0.85 - 0.6 * sensitivity)
            sim_map = np.where(best == ki, best_sim, 0).reshape(rows, cols).astype(np.float32)
            full = cv2.resize(sim_map, (w, h), interpolation=cv2.INTER_LINEAR)
            sigma = max(1.0, size_px / 6)
            full = cv2.GaussianBlur(full, (0, 0), sigma)
            # Picos: máximos locais numa janela do tamanho do objeto.
            k = max(3, int(size_px * 0.8) | 1)
            dil = cv2.dilate(full, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
            peaks = np.argwhere((full >= dil - 1e-6) & (full > thr))
            for py, px in peaks:
                out.append(Candidate(key=key, cx=float(px), cy=float(py), size=size_px, score=float(full[py, px])))
        return _nms(out)

    def refine(self, img: Image.Image, cands: list[Candidate]) -> list[tuple[Candidate, np.ndarray | None, tuple]]:
        """Recorta cada candidato com o SAM 2.1 a partir de uma caixa folgada em volta do pico."""
        if not cands:
            return []
        w, h = img.size
        boxes = []
        for c in cands:
            half = c.size * 0.55  # justa: folga grande faz o SAM juntar núcleos encostados
            boxes.append([max(0, c.cx - half), max(0, c.cy - half), min(w, c.cx + half), min(h, c.cy + half)])
        with self._lock:
            sam = self._load_sam()
            res = sam(img, bboxes=boxes, verbose=False, device=self.device)
        r = res[0]
        out = []
        contours = r.masks.xy if r.masks is not None else [None] * len(cands)
        for c, b, poly in zip(cands, boxes, contours, strict=False):
            if poly is not None and len(poly) >= 3:
                x, y, bw, bh = cv2.boundingRect(poly.astype(np.float32))
                # Máscara que vazou muito além do objeto: fica só com a caixa do pico.
                if bw * bh > 4 * c.size * c.size:
                    poly = None
                else:
                    b = [x, y, x + bw, y + bh]
            out.append((c, poly, tuple(b)))
        return out


def _nms(cands: list[Candidate]) -> list[Candidate]:
    """Entre picos mais próximos que 60% do objeto, fica o de maior semelhança."""
    cands = sorted(cands, key=lambda c: -c.score)
    kept: list[Candidate] = []
    for c in cands:
        if all((c.cx - k.cx) ** 2 + (c.cy - k.cy) ** 2 > (0.6 * max(c.size, k.size)) ** 2 for k in kept):
            kept.append(c)
    return kept
