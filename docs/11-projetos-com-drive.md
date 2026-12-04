# 11 · Cadastro aberto e projetos com as imagens no Google Drive

Qualquer pessoa pode criar a própria conta e montar um projeto cego com as imagens numa pasta do **Google Drive dela**. Os avaliadores e validadores são convidados pelo e-mail. As imagens não passam pelo Cloudflare R2: ficam no Drive de quem criou o projeto. O Segmenta guarda só as anotações, que ocupam poucos KB por imagem.

## Como funciona para quem usa

1. **Criar conta:** em [segmentastudio.pages.dev](https://segmentastudio.pages.dev) ou no app de desktop, **Entrar > Criar conta**. A conta nasce com os papéis gestor, avaliador e validador.
2. **Criar o projeto:** em **Gestor**, use **Novo projeto**. O código sai como `DRV-XXXXXX`. Cada conta cria até 20 projetos.
3. **Preparar a pasta:** no Google Drive, crie uma pasta só com as imagens do lote (JPG ou PNG, até 50 MB cada) e compartilhe como **Qualquer pessoa com o link** (leitor). Tire do nome dos arquivos qualquer dado do paciente: o nome não aparece para os avaliadores, mas fica na pasta.
4. **Criar o lote:** em **Lotes**, cole o link da pasta e use **Sincronizar com o Drive**. Sincronizar de novo traz só as imagens novas. Subpastas e outros formatos ficam de fora, e o relatório diz o motivo.
5. **Convidar a equipe:** em **Equipe**, digite o e-mail da conta da pessoa no Segmenta e o papel. Se a pessoa ainda não tem conta, o app avisa: peça que ela crie a conta e convide de novo.
6. **Atribuir, anotar e validar:** igual aos projetos do R2.
7. **Exportar:** em **Exportação**, **ZIP por avaliador** gera uma pasta por avaliador (`avaliador-01`, `avaliador-02`… em ordem fixa, sem nome), com um JSON no formato Labelme por imagem, mais `contagens.csv` e `LEIA-ME.txt`.

## Privacidade

- Quem se cadastrou sozinho **não vê a lista de usuários**. Só convida pelo e-mail exato, e o convite não revela nada além de "tem conta" ou "não tem conta".
- Contas de cadastro aberto também não aparecem na lista de candidatos dos gestores criados pelo admin.
- O link da pasta é público. Qualquer pessoa com o link vê as imagens, então use uma pasta só para o estudo e sem dado identificável.

## Como funciona por dentro

- Uma imagem do Drive é uma `image_version` comum com `storage_key = 'drive:<loteId>:<fileId>'`. Editor, versões, atribuição, validação e consenso não mudaram.
- `drive-sync` (Edge Function) lista a pasta com a chave do Google e registra cada imagem por `register_drive_image` (só service_role). Quando o Drive não informa o SHA-256 ou as dimensões, a função baixa o arquivo e confere.
- `r2-download-url` devolve, para imagens do Drive, o endereço `alt=media` da Drive API. O RLS continua decidindo quem recebe o endereço.
- O SHA-256 só é único entre as imagens do R2: a mesma foto pode estar no Drive de duas pessoas. A cota do R2 ignora as imagens do Drive.
- `auth-signup` cria a conta já confirmada, com `app_metadata { roles, self_signup: true }`. Limites: 5 cadastros por IP por hora e 300 por dia. O Supabase Auth grava o `app_metadata` depois do insert, por isso um trigger na atualização de `auth.users` completa os papéis do perfil.
- Migrações: `20261204120000_projetos_drive.sql` e `20261204130000_corrige_guard_storage.sql`. Testes: `supabase/tests/database/99k-projetos-drive.test.sql` e `supabase/functions/tests/drive.test.ts`.

## Configuração (uma vez)

1. No [Google Cloud Console](https://console.cloud.google.com/), crie um projeto, ative a **Google Drive API** e crie uma **chave de API** restrita à Drive API.
2. Grave a chave como segredo `GOOGLE_API_KEY` das Edge Functions (Supabase > **Edge Functions > Secrets**). Sem ela, a sincronização responde 503.
3. Implante `auth-signup` e `drive-sync` (`verify_jwt = false` no `config.toml`: as duas conferem o token por conta própria).

## Limitações

- **Confirmação de e-mail:** sem serviço de e-mail próprio, a conta nasce confirmada e ninguém confere se o e-mail é da pessoa. Com o Resend configurado, dá para passar a mandar o link de confirmação.
- **Cota do Google:** a chave de API tem cota diária da Drive API. Lotes muito grandes ou muitos avaliadores abrindo imagens ao mesmo tempo podem esbarrar nela.
- **A pasta continua sob controle de quem criou:** se a pessoa apagar um arquivo ou fechar o compartilhamento, a imagem some para a equipe. As anotações já feitas continuam no Segmenta.
