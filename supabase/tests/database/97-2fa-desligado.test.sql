-- RF-02 revisado: a pedido do professor, o 2FA por e-mail fica desligado
-- (private.app_settings.require_two_factor = false). O código do 2FA continua no banco e
-- volta a valer só trocando essa opção (ver 50-sem-2fa, que testa o 2FA ligado).
-- Sem 2FA, o login vale logo depois da senha, mas o RLS de cada papel continua igual.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);
select tests.criar_cenario();

select is((select require_two_factor from private.app_settings), false,
  'depois das migrações, o 2FA está desligado nas configurações');

select tests.sem_2fa(tests.uid('04'));  -- E1 logado, sem nenhum código confirmado
select is(public.my_session() -> 'two_factor_required', 'false'::jsonb, 'a sessão sabe que o 2FA não é exigido');
select is(public.my_session() -> 'two_factor_verified', 'true'::jsonb, 'a sessão vale sem código');
select is((select count(*)::int from public.analyses), 3, 'o avaliador vê as próprias análises sem código');
select is((select count(*)::int from public.audit_logs), 0, 'o RLS continua: o avaliador não lê o log');

select is(public.register_login('Chrome') ->> 'ok', 'true', 'o login é registrado sem código');
reset role;
select is((select row(action, user_id)::text from public.audit_logs order by id desc limit 1),
  row('LOGIN_OK', tests.uid('04'))::text, 'o LOGIN_OK fica no log em nome do usuário');

select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok($$select count(*) from public.analyses$$, '42501', 'permission denied for table analyses',
  'o visitante sem login continua sem acesso');

select * from finish();
rollback;
