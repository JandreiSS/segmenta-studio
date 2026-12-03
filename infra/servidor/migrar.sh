#!/usr/bin/env bash
# Aplica as migrações de supabase/migrations que ainda não rodaram, em ordem, cada uma
# numa transação. Registra em supabase_migrations.schema_migrations (a mesma tabela da
# Supabase CLI), então rodar de novo não repete nada.
# Uso: sudo ./migrar.sh [pasta-das-migracoes]   (padrão: /opt/segmenta/app/migrations)
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/lib.sh"
precisa_root

PASTA=${1:-$BASE/app/migrations}
[ -d "$PASTA" ] || erro "pasta de migrações não encontrada: $PASTA"
esperar_banco

sql <<'SQL'
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
  version text primary key, statements text[], name text
);
SQL

aplicadas=0
for arq in "$PASTA"/*.sql; do
  nome=$(basename "$arq" .sql)
  versao=${nome%%_*}
  [[ $versao =~ ^[0-9]+$ ]] || { aviso "ignorando $nome (sem número de versão)"; continue; }
  ja=$(sql -tA -c "select 1 from supabase_migrations.schema_migrations where version = '$versao'")
  [ "$ja" = 1 ] && continue
  log "Migração $nome"
  {
    echo 'begin;'
    cat "$arq"
    echo
    echo "insert into supabase_migrations.schema_migrations (version, name) values ('$versao', '${nome#*_}');"
    echo 'commit;'
  } | sql || erro "a migração $nome falhou; nada dela ficou no banco. Corrija e rode de novo."
  aplicadas=$((aplicadas + 1))
done

# O PostgREST relê o esquema.
sql -c "notify pgrst, 'reload schema';"
log "Migrações: $aplicadas nova(s) aplicada(s)."
