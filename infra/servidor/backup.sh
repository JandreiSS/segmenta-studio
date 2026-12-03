#!/usr/bin/env bash
# Backup diário: banco (public, private, auth, migrações) + configuração (.env com as chaves).
# Tudo cifrado com age (chave em /opt/segmenta/backup.key) e enviado ao R2.
# Guarda os 7 últimos neste computador; no R2, apaga os mais velhos que BACKUP_RETENCAO_DIAS.
# O systemd roda todo dia (segmenta-backup.timer). Manual: sudo ./backup.sh
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/lib.sh"
precisa_root
carregar_config

CHAVE="$BASE/backup.key"
DESTINO="$BASE/backups"
[ -f "$CHAVE" ] || erro "falta a chave $CHAVE (o instalar.sh cria)."
mkdir -p "$DESTINO"
chmod 700 "$DESTINO"

carimbo=$(date +%Y%m%d-%H%M%S)
trab=$(mktemp -d)
trap 'rm -rf "$trab"' EXIT

log "Exportando o banco"
docker exec -e PGPASSWORD="$(env_supa POSTGRES_PASSWORD)" supabase-db \
  pg_dump -h 127.0.0.1 -U supabase_admin -d postgres -Fc \
  -n public -n private -n auth -n supabase_migrations > "$trab/banco.dump"
[ -s "$trab/banco.dump" ] || erro "o pg_dump não gerou nada."

cp "$SUPA/.env" "$trab/supabase.env"
cp "$CONFIG" "$trab/config.env"
printf 'data=%s\nversao_supabase=%s\n' "$carimbo" "$(cat "$SUPA/.supabase-version" 2>/dev/null | grep '^ref=' || true)" > "$trab/LEIA.txt"

arquivo="$DESTINO/segmenta-$carimbo.tar.age"
tar -C "$trab" -c . | age -r "$(age-keygen -y "$CHAVE")" -o "$arquivo"
chmod 600 "$arquivo"
log "Backup local: $arquivo ($(du -h "$arquivo" | cut -f1))"

# Mantém os 7 mais recentes aqui.
ls -1t "$DESTINO"/segmenta-*.tar.age 2>/dev/null | tail -n +8 | xargs -r rm -f

# HD externo (opcional): banco cifrado + cópia das imagens.
if [ -n "${BACKUP_HD_EXTERNO:-}" ]; then
  if [ -d "$BACKUP_HD_EXTERNO" ]; then
    log "Copiando para o HD externo ($BACKUP_HD_EXTERNO)"
    mkdir -p "$BACKUP_HD_EXTERNO/banco"
    cp "$arquivo" "$BACKUP_HD_EXTERNO/banco/"
    ls -1t "$BACKUP_HD_EXTERNO"/banco/segmenta-*.tar.age 2>/dev/null | tail -n +31 | xargs -r rm -f
    if [ "${ARMAZENAMENTO:-local}" = local ]; then
      RCLONE_CONFIG_ARQ_TYPE=s3 RCLONE_CONFIG_ARQ_PROVIDER=Other       RCLONE_CONFIG_ARQ_ENDPOINT=http://127.0.0.1:9000       RCLONE_CONFIG_ARQ_ACCESS_KEY_ID="$(env_supa S3_ACCESS_KEY)"       RCLONE_CONFIG_ARQ_SECRET_ACCESS_KEY="$(env_supa S3_SECRET_KEY)"         rclone copy "arq:${R2_BUCKET:-ki67-imagens}" "$BACKUP_HD_EXTERNO/imagens" --checksum
      # copy (não sync): uma imagem apagada por engano no servidor continua no HD.
    fi
  else
    aviso "HD externo não encontrado em $BACKUP_HD_EXTERNO (desconectado?). Backup só local hoje."
  fi
fi

if r2_configurado; then
  log "Enviando ao R2 ($BACKUP_R2_BUCKET)"
  rclone_r2 copy "$arquivo" "r2:$BACKUP_R2_BUCKET/banco/" --s3-no-check-bucket
  rclone_r2 delete "r2:$BACKUP_R2_BUCKET/banco/" --min-age "${BACKUP_RETENCAO_DIAS:-30}d"
  log "Backup no R2 concluído."
else
  log "Sem nuvem configurada: backup só neste PC${BACKUP_HD_EXTERNO:+ e no HD externo}."
fi
