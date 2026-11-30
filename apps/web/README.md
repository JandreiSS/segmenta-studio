# Segmenta Studio — front end web

HTML, CSS e JavaScript puros (sem build, sem dependências) que conversam com o back end do repositório `ki67`
(Supabase + Cloudflare R2). Cada tela é um arquivo próprio.

## Como ligar ao back end

1. Copie `assets/js/config.example.js` para `assets/js/config.js` e preencha a URL do projeto Supabase e a
   **chave pública** (publishable/anon). Nunca coloque `service_role`, chaves secretas nem credenciais do R2 aqui.
2. Publique a pasta em qualquer hospedagem estática (a raiz do site deve ser esta pasta).
3. Configure o back end para aceitar a origem onde o site foi publicado:
   - Edge Functions: inclua a origem em `APP_ORIGINS` (ex.: `https://segmenta.exemplo.org`) e defina `APP_URL` com a mesma origem (usada no link de convite).
   - Supabase Auth → URL Configuration → Redirect URLs: adicione `<origem>/redefinir-senha`.
   - Bucket R2: CORS com a origem do site, método `PUT` e `GET`, cabeçalhos `content-type` e `x-amz-checksum-sha256`.
4. Abra `index.html`.

## Telas e o que cada uma usa

| Tela | Back end |
|---|---|
| `index.html`, `verificacao.html` | Edge Function `auth-login`, `auth-resend-2fa`, RPC `verify_two_factor_code`, `my_session` |
| `esqueci-senha.html`, `redefinir-senha/` | Supabase Auth (`/recover`, `PUT /user`, logout global) |
| `admin/usuarios` | `profiles`, Edge Function `admin-create-user`, RPC `admin_update_user` |
| `admin/projetos` | `projects` (upsert idempotente por `request_id`) |
| `admin/log` | `audit_logs`, RPC `verify_audit_chain` |
| `gestor/progresso` | views `v_batch_progress`, `v_evaluator_progress` |
| `gestor/lotes` | `batches`, upload: `r2-upload-url` → PUT no R2 → `r2-confirm-upload` |
| `gestor/atribuicao` | RPC `assign_evaluators_to_batch` |
| `gestor/analises` | `v_project_analyses`; exporta CSV e LabelMe JSON; registra `EXPORTACAO` no log |
| `avaliador/fila`, `anotacao` | `v_my_analyses`, RPCs `open_analysis`, `save_analysis_version`, `finalize_analysis`, `restore_analysis_version` |
| `validador/fila`, `comparacao` | RPCs `validation_queue`, `get_comparison`, `submit_validation` |

Código compartilhado em `assets/js/api/`: `client.js` (HTTP e renovação de token), `session.js` (login em duas etapas,
guarda de páginas, logout e saída após 30 min sem uso), `repo.js` (consultas e RPCs), `sanitizer.js` (remoção de metadados
JPEG/PNG/TIFF no navegador antes do upload), `upload.js`, `metrics.js` (ICC e concordância espacial).

A sessão fica em `sessionStorage`: fechar a aba encerra o acesso.

## Testar sem Supabase

`MOCK=1 node dev/mock-supabase.mjs 8787` sobe um servidor que imita o contrato do back end e serve o front end em
`http://localhost:8787`. Usuários: `admin@`, `gestor@`, `aval1@`, `aval2@`, `valid@` + `teste.com`; senha `senha123`;
código 2FA `123456`. É só uma ferramenta de desenvolvimento: não aplica RLS de verdade.

## Limitações conhecidas

- Testado contra o servidor simulado, não contra um projeto Supabase real.
- Anotação: só a ferramenta de ponto. Retângulos e polígonos já gravados são preservados e contados, mas não há ferramenta para desenhá-los.
- Pré-marcação automática por cor (app móvel) não foi portada; a pré-anotação gravada pelo gestor aparece normalmente.
- Sem telas de auditoria do gestor e histórico do avaliador (itens do menu continuam desativados).
- Formatos aceitos no upload: JPG, PNG e TIFF até 50 MB (regra do servidor).
