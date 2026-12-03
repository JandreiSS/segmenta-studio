# segmenta-vlm

Serviço local de pré-anotação do Segmenta Studio: **DINOv2/DINOv3 + SAM 2.1**, **YOLOE** e **SAM 3**, numa API HTTP (FastAPI) que o app de desktop sobe em `127.0.0.1`.

- `segmenta_vlm/app.py`: rotas (`/health`, `/status`, `/models/{nome}/download`, `/predict`) e autenticação (token local ou login do Supabase).
- `segmenta_vlm/engine.py`: YOLOE e SAM 3; coordenadas de saída em % da imagem.
- `segmenta_vlm/dino.py`: busca por exemplos com DINO e recorte com SAM 2.1.
- `build_pack.py`: monta o pacote de IA portátil que o app baixa sob demanda.

Como rodar, motores e publicação: [docs/10 · App de desktop e IA](../../docs/10-desktop-e-ia.md).
