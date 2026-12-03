#!/usr/bin/env bash
# Restaura um backup gerado pelo backup.sh.
#
#   sudo ./restaurar.sh --teste [ARQUIVO]   restaura num banco à parte (restore_teste), confere
#                                           e apaga. Não mexe no banco de produção. Faça todo mês.
#   sudo ./restaurar.sh ARQUIVO             SUBSTITUI o banco de produção pelo do backup.
#
# ARQUIVO: um segmenta-*.tar.age local, ou "r2:" para baixar o mais recente do R2.
# Sem ARQUIVO no --teste, usa o backup local mais recente.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/lib.sh"
precisa_root
carregar_config

TESTE=0
if [ "${1:-}" = --teste ]; then TESTE=1; shift; fi
ARQ=${1:-}
CHAVE="$BASE/backup.key"
[ -f "$CHAVE" ] || erro "falta a chave $CHAVE. Copie para lá a chave guardada fora do servidor."

trab=$(mktemp -d)
trap 'rm -rf "$trab"' EXIT

if [ "$ARQ" = r2: ]; then
  r2_configurado || erro "R2 não configurado em $CONFIG."
  ultimo=$(rclone_r2 lsf "r2:$BACKUP_R2_BUCKET/banco/" | sort | tail -n1)
  [ -n "$ultimo" ] || erro "nenhum backup no R2."
  log "Baixando $ultimo do R2"
  rclone_r2 copy "r2:$BACKUP_R2_BUCKET/banco/$ultimo" "$trab/"
  ARQ="$trab/$ultimo"
elif [ -z "$ARQ" ]; then
  [ $TESTE = 1 ] || erro "diga qual arquivo restaurar (ou r2: para o mais recente do R2)."
  ARQ=$(ls -1t "$BASE"/backups/segmenta-*.tar.age 2>/dev/null | head -n1)
  [ -n "$ARQ" ] || erro "nenhum backup local em $BASE/backups."
fi
[ -f "$ARQ" ] || erro "arquivo não encontrado: $ARQ"

log "Abrindo $(basename "$ARQ")"
mkdir "$trab/x"
age -d -i "$CHAVE" "$ARQ" | tar -C "$trab/x" -x
[ -s "$trab/x/banco.dump" ] || erro "o backup não tem banco.dump."
docker cp "$trab/x/banco.dump" supabase-db:/tmp/restaurar.dump
trap 'rm -rf "$trab"; docker exec supabase-db rm -f /tmp/restaurar.dump >/dev/null 2>&1 || true' EXIT

PG=(docker exec -e PGPASSWORD="$(env_supa POSTGRES_PASSWORD)" supabase-db)

if [ $TESTE = 1 ]; then
  log "Restaurando no banco de teste restore_teste"
  USUARIO=supabase_admin sql -c 'drop database if exists restore_teste;' -c 'create database restore_teste;'
  USUARIO=supabase_admin BANCO=restore_teste sql -c 'drop schema public cascade;' \
    -c 'create schema if not exists extensions;' \
    -c 'create extension if not exists pgcrypto with schema extensions;' \
    -c 'create extension if not exists "uuid-ossp" with schema extensions;'
  "${PG[@]}" pg_restore -h 127.0.0.1 -U supabase_admin -d restore_teste --no-owner --no-privileges \
    /tmp/restaurar.dump > "$trab/saida.txt" 2>&1 || true
  log "Conferência (backup → produção):"
  for t in auth.users public.profiles; do
    b=$(USUARIO=supabase_admin BANCO=restore_teste sql -tA -c "select count(*) from $t" 2>/dev/null || echo ERRO)
    p=$(USUARIO=supabase_admin sql -tA -c "select count(*) from $t")
    printf '  %-18s %8s  →  %s\n' "$t" "$b" "$p"
  done
  ntab=$(USUARIO=supabase_admin BANCO=restore_teste sql -tA -c "select count(*) from information_schema.tables where table_schema in ('public','private')")
  printf '  tabelas public/private no backup: %s\n' "$ntab"
  nerr=$(grep -c '^pg_restore: error' "$trab/saida.txt" || true)
  [ "$nerr" = 0 ] || { aviso "$nerr aviso(s) do pg_restore (normalmente extensões/papéis do banco de teste):"; grep '^pg_restore: error' "$trab/saida.txt" | head -n 5 >&2; }
  USUARIO=supabase_admin sql -c 'drop database restore_teste;'
  log "Teste de restauração concluído. O banco de produção não foi alterado."
  exit 0
fi

echo
aviso "Isto SUBSTITUI todos os dados atuais pelos do backup $(basename "$ARQ")."
read -rp "Digite RESTAURAR para continuar: " ok
[ "$ok" = RESTAURAR ] || erro "cancelado."

log "Fazendo um backup do estado atual antes de restaurar"
"$(dirname "$(readlink -f "$0")")/backup.sh" || aviso "não consegui fazer o backup prévio."

log "Parando quem usa o banco"
dc stop auth rest realtime functions storage meta studio supavisor
log "Restaurando"
"${PG[@]}" pg_restore -h 127.0.0.1 -U supabase_admin -d postgres --clean --if-exists \
  /tmp/restaurar.dump > "$trab/saida.txt" 2>&1 || true
grep '^pg_restore: error' "$trab/saida.txt" >&2 || true
dc up -d
esperar_api
log "Restauração concluída. Os arquivos de configuração do backup estão em:"
mkdir -p "$BASE/restaurado"
cp "$trab/x/"*.env "$BASE/restaurado/"
chmod 600 "$BASE/restaurado/"*.env
echo "  $BASE/restaurado/ (supabase.env e config.env). Se este é um servidor NOVO, copie"
echo "  supabase.env para $SUPA/.env e config.env para $CONFIG e rode o instalar.sh,"
echo "  para manter as mesmas chaves (assim o app instalado continua funcionando)."
