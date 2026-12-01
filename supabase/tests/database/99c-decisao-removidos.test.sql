-- R-27 (parte 3, RN-13): as análises finalizadas de quem saiu da equipe continuam na
-- comparação, marcadas. Elas contam para o resultado até o gestor do projeto decidir o
-- contrário, sempre com justificativa e registro no log. A decisão fica guardada (não se
-- apaga) e não muda depois que a imagem foi validada.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);
select tests.criar_cenario();

create function pg_temp.ultimo_log() returns text language sql security definer as $$
  select action from public.audit_logs order by id desc limit 1 $$;
create function pg_temp.analise(p_codigo text) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.get_comparison(tests.uid('c1'), 'teste') -> 'analyses') x
  where x ->> 'blind_code' = p_codigo $$;

-- O gestor do P1 retira o avaliador E1 (dono das análises A da imagem c1 e da c2).
select tests.como(tests.uid('02'));
select public.remove_project_member(tests.uid('a1'), tests.uid('04'), 'avaliador', 'teste');
select is((select count(*)::int from public.removed_member_analyses(tests.uid('a1'))), 2,
  'o gestor vê as análises finalizadas de quem saiu da equipe');

-- Antes da decisão: a análise aparece marcada e conta.
select tests.como(tests.uid('07'));  -- validador da equipe
select is(pg_temp.analise('A') ->> 'evaluator_removed', 'true', 'a comparação marca a análise de quem saiu');
select is(pg_temp.analise('A') ->> 'counts', 'true', 'até o gestor decidir, ela conta para o resultado');
select is(pg_temp.analise('B') ->> 'evaluator_removed', 'false', 'a de quem continua na equipe não é marcada');

-- Quem pode decidir e com quais regras.
select is(public.set_analysis_inclusion(tests.uid('e1'), false, 'Avaliador saiu do estudo', 'teste') ->> 'error', 'NOT_FOUND',
  'o validador não decide');
select tests.como(tests.uid('03'));
select is(public.set_analysis_inclusion(tests.uid('e1'), false, 'Avaliador saiu do estudo', 'teste') ->> 'error', 'NOT_FOUND',
  'o gestor de outro projeto não decide');
select tests.como(tests.uid('02'));
select throws_ok($$select public.set_analysis_inclusion(tests.uid('e1'), false, 'curta', 'teste')$$, '22023', null,
  'a decisão exige justificativa');
select throws_ok($$select public.set_analysis_inclusion(tests.uid('e2'), false, 'Justificativa suficiente', 'teste')$$, '23514', null,
  'só se decide sobre análises de quem saiu da equipe');
select throws_ok($$select public.set_analysis_inclusion(tests.uid('e5'), false, 'Justificativa suficiente', 'teste')$$, 'PT409', null,
  'análise não finalizada não entra na decisão');

-- O gestor exclui a análise A da imagem c1.
select is(public.set_analysis_inclusion(tests.uid('e1'), false, 'Avaliador saiu do estudo antes do treinamento final', 'teste') ->> 'ok', 'true',
  'o gestor decide que a análise não conta');
select is(pg_temp.ultimo_log(), 'ANALISE_EXCLUIDA_DO_RESULTADO', 'a decisão entra no log');
select tests.como(tests.uid('07'));
select is(pg_temp.analise('A') ->> 'counts', 'false', 'a comparação mostra que ela não conta mais');
select throws_ok($$select public.submit_validation(tests.uid('c1'), 'escolha', 'Escolho a análise A por ser completa', 'A')$$, '22023', null,
  'o validador não adota uma análise excluída');
select is(public.submit_validation(tests.uid('c1'), 'escolha', 'Escolho a análise B por ser completa', 'B') ->> 'ok', 'true',
  'o validador fecha com as que contam');

-- Depois do fechamento, a decisão não muda.
select tests.como(tests.uid('02'));
select throws_ok($$select public.set_analysis_inclusion(tests.uid('e1'), true, 'Mudança de ideia depois do fim', 'teste')$$, 'PT409', null,
  'imagem já validada não muda de decisão');

-- Voltar atrás antes do fechamento: as duas decisões ficam guardadas.
select public.set_analysis_inclusion(tests.uid('e3'), false, 'Primeira avaliação do caso', 'teste');
select public.set_analysis_inclusion(tests.uid('e3'), true, 'Revisão: a análise é válida', 'teste');
select is((select count(*)::int from public.analysis_inclusion_decisions where analysis_id = tests.uid('e3')), 2,
  'o histórico de decisões fica guardado');
select throws_ok($$delete from public.analysis_inclusion_decisions$$, '42501', null, 'ninguém apaga as decisões');

select tests.como(tests.uid('01'));
select is(public.verify_audit_chain() ->> 'ok', 'true', 'a cadeia do log continua íntegra');

select * from finish();
rollback;
