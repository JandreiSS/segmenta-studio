-- Cadastro aberto e projetos com as imagens no Google Drive de quem cria.
begin;
create extension if not exists pgtap with schema extensions;
select plan(23);
select tests.criar_cenario();

-- Duas contas de cadastro aberto (como a Edge Function auth-signup cria).
insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values
  (tests.uid('f1'), 'dona@teste.local',
   '{"roles": ["gestor", "avaliador", "validador"], "self_signup": true}', '{"name": "Dona do Drive"}'),
  (tests.uid('f2'), 'colega@teste.local',
   '{"roles": ["gestor", "avaliador", "validador"], "self_signup": true}', '{"name": "Colega"}');
insert into private.two_factor_challenges (user_id, session_id, code_hash, expires_at, verified_at)
select u, tests.sessao(u), 'teste', now() + interval '1 hour', now() from unnest(array[tests.uid('f1'), tests.uid('f2')]) u;

select is((select self_signup from public.profiles where id = tests.uid('f1')), true,
  'o perfil guarda que a conta veio do cadastro aberto');

-- Criar projeto e lote do Drive.
select tests.como(tests.uid('f1'));
select is(public.my_session() ->> 'self_signup', 'true', 'a sessão informa o tipo de conta');
create temp table t_proj as select public.create_drive_project('Projeto da Dona', 'teste', tests.uid('d0')) as r;
grant select on t_proj to authenticated;
select is((select r ->> 'ok' from t_proj), 'true', 'a conta de cadastro aberto cria projeto do Drive');
select is((select storage from public.projects where id = (select (r ->> 'project_id')::uuid from t_proj)), 'drive',
  'o projeto fica marcado como Drive');
select is(public.create_drive_project('Projeto da Dona', 'teste', tests.uid('d0')) ->> 'repeated', 'true',
  'reenviar o formulário não duplica o projeto');
select is((select count(*)::int from public.labels where project_id = (select (r ->> 'project_id')::uuid from t_proj)), 2,
  'o projeto nasce com as classes padrão');

create temp table t_lote as
  select public.create_drive_batch((select (r ->> 'project_id')::uuid from t_proj), 'Pasta 1',
                                   '1AbCdEfGhIjKlMnOpQrStUvWxYz', 2, tests.uid('d1')) as r;
grant select on t_lote to authenticated;
select is((select r ->> 'code' from t_lote), 'LT01', 'o lote do Drive recebe o código LT01');
select throws_ok($$select public.create_drive_batch((select (r ->> 'project_id')::uuid from t_proj), 'x', 'link ruim', 3)$$,
  '22023', null, 'o link da pasta é conferido');

-- Outra conta não mexe no projeto alheio.
select tests.como(tests.uid('f2'));
select is(public.create_drive_batch((select (r ->> 'project_id')::uuid from t_proj), 'Intrusa',
                                    '1AbCdEfGhIjKlMnOpQrStUvWxYz', 3) ->> 'error', 'NOT_FOUND',
  'outra conta não cria lote no projeto alheio');
select is((select count(*)::int from public.projects where id = (select (r ->> 'project_id')::uuid from t_proj)), 0,
  'nem vê o projeto');

-- Privacidade: a conta de cadastro aberto não vê a lista de usuários.
select is((select count(*)::int from public.team_candidates()), 0, 'a conta de cadastro aberto não vê candidatos');
select is((select count(*)::int from public.profiles where id <> tests.uid('f2')), 0, 'nem os perfis dos outros');
select tests.como(tests.uid('02'));  -- gestor institucional
select is((select count(*)::int from public.team_candidates() where id in (tests.uid('f1'), tests.uid('f2'))), 0,
  'as contas de cadastro aberto não aparecem para o gestor institucional');

-- Convite pelo e-mail.
select tests.como(tests.uid('f1'));
select is(public.add_project_member_by_email((select (r ->> 'project_id')::uuid from t_proj), 'COLEGA@teste.local ', 'avaliador') ->> 'ok',
  'true', 'a dona convida a colega pelo e-mail');
select is(public.add_project_member_by_email((select (r ->> 'project_id')::uuid from t_proj), 'ninguem@teste.local', 'avaliador') ->> 'error',
  'NO_ACCOUNT', 'e-mail sem conta é avisado');
select throws_ok($$select public.add_project_member_by_email((select (r ->> 'project_id')::uuid from t_proj), 'dona@teste.local', 'avaliador')$$,
  '23514', null, 'RN-07: a dona não entra na equipe do próprio projeto');
select tests.como(tests.uid('f2'));
select is(public.add_project_member_by_email((select (r ->> 'project_id')::uuid from t_proj), 'teste04@teste.local', 'avaliador') ->> 'error',
  'NOT_FOUND', 'quem não é gestor do projeto não convida');

-- Registro de imagem: só o backend.
select tests.como(tests.uid('f1'));
select throws_ok($$select public.register_drive_image(tests.uid('f1'), (select (r ->> 'batch_id')::uuid from t_lote),
                   'arquivo1234567890', repeat('a', 64), 'image/png', 100, 10, 10)$$, '42501', null,
  'o app não registra imagens do Drive direto');
reset role;
select set_config('request.jwt.claims', '', true);
select is(public.register_drive_image(tests.uid('f1'), (select (r ->> 'batch_id')::uuid from t_lote),
          'arquivo1234567890', repeat('a', 64), 'image/png', 100, 10, 10) ->> 'code', 'LT01-0001',
  'o backend registra a imagem do Drive');
select is(public.register_drive_image(tests.uid('f1'), (select (r ->> 'batch_id')::uuid from t_lote),
          'arquivo1234567890', repeat('a', 64), 'image/png', 100, 10, 10) ->> 'status', 'already',
  'sincronizar de novo não duplica');

-- O Auth grava o app_metadata depois do insert: o perfil recebe os papéis na atualização.
insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
values (tests.uid('f3'), 'tardia@teste.local', '{"provider": "email"}', '{"name": "Conta Tardia"}');
update auth.users set raw_app_meta_data = raw_app_meta_data
  || '{"roles": ["gestor", "avaliador", "validador", "admin"], "self_signup": true}' where id = tests.uid('f3');
select is((select roles::text from public.profiles where id = tests.uid('f3')), '{gestor,avaliador,validador}',
  'cadastro aberto: papéis chegam na atualização do app_metadata (nunca admin)');
select is((select self_signup from public.profiles where id = tests.uid('f3')), true,
  'cadastro aberto: self_signup chega na atualização do app_metadata');
update auth.users set raw_app_meta_data = raw_app_meta_data || '{"roles": ["validador"]}' where id = tests.uid('f3');
select is((select roles::text from public.profiles where id = tests.uid('f3')), '{gestor,avaliador,validador}',
  'perfil que já tem papel não é sobrescrito pelo app_metadata');

select * from finish();
rollback;
