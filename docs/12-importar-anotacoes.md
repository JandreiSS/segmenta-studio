# Importar anotações prontas (pré-anotação)

Desde 09/12/2026, quem envia imagens pode mandar junto as anotações que já tem: elas entram como **pré-anotação**. Cada avaliador abre a imagem com essas marcações tracejadas (sugestões) e confere, corrige, aceita ou apaga, como faz com as sugestões da IA. O protocolo cego continua: todos partem da mesma pré-anotação, e a origem de cada marcação fica registrada (`origin`: `pre_anotacao`, `pre_anotacao_editada` ou `manual`), o que permite medir o efeito da pré-anotação.

## Formatos

Um arquivo por imagem, com o mesmo nome dela (`roi_16.jpg` e `roi_16.txt`). A pasta não importa.

| Formato | Arquivo | Conteúdo | Vira |
| --- | --- | --- | --- |
| YOLO detecção | `.txt` | `classe cx cy largura altura`, de 0 a 1 | caixa (ou ponto no centro) |
| YOLO segmentação | `.txt` | `classe x1 y1 x2 y2 x3 y3 ...`, de 0 a 1 | polígono (ou ponto no centro) |
| LabelMe | `.json` | `shapes` em pixels: `rectangle`, `point`, `polygon`, `circle` | caixa, ponto ou polígono |

O LabelMe é o mesmo formato que a exportação do app gera, então dá para exportar de um projeto e importar em outro.

Linhas que não dá para ler são contadas e ignoradas. O limite é de 20 mil marcações por imagem.

## Onde

- **Estudo online (gestor):** Lotes > Enviar imagens > "Anotações prontas (opcional)". Escolha as imagens e os arquivos de anotação; a tela mostra quantas imagens têm anotação e pede para ligar cada classe do arquivo (no YOLO, os números `0`, `1`...) a uma classe do projeto, ou "Não importar". A pré-anotação é gravada uma única vez por arquivo de imagem (`set_pre_annotation`, D10). Uma imagem que já estava no projeto (duplicada) não recebe anotação nova.
- **Uso sem login (desktop):** no projeto local, "Importar com anotações".
- **Projetos do Google Drive:** coloque os arquivos de anotação na pasta do lote ou numa subpasta `labels/` (as imagens podem ficar numa subpasta `images/`, como no YOLO). Ao clicar em Sincronizar, o app faz uma prévia (`drive-sync` com `preview: true`); se achar anotações, pergunta como ligar as classes e sincroniza com elas. Imagens já sincronizadas recebem a pré-anotação se ainda não tiverem uma. O servidor usa uma cópia do leitor (`supabase/functions/_shared/annotationImport.ts`), e um teste confere que ela é igual à do app.

A análise abre com a pré-anotação só enquanto não tem versão salva; um rascunho do avaliador tem precedência.

## Código

- Leitura: `apps/mobile/src/utils/annotationImport.ts` (testes em `utils/__tests__/annotationImport.test.ts`).
- Tela: `features/importacao/AnnotationImportPanel.tsx` e `annotationImportState.ts`.
- Envio: `appStore.uploadImages(..., preAnnotationFor)` grava com `repo.setPreAnnotation` logo depois do registro da imagem.
- Editor: `editorStore.load` usa `pre_annotation` do `open_analysis` quando não há versão.
