#!/usr/bin/env bash
# Instala (ou atualiza) o servidor do Segmenta Studio: Supabase auto-hospedado em Docker,
# com as migrações, as Edge Functions, o backup diário e, se configurado, o túnel.
#
# Primeira vez, de dentro do Ubuntu (WSL), a partir do repositório:
#   sudo bash /mnt/c/Users/<voce>/Documents/SegmentaStudio/ki67/infra/servidor/instalar.sh
# Pode rodar de novo quando quiser: aplica o config.env, as migrações novas e as funções novas.
# Nunca apaga dados nem troca as chaves.
set -euo pipefail
KIT=$(dirname "$(readlink -f "$0")")
. "$KIT/lib.sh"
precisa_root

SETUP_URL=https://raw.githubusercontent.com/supabase/supabase/master/docker/setup.sh

# --- 0. Pré-requisitos do sistema -------------------------------------------------------
if [ "$(ps -p 1 -o comm=)" != systemd ]; then
  if ! grep -q '^systemd=true' /etc/wsl.conf 2>/dev/null; then
    printf '[boot]\nsystemd=true\n' >> /etc/wsl.conf
  fi
  erro "o systemd não está ativo. Ativei em /etc/wsl.conf: no Windows rode 'wsl --shutdown', abra o Ubuntu de novo e repita este comando."
fi

log "Pacotes do sistema"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl ca-certificates jq git openssl age rclone >/dev/null

mkdir -p "$BASE"
chmod 755 "$BASE"

# --- 1. Kit e código do app (cópia local, para não depender da pasta do Windows) ------------
REPO=$(readlink -f "$KIT/../..")
if [ -d "$REPO/supabase/migrations" ] && [ "$KIT" != "$BASE/kit" ]; then
  log "Copiando o kit, as migrações e as funções de $REPO"
  rm -rf "$BASE/kit.novo" "$BASE/app.novo"
  cp -r "$KIT" "$BASE/kit.novo"
  mkdir -p "$BASE/app.novo"
  cp -r "$REPO/supabase/migrations" "$REPO/supabase/functions" "$BASE/app.novo/"
  rm -rf "$BASE/app.novo/functions/tests" "$BASE/app.novo/functions/.env"*
  # Arquivos vindos do Windows podem ter CRLF.
  find "$BASE/kit.novo" "$BASE/app.novo" -type f \( -name '*.sh' -o -name '*.sql' -o -name '*.ts' -o -name '*.yml' -o -name '*.env.example' -o -name '*.service' -o -name '*.timer' -o -name Caddyfile -o -name '*.json' \) -exec sed -i 's/\r$//' {} +
  chmod +x "$BASE/kit.novo/"*.sh
  rm -rf "$BASE/kit" "$BASE/app"
  mv "$BASE/kit.novo" "$BASE/kit"
  mv "$BASE/app.novo" "$BASE/app"
elif [ ! -d "$BASE/app" ]; then
  erro "rode a primeira vez a partir do repositório (infra/servidor/instalar.sh)."
fi

# --- 2. Configuração -------------------------------------------------------------------
if [ ! -f "$CONFIG" ]; then
  cp "$BASE/kit/config.env.example" "$CONFIG"
  chmod 600 "$CONFIG"
  aviso "criei $CONFIG com valores padrão (só este computador, sem R2 nem e-mail)."
fi
carregar_config
URL_PUBLICA=${URL_PUBLICA%/}
ACESSO_EXTERNO=${ACESSO_EXTERNO:-nenhum}
ARMAZENAMENTO=${ARMAZENAMENTO:-local}
R2_BUCKET=${R2_BUCKET:-ki67-imagens}
HOST_PUBLICO=$(printf '%s' "$URL_PUBLICA" | sed -e 's|^[a-z]*://||' -e 's|/.*$||')

# --- 3. Supabase (Docker Engine + arquivos oficiais + chaves) ---------------------------------
if [ ! -f "$SUPA/.env" ]; then
  [ -d "$SUPA" ] && rm -rf "$SUPA"   # sobra de uma tentativa que falhou antes de gerar as chaves
  log "Baixando o instalador oficial do Supabase (instala o Docker Engine e gera as chaves)"
  curl -fsSL "$SETUP_URL" -o "$BASE/setup-supabase.sh"
  (cd "$BASE" && sh setup-supabase.sh -y --project-dir supabase)
  chmod 600 "$SUPA/.env"
fi
systemctl enable --now docker >/dev/null 2>&1 || true

log "Aplicando o config.env ao Supabase"
ENV="$SUPA/.env"
origens_redirect=$(printf '%s' "$APP_ORIGINS" | sed 's/,/\/**,/g; s/$/\/**/')
definir "$ENV" SUPABASE_PUBLIC_URL "$URL_PUBLICA"
definir "$ENV" API_EXTERNAL_URL "$URL_PUBLICA/auth/v1"
definir "$ENV" SITE_URL "$APP_URL"
definir "$ENV" ADDITIONAL_REDIRECT_URLS "$origens_redirect"
definir "$ENV" DISABLE_SIGNUP true            # só o Admin cria contas (pelo app)
definir "$ENV" ENABLE_ANONYMOUS_USERS false
definir "$ENV" ENABLE_PHONE_SIGNUP false
definir "$ENV" ENABLE_PHONE_AUTOCONFIRM false
definir "$ENV" ENABLE_EMAIL_AUTOCONFIRM false
definir "$ENV" STUDIO_DEFAULT_ORGANIZATION "Segmenta Studio"
definir "$ENV" STUDIO_DEFAULT_PROJECT "Segmenta Studio"
if [ "$ACESSO_EXTERNO" = direto ]; then
  case "$URL_PUBLICA" in https://*) ;; *) erro "ACESSO_EXTERNO=direto precisa de URL_PUBLICA=https://<seu domínio>." ;; esac
  definir "$ENV" COMPOSE_FILE docker-compose.yml:docker-compose.segmenta.yml:docker-compose.direto.yml
  definir "$ENV" SITE "$HOST_PUBLICO"
else
  definir "$ENV" COMPOSE_FILE docker-compose.yml:docker-compose.segmenta.yml
  definir "$ENV" SITE ":80"
fi
definir "$ENV" CLOUDFLARE_TUNNEL_TOKEN "${CLOUDFLARE_TUNNEL_TOKEN:-}"
definir "$ENV" TS_HOSTNAME "${TS_HOSTNAME:-segmenta}"
case "$ACESSO_EXTERNO" in
  tailscale)  definir "$ENV" COMPOSE_PROFILES funnel ;;
  cloudflare) [ -n "${CLOUDFLARE_TUNNEL_TOKEN:-}" ] || erro "ACESSO_EXTERNO=cloudflare sem CLOUDFLARE_TUNNEL_TOKEN."
              definir "$ENV" COMPOSE_PROFILES tunel ;;
  *)          definir "$ENV" COMPOSE_PROFILES "" ;;
esac
# Armazenamento local das imagens: credenciais sorteadas uma vez (ficam no .env, que entra no backup).
[ -n "$(env_supa S3_ACCESS_KEY)" ] || definir "$ENV" S3_ACCESS_KEY "segmenta$(openssl rand -hex 6)"
[ -n "$(env_supa S3_SECRET_KEY)" ] || definir "$ENV" S3_SECRET_KEY "$(openssl rand -hex 24)"
definir "$ENV" S3_BUCKET "$R2_BUCKET"
definir "$ENV" HOST_PUBLICO "$HOST_PUBLICO"
definir "$ENV" APP_ORIGINS "$APP_ORIGINS"
if [ -n "${RESEND_API_KEY:-}" ]; then
  remetente=$(printf '%s' "$MAIL_FROM" | sed -n 's/.*<\(.*\)>.*/\1/p'); remetente=${remetente:-$MAIL_FROM}
  definir "$ENV" SMTP_HOST smtp.resend.com
  definir "$ENV" SMTP_PORT 465
  definir "$ENV" SMTP_USER resend
  definir "$ENV" SMTP_PASS "$RESEND_API_KEY"
  definir "$ENV" SMTP_ADMIN_EMAIL "$remetente"
  definir "$ENV" SMTP_SENDER_NAME "Segmenta Studio"
fi
cp "$BASE/kit/docker-compose.segmenta.yml" "$BASE/kit/docker-compose.direto.yml" "$BASE/kit/Caddyfile" "$BASE/kit/tailscale-serve.json" "$SUPA/"

log "Variáveis das Edge Functions"
umask 077
{
  echo "APP_URL=$APP_URL"
  echo "APP_ORIGINS=$APP_ORIGINS"
  for v in R2_BUCKET R2_DOWNLOAD_URL_TTL R2_UPLOAD_URL_TTL RESEND_API_KEY MAIL_FROM; do
    echo "$v=${!v:-}"
  done
  if [ "$ARMAZENAMENTO" = local ]; then
    # O navegador recebe URLs assinadas em URL_PUBLICA/<bucket>/...; a função fala direto com o contêiner.
    echo "R2_ACCOUNT_ID=local"
    echo "R2_ACCESS_KEY_ID=$(env_supa S3_ACCESS_KEY)"
    echo "R2_SECRET_ACCESS_KEY=$(env_supa S3_SECRET_KEY)"
    echo "S3_PUBLIC_URL=$URL_PUBLICA"
    echo "S3_INTERNAL_URL=http://armazenamento:9000"
    echo "S3_REGION=us-east-1"
  else
    for v in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY; do echo "$v=${!v:-}"; done
  fi
  echo "DEV_LOG_2FA_CODE=false"
} > "$SUPA/functions.env"
umask 022

log "Edge Functions do Segmenta"
FN="$SUPA/volumes/functions"
rm -rf "$FN/hello"
for d in "$BASE/app/functions"/*/; do
  nome=$(basename "$d")
  rm -rf "${FN:?}/$nome"
  cp -r "$d" "$FN/$nome"
done

# VM na nuvem: libera 80/443 no firewall do próprio Ubuntu (imagens da Oracle vêm fechadas).
if [ "$ACESSO_EXTERNO" = direto ] && iptables -S INPUT 2>/dev/null | grep -q -- '-j REJECT'; then
  for porta in 80 443; do
    iptables -C INPUT -p tcp --dport $porta -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp --dport $porta -j ACCEPT
  done
  iptables -C INPUT -p udp --dport 443 -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p udp --dport 443 -j ACCEPT
  command -v netfilter-persistent >/dev/null && netfilter-persistent save >/dev/null 2>&1 || true
fi

# --- 4. Subir --------------------------------------------------------------------------
log "Subindo os serviços (a primeira vez baixa ~3 GB de imagens)"
dc up -d --remove-orphans
# Desliga o acesso de fora que não estiver escolhido (perfis fora do COMPOSE_PROFILES).
[ "$ACESSO_EXTERNO" = tailscale ] || dc --profile funnel rm -sf tailscale >/dev/null 2>&1 || true
[ "$ACESSO_EXTERNO" = cloudflare ] || dc --profile tunel rm -sf cloudflared >/dev/null 2>&1 || true
esperar_banco
"$BASE/kit/migrar.sh" "$BASE/app/migrations"
dc restart functions >/dev/null
esperar_api

ENDERECO_TS=""
if [ "$ACESSO_EXTERNO" = tailscale ]; then
  log "Tailscale Funnel"
  for i in $(seq 1 30); do
    ENDERECO_TS=$(docker exec segmenta-tailscale tailscale status --json 2>/dev/null | jq -r '.Self.DNSName // empty' | sed 's/\.$//')
    [ -n "$ENDERECO_TS" ] && break
    link=$(docker logs segmenta-tailscale 2>&1 | grep -o 'https://login.tailscale.com/[^ ]*' | tail -n1)
    if [ -n "$link" ]; then
      aviso "entre na sua conta do Tailscale por este link (uma vez só): $link"
      aviso "depois rode o instalar.sh de novo."
      break
    fi
    sleep 2
  done
  if [ -n "$ENDERECO_TS" ] && [ "$URL_PUBLICA" != "https://$ENDERECO_TS" ]; then
    aviso "o endereço público do Tailscale é https://$ENDERECO_TS"
    aviso "ponha URL_PUBLICA=https://$ENDERECO_TS em $CONFIG e rode o instalar.sh de novo."
  fi
fi

# --- 5. Backup diário ----------------------------------------------------------------------
if [ ! -f "$BASE/backup.key" ]; then
  log "Gerando a chave dos backups"
  age-keygen -o "$BASE/backup.key" 2>/dev/null
  chmod 600 "$BASE/backup.key"
  NOVA_CHAVE=1
fi
sed "s|^OnCalendar=.*|OnCalendar=*-*-* ${BACKUP_HORARIO:-03:00}:00|" "$BASE/kit/systemd/segmenta-backup.timer" > /etc/systemd/system/segmenta-backup.timer
cp "$BASE/kit/systemd/segmenta-backup.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now segmenta-backup.timer >/dev/null

# --- 6. Resumo -----------------------------------------------------------------------------
chave_app=$(env_supa SUPABASE_PUBLISHABLE_KEY)
[ -n "$chave_app" ] || chave_app=$(env_supa ANON_KEY)
cat <<FIM

$(log "Servidor do Segmenta Studio no ar.")
  API (EXPO_PUBLIC_SUPABASE_URL):           $URL_PUBLICA
  Chave pública (…_PUBLISHABLE_KEY):        $chave_app
  Painel (Studio, só neste PC):             http://localhost:8000  usuário $(env_supa DASHBOARD_USERNAME)
                                            senha: sudo grep DASHBOARD_PASSWORD $SUPA/.env
  Próximo backup:                           $(systemctl list-timers segmenta-backup.timer --no-legend | awk '{print $1, $2, $3}')
  Acesso de fora:                           $ACESSO_EXTERNO${ENDERECO_TS:+ (https://$ENDERECO_TS)}
  Imagens:                                  $([ "$ARMAZENAMENTO" = local ] && echo "neste PC (volume segmenta-arquivos)" || echo "Cloudflare R2")
  Backup:                                   /opt/segmenta/backups$([ -n "${BACKUP_HD_EXTERNO:-}" ] && echo " + HD $BACKUP_HD_EXTERNO")$(r2_configurado && echo " + R2")
  E-mail:                                   $([ -n "${RESEND_API_KEY:-}" ] && echo "Resend" || echo "NÃO configurado")

Primeiro administrador:  sudo $BASE/kit/criar-admin.sh voce@utfpr.edu.br "Seu Nome"
FIM
if [ "${NOVA_CHAVE:-0}" = 1 ]; then
  aviso "guarde uma cópia de $BASE/backup.key FORA deste computador (gerenciador de senhas,"
  aviso "pendrive no cofre). Sem ela, nenhum backup pode ser aberto. Para ver: sudo cat $BASE/backup.key"
fi
