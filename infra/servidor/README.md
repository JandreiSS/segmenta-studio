# Servidor do Segmenta Studio (Supabase auto-hospedado)

Este kit põe o backend do Segmenta Studio (banco, login, Edge Functions **e as imagens**) num PC com Windows, dentro do **WSL2 (Ubuntu 24.04) com Docker Engine**. É o Supabase oficial, de código aberto e sem custo de licença. As imagens ficam neste PC, num armazenamento compatível com S3 (RustFS); o Cloudflare R2 continua como opção (`ARMAZENAMENTO=r2`).

```mermaid
flowchart LR
    A["App (desktop / web)"] -- HTTPS --> X["Acesso de fora<br/>(TI da UTFPR, Tailscale ou Cloudflare)"]
    X --> P["Portaria (Caddy) :8080<br/>só /auth, /rest, /functions<br/>e /ki67-imagens assinado"]
    subgraph PC [PC da universidade · WSL2 · Docker]
      P --> API["api-gw :8000"] --> AU[Auth] & R[REST] & F["Edge Functions"]
      AU & R & F --> DB[(Postgres 17)]
      P --> S3[("Imagens<br/>RustFS")]
      F --> S3
    end
    DB -. "backup diário cifrado" .-> B["/opt/segmenta/backups<br/>(+ HD externo, opcional)"]
```

## O que precisa ficar valendo

- **O PC fica ligado e na tomada.** Desligado, ninguém acessa. Se reiniciar (queda de energia, atualização do Windows), tudo volta sozinho em ~2 minutos, sem ninguém entrar na conta (com o `manter-no-ar.ps1`).
- **Um caminho de fora até a portaria** (porta 8080). Veja [Acesso de fora](#acesso-de-fora).
- **Recursos:** 4 GB de RAM livres para o WSL e disco para as imagens (o WSL usa o disco do Windows).

## Segurança

- **A portaria (Caddy) é a única porta exposta**, e só deixa passar o que o app usa: `/auth/v1`, `/rest/v1`, `/functions/v1` e os arquivos do bucket. O resto responde 404, inclusive o painel (Studio), que só abre neste PC em `http://localhost:8000`.
- **Imagens só com URL assinada** pela Edge Function, que vale poucos minutos. O tamanho, o tipo e o SHA-256 entram na assinatura: um arquivo diferente do declarado é recusado (403).
- **Dados com RLS** (cada avaliador só vê o que pode, às cegas). **Cadastro público desligado**: só o Admin cria contas.
- Postgres e o console do armazenamento atendem só `127.0.0.1`.

## Instalação (uma vez)

1. **WSL2 + Ubuntu.** No PowerShell como Administrador: `wsl --install -d Ubuntu-24.04`. Reinicie o Windows.
2. **Servidor.** No PowerShell:
   ```powershell
   wsl -d Ubuntu-24.04 -u root -- bash /mnt/c/Users/<voce>/Documents/SegmentaStudio/ki67/infra/servidor/instalar.sh
   ```
   A primeira execução cria `/opt/segmenta/config.env` com valores padrão. Se o systemd não estiver ativo, o script ativa e pede `wsl --shutdown` e repetir.
3. **Primeiro administrador:** `wsl -d Ubuntu-24.04 -u root -- /opt/segmenta/kit/criar-admin.sh voce@utfpr.edu.br "Seu Nome"`.
4. **Guarde a chave dos backups** fora do PC: `wsl -d Ubuntu-24.04 -u root -- cat /opt/segmenta/backup.key` → gerenciador de senhas. Sem ela, nenhum backup abre.
5. **Manter no ar:** no PowerShell como Administrador, `powershell -ExecutionPolicy Bypass -File .\manter-no-ar.ps1`.
6. **Acesso de fora** (abaixo) e, com o endereço definitivo em `URL_PUBLICA`, o **instalador oficial do app**: em `apps/mobile/.env`, `EXPO_PUBLIC_SUPABASE_URL` = `URL_PUBLICA` e `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` = a chave que o `instalar.sh` mostra. Depois `cd apps/desktop && npm run build`.

Para mudar algo: `wsl -d Ubuntu-24.04 -u root -- nano /opt/segmenta/config.env` e rode o `instalar.sh` de novo.

## Acesso de fora

O app precisa de **um endereço HTTPS fixo** que chegue à portaria (`http://localhost:8080` neste PC). Trocar o endereço depois exige gerar o instalador do app de novo.

| Caminho | Como | Situação na UTFPR |
| --- | --- | --- |
| **VM gratuita na nuvem** (recomendado sem TI) | Oracle Cloud Always Free + DuckDNS; `ACESSO_EXTERNO=direto`, HTTPS automático. Passo a passo: [vm-oracle.md](vm-oracle.md) | Funciona |
| TI da universidade | A TI publica `https://segmenta.<campus>.utfpr.edu.br` no proxy/firewall dela e encaminha para este PC, porta 8080. Modelo do pedido: [pedido-ti.md](pedido-ti.md) | Precisa de chamado |
| Tailscale Funnel | `ACESSO_EXTERNO=tailscale`; o `instalar.sh` mostra o link de login e o endereço `https://segmenta.<rede>.ts.net` | **Bloqueado** pelo firewall (Fortinet responde 403) |
| Cloudflare Tunnel | Domínio na Cloudflare; `ACESSO_EXTERNO=cloudflare` + `CLOUDFLARE_TUNNEL_TOKEN`; hostname → `http://portaria:80` | **Bloqueado** pelo firewall |

Com o endereço da TI: `URL_PUBLICA=https://segmenta...` e `ACESSO_EXTERNO=nenhum` (o acesso é feito pela TI). Depois libere a porta só para o proxy dela: `manter-no-ar.ps1 -IpProxyTI <ip do proxy>` (PowerShell como Administrador).

## Rotina

| Quando | O quê |
| --- | --- |
| Automático, todo dia às 03:00 | Backup cifrado (banco + chaves) em `/opt/segmenta/backups` (7 últimos); com `BACKUP_HD_EXTERNO`, também no HD (banco + imagens) |
| Todo mês | `restaurar.sh --teste` (restaura num banco à parte, compara contagens e apaga) |
| Ao atualizar o app (migrações/funções novas) | Rode o `instalar.sh` de novo a partir do repositório |
| A cada poucos meses | Atualizar o Supabase: `cd /opt/segmenta/supabase && sh update.sh` (backup antes) |

**HD externo (quando quiser):** conecte o HD, crie a pasta (ex. `E:\segmenta-backup`) e ponha `BACKUP_HD_EXTERNO=/mnt/e/segmenta-backup` no `config.env`. As imagens vão para lá como arquivos comuns; o banco vai cifrado.

Comandos úteis (no Ubuntu, como root): `cd /opt/segmenta/supabase && docker compose ps` (estado), `docker compose logs -f functions` (logs), `systemctl list-timers segmenta-backup.timer` (próximo backup), `journalctl -u segmenta-backup` (resultado dos backups).

## Desastre: o PC morreu

Num PC novo: passos 1 e 2 da instalação, copie a `backup.key` para `/opt/segmenta/backup.key` e restaure o banco com `restaurar.sh <arquivo>` (do HD) ou `restaurar.sh r2:`. O script deixa o `supabase.env` e o `config.env` do backup em `/opt/segmenta/restaurado/`: copie-os para `/opt/segmenta/supabase/.env` e `/opt/segmenta/config.env` e rode o `instalar.sh` (mesmas chaves = o app instalado continua funcionando). As imagens voltam do HD com `rclone copy` para o armazenamento local. **Sem HD externo, as imagens não têm cópia.**

## Arquivos

| Arquivo | Para quê |
| --- | --- |
| `instalar.sh` | Instala e atualiza (idempotente; nunca apaga dados nem troca chaves) |
| `config.env.example` | Modelo do `/opt/segmenta/config.env` |
| `docker-compose.segmenta.yml` | Acréscimos ao compose oficial: armazenamento, portaria, Tailscale, Cloudflare |
| `Caddyfile` | Regras da portaria |
| `tailscale-serve.json` | Funnel do Tailscale para a portaria |
| `migrar.sh` | Aplica as migrações novas (mesma tabela da Supabase CLI) |
| `criar-admin.sh` | Cria/promove o administrador |
| `backup.sh`, `restaurar.sh` | Backup cifrado e restauração (com modo `--teste`) |
| `systemd/` | Timer do backup diário |
| `manter-no-ar.ps1` | Ajustes do Windows para o servidor não parar |
| `docker-compose.direto.yml` | VM com IP público: portaria em 80/443 com HTTPS automático |
| `vm-oracle.md` | Passo a passo da VM gratuita na Oracle Cloud |
| `pedido-ti.md` | Modelo de pedido à TI para publicar o servidor |
