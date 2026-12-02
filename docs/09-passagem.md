# 09 · Passagem da refatoração (até 18/11/2026)

Este documento é para quem vai continuar a refatoração. Ele diz o que está pronto, o que falta implantar, o que falta fazer e como trabalhar sem quebrar o que já existe. O plano completo continua em [05](05-plano-de-refatoracao.md) e [06](06-plano-de-execucao.md).

## 1. O que está pronto

| Tarefa | O que mudou | PR | Ambiente real |
|---|---|---|---|
| R-05 | Testes do banco com pgTAP no CI (RLS de cada papel, 2FA, imutabilidade, log) | mesclado | — |
| R-06 | Edge Functions separadas em `handler.ts` (regra) e `index.ts` (só `Deno.serve`), com testes que simulam Supabase e R2 | #14 | implantado |
| R-10 | CORS: sem `APP_ORIGINS` configurado, navegador é recusado | #15 | implantado |
| R-11 | A URL de envio assina tamanho, tipo e SHA-256; o R2 confere o arquivo | #16 | implantado (falta o teste manual, seção 3) |
| R-14 | Limite de login por IP e por e-mail + IP, com resposta e tempo iguais | #18 | implantado |
| R-18 | Falha de login grava o hash do e-mail com sal (em `private.secrets`), não o e-mail | #19 | implantado |
| R-12 parte 1 | Quarentena no bucket e conferência do arquivo no servidor (`r2-confirm-upload`) | #21 | **não implantado** |
| R-12 parte 2 | O app envia pela quarentena; o `register_image` fica fechado para o app | próximo PR | **não implantado** |

Também foi corrigido o clique duplo que criava projetos e lotes repetidos (chave `request_id`).

## 2. Como o envio de imagens funciona agora (R-12)

1. O app tira os metadados de texto (EXIF, XMP, IPTC, textos de PNG, tags de TIFF), calcula o SHA-256 e pede a URL à `r2-upload-url` com `quarantine: true`.
2. O arquivo vai para `quarantine/<projeto>/<lote>/<sha256>.<ext>`.
3. O app chama a `r2-confirm-upload`. O servidor baixa o arquivo e confere hash, tamanho (até 50 MB), formato pelos bytes, dimensões e metadados.
4. Se algo não confere, o arquivo é **recusado e apagado** da quarentena, e a recusa vai para o log (`UPLOAD_RECUSADO`). O servidor não tenta limpar o arquivo.
5. Se está tudo certo, ele grava em `projects/...` e registra a imagem pela RPC `register_verified_image`, que só o backend executa.

**Atenção a duas cópias do inspetor.** A leitura de metadados existe no app (`apps/mobile/src/utils/imageMetadata.ts`, que também higieniza) e no servidor (`supabase/functions/_shared/imageInspect.ts`, só leitura). As duas usam as mesmas 14 imagens de exemplo em `tests/fixtures/imagens/`. **Ao mudar uma regra, mude nas duas e regere as imagens:**

```bash
deno run --allow-read --allow-write tests/fixtures/imagens/gerar.ts
```

Se só uma das cópias mudar, os testes do app ou do Deno falham.

## 3. O que falta implantar (só com autorização do grupo)

O administrador faz o deploy depois do merge de #21 e do PR da parte 2. **A ordem importa**:

1. **Cloudflare R2:** no bucket `ki67-imagens`, crie a regra de ciclo de vida `limpa-quarentena`, com prefixo `quarantine/` e exclusão depois de 1 dia. **Nunca** crie regra para `projects/`.
2. **Banco:** `git pull` na `main`. O `npx supabase migration list` deve mostrar pendentes só a `20261113120000` e a `20261118120000`. Depois rode `npx supabase db push`. **Nunca rode `db reset` com o projeto ligado.**
3. **Funções:** `npx supabase functions deploy`, que deve publicar 6 funções, entre elas a `r2-confirm-upload`. Faça logo depois do passo 2: no intervalo, o envio de imagens fica parado.
4. **App:** use a `main` atualizada. Um app antigo recebe erro de permissão ao registrar imagem.

Depois, confira:
- O envio de uma imagem normal funciona.
- Uma imagem com EXIF enviada **fora do app** é recusada.
- O `/diagnostico` está OK.

**Testes que só dá para fazer no ambiente real:**
- O R2 recusa um arquivo trocado depois de pedir a URL (R-11).
- CPU e memória da `r2-confirm-upload` com arquivos perto de 50 MB.
- Um cabeçalho `x-forwarded-for` forjado não deve driblar o limite de login (R-14).

**Deploy da mudança para genérico (R-09/R-24):** as migrações `20261201120000` a `20261201140000` removem o índice e mudam funções que o app usa. Elas só podem ir **junto com o app atualizado** e **com a limpeza dos dados de teste** (`supabase/reset_dados_teste.sql`, na branch do administrador), porque os registros antigos foram selados com os campos removidos.

## 4. O que falta fazer

Na ordem sugerida pelo [06](06-plano-de-execucao.md):

| Tarefa | Resumo | Observação |
|---|---|---|
| R-17 | Log pseudonimizado: o log guarda só um identificador opaco; dados pessoais numa tabela separada que pode ser anonimizada | Grande e sensível: mexe na cadeia de hash do log. As falhas de login gravadas **antes** do R-18 ainda têm o e-mail em texto, e o log é imutável. Decidir em grupo como tratar |
| ~~R-13~~ | Feito em 30/11: demonstração só com `EXPO_PUBLIC_DEMO=true`; sem configuração, tela de erro e build recusado | Concluída |
| R-15 | CSP e cabeçalhos de segurança da versão web | Depende de onde a web vai ser hospedada |
| ~~R-16~~ | Rascunho feito em 30/11: `docs/07-privacidade-lgpd.md`. Faltam os prazos (seção 5) e a base legal, que dependem do professor | Validar com o professor |
| R-19 | Retenção automática com `pg_cron` | **Parada**: esperando os prazos do professor (docs/07, seção 5). Pesquisas podem exigir guardar dados por muito tempo |
| R-20 | Aviso de privacidade com aceite | O texto depende da base legal e do controlador (docs/07) |
| R-21 | Parte 1 feita em 01/12: tela **Meus dados** e exportação (`export_my_data`). Falta a parte 2: anonimizar ao fim do vínculo, que depende dos prazos do professor | Parte 2 pendente |
| ~~R-28~~ | Feito em 30/11 (partes 1 e 2): o autosave guarda só um rascunho (no aparelho e no servidor, sem versão nem log); versão só no "Salvar". Migração `20261130130000` | Concluída |
| ~~R-25~~ | Feito em 30/11: o admin edita o projeto e troca o gestor (tela Projetos > Editar). O banco já aplicava as regras; agora há testes (`99-editar-projeto`) | Concluída |
| ~~R-27~~ | Feito em 30/11 (3 partes): equipe do projeto (só a equipe recebe imagens e valida; retirar não apaga nada; vaga liberada para substituto), tela **Equipe** do gestor e decisão, com justificativa, sobre as análises de quem saiu (contam até o gestor decidir o contrário) | Concluída |
| ~~R-24~~ | Feito em 01/12: classes por projeto (até 20 ativas), editadas pelo admin e pelo gestor na tela **Classes** (nome, cor, símbolo, ordem, desativar); toda mudança aparece destacada no registro de atividades com o antes e o depois | Concluída |
| ~~R-29~~ | Feito em 01/12: no histórico, ver qualquer versão sobre a imagem e comparar duas versões (adicionadas, removidas, classe trocada, movidas), casadas pelo id | Concluída |
| ~~R-30~~ | Feito em 01/12: o avaliador pede a reavaliação com motivo; o gestor aprova (cria versão de reabertura, a finalizada fica intacta, a imagem sai da validação) ou recusa com justificativa; imagem validada não reabre; o gestor compara as duas finalizações | Concluída |
| ~~R-08~~ | Feito em 01/12: `apps/mobile/src/types/supabase.generated.ts` é gerado do banco (`npm run gen:types`, com o Supabase local no ar); `dbChecks.ts` compara as colunas e enums com os tipos do app, e o CI falha se o arquivo gerado estiver desatualizado | Concluída |
| ~~R-09~~ | Feito em 01/12: o sistema é genérico (Segmenta Studio). Sem índice, ICC ou divergência; contagem por classe (`class_counts`) e consenso pelas marcações em que todas as análises concordam | Concluída |
| R-07 | Mover `apps/mobile` → `frontend/` e `supabase/` → `backend/supabase/` | Só no fim, num momento sem PRs abertos |

**Achados que ainda não viraram tarefa.** Os testes de caracterização do banco mostraram o comportamento atual, mas nada foi mudado:
- O gestor lê perfis de usuários de outros projetos.
- O admin não lê as análises.
- O próprio perfil é legível antes do 2FA.

Decidam em grupo se algum deles é problema.

## 4.1 Frontend web experimental (`apps/web`) fora da `main`

O PR #25 trouxe um segundo frontend em HTML/JS puro (`apps/web`). Nos testes, ele mostrou bugs visuais. Também tinha estas lacunas:
- foi testado só contra um servidor simulado;
- não tem testes e não roda no CI;
- traz uma terceira cópia das regras de metadados, sem teste.

Por isso ele foi **isolado**: saiu da `main` até o grupo decidir qual será o frontend oficial. O frontend da `main` continua sendo o `apps/mobile` (Expo), com o layout do Figma do #23.

Nada se perdeu. O código está na branch `Ishida` e no commit `36b7653`. Para trazê-lo de volta numa branch de trabalho:

```bash
git checkout 36b7653 -- apps/web
```

Antes de voltar para a `main`, ele precisa de testes, entrar no CI, usar as regras de metadados testadas com `tests/fixtures/imagens` e ser testado contra o Supabase real.

## 5. Como trabalhar

- **Cada um na sua branch, um PR por tarefa para a `main`.** O administrador revisa e mescla. Ninguém faz commit direto na `main`.
- **TDD:** primeiro um commit `test(...)` que falha, depois o `fix(...)` ou `feat(...)` que o faz passar. O ID da tarefa vai na mensagem, por exemplo `fix(auth): ... (R-18)`.
- **Antes de enviar**, confira as mensagens dos commits:
  ```bash
  npx --yes @commitlint/cli@21.2.3 --config commitlint.config.mjs --from origin/main --to HEAD
  ```
- **Mudança de banco:** sempre uma migração nova em `supabase/migrations/`, nunca editar uma antiga, e um teste pgTAP em `supabase/tests/database/`.
- **Nunca mexer no Supabase ou no Cloudflare reais** sem autorização do grupo. Quem implanta é o administrador.
- **LGPD:** nada de dado de paciente em imagens de teste. Nenhum e-mail em texto no log.

**Rodar tudo localmente** (precisa do Docker Desktop aberto):

```bash
# Banco (pgTAP: 137 verificações)
npx supabase start
npx supabase db reset --local
npx supabase test db

# Edge Functions (Deno), dentro de supabase/functions
deno test --allow-env --allow-read=../../tests/fixtures --allow-net=none --node-modules-dir=none tests/

# App, dentro de apps/mobile
npm test
npx tsc --noEmit
npx expo lint
```

Se o Deno criar um `deno.lock` na raiz do repositório, apague-o.
