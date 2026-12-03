# Funções comuns aos scripts do servidor. Use com: . "$(dirname "$0")/lib.sh"
# shellcheck shell=bash

BASE=${SEGMENTA_BASE:-/opt/segmenta}
SUPA="$BASE/supabase"
CONFIG="$BASE/config.env"

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
aviso() { printf '\033[1;33mATENÇÃO:\033[0m %s\n' "$*" >&2; }
erro() { printf '\033[1;31mERRO:\033[0m %s\n' "$*" >&2; exit 1; }

precisa_root() {
  [ "$(id -u)" = 0 ] || erro "rode como root (sudo $0, ou wsl -d Ubuntu-24.04 -u root ...)."
}

carregar_config() {
  [ -f "$CONFIG" ] || erro "falta $CONFIG. Rode o instalar.sh primeiro."
  set -a
  # shellcheck disable=SC1090
  . "$CONFIG"
  set +a
}

# Lê uma variável do .env do Supabase.
env_supa() { grep -m1 "^$1=" "$SUPA/.env" | cut -d= -f2- | sed -e 's/^"\(.*\)"$/\1/'; }

# Troca (ou acrescenta) VAR=valor num arquivo .env.
definir() {
  local arq=$1 var=$2 val=$3 tmp
  tmp=$(mktemp)
  if grep -q "^$var=" "$arq"; then
    awk -v v="$var" -v n="$val" 'BEGIN{FS=OFS="="} $1==v{print v "=" n; next} {print}' "$arq" > "$tmp"
  else
    cat "$arq" > "$tmp"
    printf '%s=%s\n' "$var" "$val" >> "$tmp"
  fi
  cat "$tmp" > "$arq"
  rm -f "$tmp"
}

dc() { (cd "$SUPA" && docker compose "$@"); }

# SQL no banco. Uso: sql [psql args...]  (stdin ou -c). USUARIO=supabase_admin para superusuário.
sql() {
  docker exec -i -e PGPASSWORD="$(env_supa POSTGRES_PASSWORD)" supabase-db \
    psql -h 127.0.0.1 -U "${USUARIO:-postgres}" -d "${BANCO:-postgres}" -v ON_ERROR_STOP=1 -X -q "$@"
}

esperar_banco() {
  local i
  for i in $(seq 1 90); do
    if sql -tAc 'select 1' >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  erro "o banco não respondeu em 3 minutos (veja: cd $SUPA && docker compose logs db)."
}

esperar_api() {
  local i
  for i in $(seq 1 90); do
    if curl -fsS -o /dev/null "http://localhost:8000/auth/v1/health" -H "apikey: $(env_supa ANON_KEY)"; then return 0; fi
    sleep 2
  done
  erro "a API não respondeu em 3 minutos (veja: cd $SUPA && docker compose ps)."
}

# rclone sem arquivo de configuração: o remoto "r2" vem das variáveis do config.env.
r2_configurado() { [ -n "${R2_ACCOUNT_ID:-}" ] && [ -n "${R2_ACCESS_KEY_ID:-}" ] && [ -n "${R2_SECRET_ACCESS_KEY:-}" ]; }
rclone_r2() {
  RCLONE_CONFIG_R2_TYPE=s3 \
  RCLONE_CONFIG_R2_PROVIDER=Cloudflare \
  RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
  RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
  RCLONE_CONFIG_R2_ENDPOINT="https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com" \
  RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true \
    rclone "$@"
}
