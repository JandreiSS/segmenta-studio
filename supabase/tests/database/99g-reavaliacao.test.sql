-- R-30 (RN-04, RN-05, RF-42): reavaliação depois de finalizar. Só o próprio avaliador
-- pede, com motivo; só o gestor do projeto decide. Aprovar cria uma versão "reabertura"
-- e devolve a análise para edição, sem tocar na versão finalizada original; a imagem
-- volta a esperar a análise (sai da fila de validação). Imagem já validada não reabre.
-- Pedido, decisão e nova finalização entram no log.
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);
select tests.criar_cenario();

create function pg_temp.ultimo_log() returns text language sql security definer as $$
  select action from public.audit_logs order by id desc limit 1 $$;
create function pg_temp.analise(p uuid) returns text language sql security definer as $$
  select row(status, finalized_at is null, current_version)::text from public.analyses where id = p $$;
create function pg_temp.versoes(p uuid, p_tipo text) returns int language sql security definer as $$
  select count(*)::int from public.analysis_versions where analysis_id = p and kind::text = p_tipo $$;
create function pg_temp.imagem(p uuid) returns text language sql security definer as $$
  select status::text from public.images where id = p $$;

reset role;
create temp table hash_original as
  select content_sha256 from public.analysis_versions where analysis_id = tests.uid('e1') and version_number = 1;
grant select on hash_original to authenticated;

-- Pedido: só o dono, com motivo, de análise finalizada.
select tests.como(tests.uid('04'));
select is(public.request_reevaluation(tests.uid('e1'), 'Revisei a lâmina e errei duas classes', 'teste') ->> 'ok', 'true',
  'o avaliador pede a reavaliação da própria análise finalizada');
select is(pg_temp.ultimo_log(), 'REAVALIACAO_PEDIDA', 'o pedido entra no log');
select throws_ok($$select public.request_reevaluation(tests.uid('e1'), 'Outro pedido em seguida', 'teste')$$, 'PT409', null,
  'não há dois pedidos pendentes da mesma análise');
select throws_ok($$select public.request_reevaluation(tests.uid('e5'), 'Análise ainda aberta', 'teste')$$, 'PT409', null,
  'só análise finalizada pode ser reavaliada');
select throws_ok($$select public.request_reevaluation(tests.uid('e3'), 'curto', 'teste')$$, '22023', null, 'o pedido exige motivo');
select tests.como(tests.uid('05'));
select is(public.request_reevaluation(tests.uid('e1'), 'Pedido em nome de outra pessoa', 'teste') ->> 'error', 'NOT_FOUND',
  'ninguém pede pela análise de outro avaliador');
select throws_ok($$insert into public.reevaluation_requests (analysis_id, requested_by, reason)
                  values (tests.uid('e2'), tests.uid('05'), 'Inserção direta no banco')$$, '42501', null,
  'o app não grava pedidos direto na tabela');

-- Decisão: só o gestor do projeto.
select tests.como(tests.uid('03'));
select is(public.decide_reevaluation((select id from public.reevaluation_requests limit 1), true, null, 'teste') ->> 'error',
  'NOT_FOUND', 'o gestor de outro projeto não decide');
select tests.como(tests.uid('04'));
select is(public.decide_reevaluation((select id from public.reevaluation_requests limit 1), true, null, 'teste') ->> 'error',
  'NOT_FOUND', 'o avaliador não aprova o próprio pedido');

select tests.como(tests.uid('02'));
select is(public.decide_reevaluation((select id from public.reevaluation_requests limit 1), true, null, 'teste') ->> 'ok', 'true',
  'o gestor do projeto aprova');
select is(pg_temp.ultimo_log(), 'REAVALIACAO_APROVADA', 'a aprovação entra no log');
select is(pg_temp.analise(tests.uid('e1')), row('em_andamento', true, 2)::text, 'a análise volta a ser editável, na versão 2');
select is(pg_temp.versoes(tests.uid('e1'), 'reabertura'), 1, 'a aprovação cria uma versão de reabertura');
select is((select content_sha256 from public.analysis_versions where analysis_id = tests.uid('e1') and version_number = 1),
  (select content_sha256 from hash_original), 'a versão finalizada original continua intacta');
select is(pg_temp.imagem(tests.uid('c1')), 'aguardando_analises', 'a imagem volta a esperar a análise (RN-05)');

select tests.como(tests.uid('07'));
select is(public.get_comparison(tests.uid('c1'), 'teste') ->> 'error', 'FORBIDDEN', 'e sai da comparação do validador');

-- O avaliador edita e finaliza de novo.
select tests.como(tests.uid('04'));
select is(public.finalize_analysis(tests.uid('e1'), 2,
  '[{"id":"m1","type":"point","label":"nao_reagente","x":10,"y":10}]', 'Corrigido', 'teste') ->> 'ok', 'true',
  'o avaliador finaliza de novo');
select is(pg_temp.versoes(tests.uid('e1'), 'finalizacao'), 2, 'as duas finalizações ficam no histórico');
select is(pg_temp.imagem(tests.uid('c1')), 'pronta_para_validacao', 'com todas finalizadas, a imagem volta para a validação');
select is((select reevaluated from public.v_my_analyses where analysis_id = tests.uid('e1')), true,
  'a análise mostra que foi reavaliada');

-- Recusa exige justificativa e não muda a análise.
select tests.como(tests.uid('05'));
select public.request_reevaluation(tests.uid('e2'), 'Quero rever a contagem toda', 'teste');
select tests.como(tests.uid('02'));
select throws_ok($$select public.decide_reevaluation((select id from public.reevaluation_requests where analysis_id = tests.uid('e2')), false, 'não', 'teste')$$,
  '22023', null, 'recusar exige justificativa');
select is(public.decide_reevaluation((select id from public.reevaluation_requests where analysis_id = tests.uid('e2')), false,
  'A contagem está dentro do esperado', 'teste') ->> 'ok', 'true', 'o gestor recusa com justificativa');
select is(pg_temp.analise(tests.uid('e2')), row('finalizada', false, 1)::text, 'recusado, a análise continua finalizada');

-- Imagem já validada não reabre.
select tests.como(tests.uid('07'));
select public.submit_validation(tests.uid('c2'), 'escolha', 'Análise A completa e coerente', 'A');
select tests.como(tests.uid('04'));
select throws_ok($$select public.request_reevaluation(tests.uid('e3'), 'Depois da validação não dá', 'teste')$$, 'PT409', null,
  'imagem com resultado validado não reabre');

select * from finish();
rollback;
