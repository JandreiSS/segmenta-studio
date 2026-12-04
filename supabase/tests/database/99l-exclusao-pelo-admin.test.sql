-- Exclusão pelo admin (04/12/2026): a imagem sai por inteiro, com análises, versões e
-- rascunhos; o usuário é anonimizado e as análises dele ficam no estudo. Só o backend
-- (Edge Function admin-delete) chama, sempre em nome de um admin ativo.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);
select tests.criar_cenario();

-- Cenário: a imagem c1 tem duas análises finalizadas (e1 e e2, uma versão cada); E1 (04)
-- deixa um rascunho na análise pendente e5 (imagem c3).
select tests.como(tests.uid('04'));
select public.save_analysis_draft(tests.uid('e5'), 0, '[]', 'rascunho', 'teste');

-- O app não chama as funções de exclusão.
select tests.como(tests.uid('01'));
select throws_ok($$select public.admin_purge_image(tests.uid('01'), tests.uid('c1'))$$, '42501', null,
  'o app (nem o admin logado) não chama a exclusão de imagem direto');
select throws_ok($$select public.admin_anonymize_user(tests.uid('01'), tests.uid('08'))$$, '42501', null,
  'o app não chama a anonimização direto');

-- Backend (service_role): sem claims de usuário.
reset role;
select set_config('request.jwt.claims', '', true);

select throws_ok($$delete from public.images where id = tests.uid('c2')$$, '42501', null,
  'fora da exclusão pelo admin, imagens continuam sem poder ser apagadas');
select is(public.admin_purge_image(tests.uid('02'), tests.uid('c1')) ->> 'error', 'FORBIDDEN',
  'só um admin ativo exclui imagens');

select is(public.admin_purge_image(tests.uid('01'), tests.uid('c1'), 'teste') - 'keys',
  '{"ok": true, "code": "LT01-0001", "analyses": 2, "versions": 2}'::jsonb,
  'o admin exclui a imagem e a função conta o que saiu');
select is((select count(*)::int from public.images where id = tests.uid('c1')), 0, 'a imagem saiu');
select is((select count(*)::int from public.analyses where image_id = tests.uid('c1')), 0, 'as análises dela saíram');
select is((select count(*)::int from public.analysis_versions where analysis_id = tests.uid('e1')), 0, 'as versões saíram');
select is(public.admin_purge_image(tests.uid('01'), tests.uid('c3')) ->> 'ok', 'true', 'o admin exclui uma imagem com rascunho');
select is((select count(*)::int from private.analysis_drafts where analysis_id = tests.uid('e5')), 0,
  'o rascunho das análises dela sai junto');
select is((select count(*)::int from public.image_versions where image_id = tests.uid('c1')), 0, 'o registro do arquivo saiu');
select is((select details ->> 'codigo' from public.audit_logs where action = 'IMAGEM_EXCLUIDA' order by id limit 1), 'LT01-0001',
  'a exclusão entra no log com o código da imagem');
select is((select count(*)::int from public.images where id = tests.uid('c2')), 1, 'as outras imagens ficam');

-- Usuário: anonimizado, as análises ficam.
select is(public.admin_anonymize_user(tests.uid('01'), tests.uid('01')) ->> 'error', 'SELF', 'o admin não anonimiza a si mesmo');
select is(public.admin_anonymize_user(tests.uid('01'), tests.uid('08'), 'teste') ->> 'ok', 'true', 'o admin anonimiza o usuário');
select is((select row(name, is_active, institution, email like 'removido-%@removido.invalid')::text
           from public.profiles where id = tests.uid('08')),
  row('Usuário removido', false, null::text, true)::text, 'nome, e-mail e instituição somem e a conta fica inativa');
select is((select count(*)::int from public.analyses where evaluator_id = tests.uid('08')), 1,
  'as análises do usuário anonimizado ficam no estudo');
select is((public.verify_audit_chain() ->> 'ok')::boolean, true, 'a cadeia do log de auditoria continua íntegra');

select * from finish();
rollback;
