# 10 · App de desktop e pré-anotação com IA

O Segmenta Studio tem um app de desktop para **Windows e Linux** (o macOS vem depois). É o mesmo app da web numa janela nativa leve feita com **Tauri 2** (Rust + o WebView do sistema), e é **só nele** que existe o botão **Pré-anotar com IA**. No navegador e no celular a IA não aparece. O celular pode ganhar a IA mais tarde, por um servidor com placa de vídeo, com o mesmo serviço.

## 1. Como funciona

```mermaid
flowchart LR
    A["Instalador<br/>(~10 MB)"] --> B["App Tauri<br/>(app web + Rust)"]
    B -- "1ª vez: Instalar IA" --> C["Pacote de IA<br/>(~315 MB, baixado da release)"]
    C --> D["Serviço local<br/>127.0.0.1 + token"]
    D -- "1ª vez de cada modelo" --> E["Pesos: DINOv2, SAM 2.1,<br/>YOLOE, DINOv3, SAM 3"]
    B -- "imagem + exemplos" --> D
    D -- "sugestões (%)" --> B
```

1. **Instalador sem IA.** Quem não usa a IA nunca baixa nada dela.
2. **Pacote de IA sob demanda.** No primeiro uso, o diálogo oferece "Instalar IA". O app baixa `segmenta-ai-<versão>-<sistema>-x64.(zip|tar.gz)` da release `ai-v<versão>`, confere o SHA-256 e descompacta na pasta de dados do usuário. O pacote é um Python 3.12 portátil com torch (CPU), ultralytics, transformers e o serviço `services/vlm`.
3. **Serviço local.** O app sobe o serviço em `127.0.0.1`, numa porta livre, com um token sorteado a cada abertura, e o encerra ao fechar. Ninguém de fora do computador alcança o serviço.
4. **Modelos sob demanda.** Cada modelo é baixado só quando é escolhido. Depois tudo roda **sem internet**, e **a imagem não sai do computador**.
5. **Revisão obrigatória.** O que volta vira sugestão tracejada com origem `pre_anotacao`, como no pré-marcar por exemplo (RF-17). Nada entra na análise sem o avaliador aceitar.

## 1.1 Uso sem login (modo local)

Na tela de entrada, **Usar sem login** abre o app para anotar as próprias imagens sem conta, na web e no desktop.

- **Onde ficam os dados:** projetos, imagens e anotações ficam só no aparelho, no IndexedDB do navegador ou do WebView do desktop (`apps/mobile/src/data/local`). Nada vai ao Supabase nem ao R2, e o app pede ao navegador que não apague esses dados sozinho.
- **O que a pessoa faz:**
  - cria projetos e as próprias **classes**, no botão *Classes* do projeto ou em *+ Nova / editar*, no painel do editor;
  - importa JPG ou PNG; as repetidas são recusadas pelo SHA-256;
  - anota com o mesmo editor, com versões, histórico e finalização. A finalização pode ser reaberta (versão "reabertura").
- **Exportar:** o projeto exporta o CSV de contagens e o JSON com as marcações (Labelme por imagem).
- **IA:** a pré-anotação com IA funciona no modo local do **desktop**, sem login, porque o serviço local usa o token próprio.
- **Anotação cega:** projetos com vários avaliadores e validador continuam exigindo conta. *Entrar com conta* sai do modo local; os dados locais ficam guardados.

## 2. Motores

| Motor | O que faz | Entrada | Download | Observações |
| --- | --- | --- | --- | --- |
| **DINOv2 + SAM 2.1** (padrão) | O DINOv2 acha na imagem as regiões parecidas com os exemplos marcados; o SAM 2.1 recorta cada uma como polígono | Exemplos de uma ou mais classes | ~90 MB + ~75 MB | Licença Apache-2.0. Com exemplos de mais de uma classe, as classes competem (núcleo marrom × azul). Na CPU: ~0,6 s sem recorte, alguns segundos com SAM |
| **DINOv3 + SAM 2.1** | O mesmo, com o DINOv3 | Exemplos | ~90 MB + SAM | Licença DINOv3 da Meta: aceite em huggingface.co/facebook/dinov3-vits16-pretrain-lvd1689m e defina `HF_TOKEN` antes de abrir o app |
| **YOLOE** | Detecção e segmentação por exemplos (prompt visual) ou por descrição em texto | Exemplos ou texto em inglês | ~31 MB + ~242 MB (codificador de texto) | Rápido. Por texto, rende pouco em histologia |
| **SAM 3** | Segmenta o que a descrição pede | Texto | 3,45 GB | Os pesos exigem pedido em huggingface.co/facebook/sam3. Copie o `sam3.pt` para a pasta de modelos. Na prática, precisa de placa de vídeo |

**Dica de uso:** marque de 2 a 5 objetos de cada classe com **caixa ou polígono** (ponto funciona, mas o tamanho é estimado), escolha DINOv2 + SAM e ajuste a sensibilidade. Caixas muito grandes, como uma região de interesse, não entram como exemplo.

## 3. Onde ficam os arquivos no computador

| O quê | Windows | Linux |
| --- | --- | --- |
| Pacote de IA | `%LOCALAPPDATA%\br.edu.utfpr.ki67.desktop\ai\<versão>` | `~/.local/share/br.edu.utfpr.ki67.desktop/ai/<versão>` |
| Modelos | `...\br.edu.utfpr.ki67.desktop\models` | `.../br.edu.utfpr.ki67.desktop/models` |
| Log do serviço | `...\br.edu.utfpr.ki67.desktop\ai.log` | `.../br.edu.utfpr.ki67.desktop/ai.log` |

## 4. Configuração do backend para o desktop

O app de desktop é uma página web com origem própria. Acrescente as duas origens abaixo **nos dois lugares** do [guia de configuração](04-guia-de-configuracao.md):

- `http://tauri.localhost` (Windows)
- `tauri://localhost` (Linux e macOS)

1. **CORS do bucket R2** (`AllowedOrigins`): sem isso as imagens não carregam no desktop.
2. **`APP_ORIGINS` das Edge Functions**: sem isso o login e o envio de imagens recebem 403.

## 5. Desenvolvimento

Pré-requisitos: Node 24, Rust estável (rustup) e, no Windows, as Build Tools do Visual Studio com C++. No Linux: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`.

**Serviço de IA sozinho**, para mexer nos motores (Python 3.12 ou 3.13):

```bash
cd services/vlm
python -m venv .venv
.venv/Scripts/pip install --index-url https://download.pytorch.org/whl/cpu torch torchvision   # Linux: .venv/bin/pip
.venv/Scripts/pip install -e . git+https://github.com/ultralytics/CLIP.git
SEGMENTA_VLM_TOKEN=dev .venv/Scripts/python -m segmenta_vlm --port 47900
```

**App no navegador com a IA**, só em desenvolvimento: no `apps/mobile/.env`, `EXPO_PUBLIC_VLM_URL=http://127.0.0.1:47900` e `EXPO_PUBLIC_VLM_TOKEN=dev`, depois `npm run dev:web`. Num build de produção essas variáveis são ignoradas.

**App de desktop:**

```bash
cd apps/desktop
npm install
npm run dev          # janela Tauri com o Expo em http://localhost:8081
```

Para testar a instalação do pacote sem publicar release, gere o pacote (`python services/vlm/build_pack.py`) e aponte o app para a pasta: `SEGMENTA_AI_PACK_URL=<caminho>/services/vlm/dist npm run dev`.

## 6. Publicar uma versão

1. **Pacote de IA** (só quando `services/vlm` mudar): suba a versão em `services/vlm/pyproject.toml` e em `PACK_VERSION` (`apps/desktop/src-tauri/src/ai.rs`), e crie a tag `ai-v<versão>`. O workflow [Desktop release](../.github/workflows/desktop-release.yml) monta o pacote de Windows e Linux e anexa à release.
2. **App**: suba a versão em `apps/desktop/src-tauri/tauri.conf.json` e crie a tag `desktop-v<versão>`. O workflow gera os instaladores (`.exe`/`.msi` e `.AppImage`/`.deb`) numa release em rascunho. Revise e publique.
3. Antes da primeira release, defina as variáveis do repositório `EXPO_PUBLIC_SUPABASE_URL` e `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.

**Assinatura:** sem certificado de código, o Windows mostra o aviso do SmartScreen ("Fornecedor desconhecido") na primeira instalação. Um certificado de assinatura (ou o Azure Trusted Signing) remove o aviso. No macOS, a assinatura e o notarização da Apple serão obrigatórias.

## 7. Próximos passos

- **macOS:** acrescentar `macos-latest` às matrizes do workflow e configurar a assinatura da Apple.
- **Celular:** subir o mesmo `services/vlm` num servidor com GPU, com `SEGMENTA_VLM_SUPABASE_URL`/`SEGMENTA_VLM_SUPABASE_KEY` (o serviço passa a aceitar o login do Supabase no lugar do token local), e liberar o botão no app móvel.
- **Pacote com GPU:** um pacote alternativo com torch CUDA (bem maior, ~2,5 GB) para quem tem placa NVIDIA.
- **LGPD:** a IA local não transfere imagens a terceiros. Os pesos são baixados do GitHub (ultralytics) e do Hugging Face, sem enviar nada do usuário. Registrar isso em [07 · Privacidade e LGPD](07-privacidade-lgpd.md).
