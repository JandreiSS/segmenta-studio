#!/usr/bin/env bash
# Cria o primeiro administrador (ou promove um usuário que já existe).
# Uso: sudo ./criar-admin.sh voce@utfpr.edu.br "Seu Nome"
# A senha é pedida no terminal e não aparece na tela nem fica gravada.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/lib.sh"
precisa_root

EMAIL=$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')
NOME=${2:-Administrador}
[[ $EMAIL == *@*.* ]] || erro "uso: $0 email@instituicao.edu.br \"Seu Nome\""
esperar_api

existe=$(printf '%s' "select 1 from auth.users where email = :'email'" | sql -tA -v email="$EMAIL")
if [ "$existe" != 1 ]; then
  read -rsp "Senha para $EMAIL (mínimo 12 caracteres): " SENHA; echo
  read -rsp "Repita a senha: " SENHA2; echo
  [ "$SENHA" = "$SENHA2" ] || erro "as senhas não conferem."
  [ ${#SENHA} -ge 12 ] || erro "use pelo menos 12 caracteres."
  CHAVE=$(env_supa SERVICE_ROLE_KEY)
  corpo=$(jq -n --arg e "$EMAIL" --arg p "$SENHA" --arg n "$NOME" \
    '{email:$e, password:$p, email_confirm:true, user_metadata:{name:$n}}')
  unset SENHA SENHA2
  resp=$(curl -sS -w '\n%{http_code}' -X POST "http://localhost:8000/auth/v1/admin/users" \
    -H "apikey: $CHAVE" -H "Authorization: Bearer $CHAVE" -H 'Content-Type: application/json' \
    --data-binary @- <<<"$corpo")
  codigo=$(tail -n1 <<<"$resp")
  [ "$codigo" = 200 ] || erro "o Auth recusou ($codigo): $(head -n -1 <<<"$resp")"
  log "Usuário $EMAIL criado."
fi

sql -v email="$EMAIL" -v nome="$NOME" <<'SQL'
update public.profiles set roles = '{admin}', name = :'nome', is_active = true where email = :'email';
SQL
linha=$(printf '%s' "select email || '  ' || array_to_string(roles, ',') from public.profiles where email = :'email'" | sql -tA -v email="$EMAIL")
[ -n "$linha" ] || erro "o perfil não apareceu em public.profiles (as migrações rodaram?)."
log "Administrador pronto: $linha"
