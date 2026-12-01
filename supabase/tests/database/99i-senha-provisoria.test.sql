-- Senha provisória: o admin cadastra com uma senha gerada pelo sistema e a pessoa troca no
-- primeiro login. Enquanto a marca must_change_password estiver ligada, nenhum dado é
-- liberado (a trava é no banco, como era a do 2FA). Só o backend (Edge Functions) liga e
-- desliga a marca, e as duas mudanças entram no log.
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);
select tests.criar_cenario();

create function pg_temp.ultimo_log() returns text language sql security definer as $$
  select action || '|' || coalesce(entity_id::text, '') from public.audit_logs order by id desc limit 1 $$;

select has_column('public', 'profiles', 'must_change_password', 'o perfil tem a marca de senha provisória');
select col_default_is('public', 'profiles', 'must_change_password', 'false', 'e ela nasce desligada');

-- O backend (Edge Function com service_role) liga a marca do avaliador E1.
reset role;
select set_config('request.jwt.claims', '', true);
update public.profiles set must_change_password = true where id = tests.uid('04');
select is(pg_temp.ultimo_log(), 'SENHA_PROVISORIA_GERADA|' || tests.uid('04'), 'gerar a senha provisória entra no log');

select tests.como(tests.uid('04'));
select is(public.my_session() ->> 'must_change_password', 'true', 'a sessão avisa que a senha precisa ser trocada');
select is((select count(*)::int from public.analyses), 0, 'antes de trocar, nenhum dado é liberado');
select is((select count(*)::int from public.profiles where id = tests.uid('04')), 1, 'mas o próprio perfil é lido (a tela de troca precisa dele)');
select throws_ok($$update public.profiles set must_change_password = false where id = tests.uid('04')$$, '42501', null,
  'a pessoa não tira a marca sozinha');

select tests.como(tests.uid('01'));
select throws_ok($$update public.profiles set must_change_password = false where id = tests.uid('04')$$, '42501', null,
  'nem o admin mexe na marca direto (só pelas funções do servidor)');

-- O backend tira a marca depois que a senha foi trocada.
reset role;
select set_config('request.jwt.claims', '', true);
update public.profiles set must_change_password = false where id = tests.uid('04');
select is(pg_temp.ultimo_log(), 'SENHA_PROVISORIA_TROCADA|' || tests.uid('04'), 'a troca entra no log');
select tests.como(tests.uid('04'));
select is((select count(*)::int from public.analyses), 3, 'depois da troca, o acesso volta');
select is(public.my_session() ->> 'must_change_password', 'false', 'e a sessão não pede mais a troca');

select * from finish();
rollback;
