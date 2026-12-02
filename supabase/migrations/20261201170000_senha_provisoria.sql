-- Senha provisória com troca obrigatória no primeiro login (RF-04).
--
-- O admin pode cadastrar a pessoa com uma senha gerada pelo sistema (mostrada uma vez) em
-- vez do convite por e-mail. A conta fica com must_change_password = true e, até a troca,
-- nenhum dado é liberado: has_role e is_active_user exigem password_ok(), do mesmo jeito
-- que exigem o 2FA. Só o backend liga e desliga a marca (guard_profile), e as duas
-- mudanças entram no log (SENHA_PROVISORIA_GERADA, SENHA_PROVISORIA_TROCADA).

alter table public.profiles add column must_change_password boolean not null default false;

create function private.password_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.profiles p where p.id = auth.uid() and p.must_change_password)
$$;
revoke execute on function private.password_ok() from public, anon;
grant execute on function private.password_ok() to authenticated, service_role;

create or replace function private.is_active_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active)
     and private.two_factor_ok()
     and private.password_ok()
$$;

create or replace function private.has_role(p_role public.app_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p
                 where p.id = auth.uid() and p.is_active and p_role = any (p.roles))
     and private.two_factor_ok()
     and private.password_ok()
$$;

create or replace function private.guard_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.id <> old.id or new.created_at <> old.created_at or new.created_by is distinct from old.created_by then
    perform private.forbid('Campos de identificação do perfil são imutáveis.');
  end if;

  if (new.roles is distinct from old.roles
      or new.is_active is distinct from old.is_active
      or new.email is distinct from old.email)
     and not (private.is_admin() or private.is_backend()) then
    perform private.forbid('Somente o administrador altera papéis, e-mail ou status de usuários.');
  end if;

  -- Senha provisória: só o backend liga e desliga a marca (Edge Functions de cadastro e troca).
  if new.must_change_password is distinct from old.must_change_password and not private.is_backend() then
    perform private.forbid('A marca de senha provisória só muda pelas funções do servidor.');
  end if;

  -- Evita que o admin se tranque fora do sistema.
  if not private.is_backend() and new.id = auth.uid() and 'admin' = any (old.roles)
     and (not new.is_active or not ('admin' = any (new.roles))) then
    perform private.forbid('Você não pode desativar a própria conta nem remover o próprio papel de administrador.');
  end if;

  if new.is_active is distinct from old.is_active then
    if new.is_active then
      new.deactivated_at := null;
      new.deactivated_by := null;
    else
      new.deactivated_at := now();
      new.deactivated_by := auth.uid();
    end if;
  end if;
  return new;
end $$;

create or replace function private.audit_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.write_audit('USUARIO_CRIADO', 'user_management', 'profile', new.id,
      p_details => jsonb_build_object('email', new.email, 'roles', to_jsonb(new.roles)),
      p_user_id => coalesce(auth.uid(), new.created_by));
    return new;
  end if;

  if new.must_change_password is distinct from old.must_change_password then
    perform private.write_audit(case when new.must_change_password then 'SENHA_PROVISORIA_GERADA'
                                     else 'SENHA_PROVISORIA_TROCADA' end,
      'user_management', 'profile', new.id, p_details => jsonb_build_object('alvo', new.email));
  end if;

  if new.roles is distinct from old.roles then
    perform private.write_audit('PAPEIS_ALTERADOS', 'user_management', 'profile', new.id,
      p_details => jsonb_build_object('alvo', new.email, 'antes', to_jsonb(old.roles), 'depois', to_jsonb(new.roles)));
  end if;
  if new.is_active is distinct from old.is_active then
    perform private.write_audit(case when new.is_active then 'USUARIO_REATIVADO' else 'USUARIO_DESATIVADO' end,
      'user_management', 'profile', new.id, p_details => jsonb_build_object('alvo', new.email));
  end if;
  if new.name is distinct from old.name or new.institution is distinct from old.institution
     or new.email is distinct from old.email or new.avatar_url is distinct from old.avatar_url then
    perform private.write_audit('USUARIO_ATUALIZADO', 'user_management', 'profile', new.id,
      p_details => jsonb_build_object('alvo', new.email));
  end if;
  return new;
end $$;

create or replace function public.my_session() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_profile public.profiles;
begin
  if auth.uid() is null then
    return jsonb_build_object('authenticated', false);
  end if;
  select * into v_profile from public.profiles p where p.id = auth.uid();
  if not found then
    return jsonb_build_object('authenticated', true, 'has_profile', false);
  end if;
  return jsonb_build_object(
    'authenticated',       true,
    'has_profile',         true,
    'user_id',             v_profile.id,
    'name',                v_profile.name,
    'email',               v_profile.email,
    'roles',               to_jsonb(v_profile.roles),
    'is_active',           v_profile.is_active,
    'institution',         v_profile.institution,
    'avatar_url',          v_profile.avatar_url,
    'last_login_at',       v_profile.last_login_at,
    'two_factor_required', (select s.require_two_factor from private.app_settings s),
    'two_factor_verified', private.two_factor_ok(),
    'must_change_password', v_profile.must_change_password);  -- senha provisória: trocar antes de usar
end $$;
