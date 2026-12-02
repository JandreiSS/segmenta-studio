-- R-28: o salvamento automático guarda só um RASCUNHO (uma linha por análise, sempre
-- sobrescrita). Ele não cria versão, não entra no log e não muda o "último salvamento".
-- Versão e log só existem quando o avaliador salva de propósito ou finaliza, e isso
-- apaga o rascunho. Só o dono da análise vê e grava o próprio rascunho (cegamento).
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);
select tests.criar_cenario();

create function pg_temp.marcas(n int) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', 'm' || i, 'type', 'point', 'label', 'reagente', 'x', i, 'y', i)), '[]')
  from generate_series(1, n) i
$$;
create function pg_temp.logs() returns int language sql security definer as $$ select count(*)::int from public.audit_logs $$;
create function pg_temp.rascunhos() returns int language sql security definer as $$ select count(*)::int from private.analysis_drafts $$;
create function pg_temp.versoes(p uuid) returns int language sql security definer as $$
  select count(*)::int from public.analysis_versions where analysis_id = p $$;

select tests.como(tests.uid('04'));  -- E1, dono da análise e5 (pendente, versão 0)
select set_config('teste.logs_antes', pg_temp.logs()::text, true);

-- Gravar o rascunho
select is(public.save_analysis_draft(tests.uid('e5'), 0, pg_temp.marcas(2), 'primeira ideia', 'Chrome') ->> 'ok', 'true',
  'o avaliador grava o rascunho da própria análise');
select is(pg_temp.versoes(tests.uid('e5')), 0, 'o rascunho não cria versão');
select is(pg_temp.logs(), current_setting('teste.logs_antes')::int, 'o rascunho não entra no log');
select is((select row(a.current_version, a.status::text, a.last_saved_at)::text from public.analyses a where a.id = tests.uid('e5')),
  row(0, 'pendente', null::timestamptz)::text, 'o rascunho não muda versão, situação nem último salvamento');

select is(public.save_analysis_draft(tests.uid('e5'), 0, pg_temp.marcas(3), 'ideia melhor', 'Chrome') ->> 'ok', 'true',
  'gravar de novo sobrescreve');
select is(pg_temp.rascunhos(), 1, 'continua uma linha só por análise');
select is((select row(jsonb_array_length(d -> 'marks'), d ->> 'observation', (d ->> 'base_version')::int)::text
           from public.get_analysis_draft(tests.uid('e5')) d),
  row(3, 'ideia melhor', 0)::text, 'o dono lê o rascunho mais recente');

-- Recusas
select throws_ok($$select public.save_analysis_draft(tests.uid('e5'), 0, '{"x": 1}', '', 'Chrome')$$, '22023', null,
  'marcações precisam ser uma lista');
select throws_ok($$select public.save_analysis_draft(tests.uid('e5'), 0, '[]', repeat('x', 2001), 'Chrome')$$, '22023', null,
  'observação acima de 2.000 caracteres é recusada');
select throws_ok($$select public.save_analysis_draft(tests.uid('e1'), 1, '[]', '', 'Chrome')$$, 'PT409', null,
  'análise finalizada não aceita rascunho');

-- Cegamento: ninguém além do dono vê ou grava o rascunho
select tests.como(tests.uid('05'));  -- E2, outro avaliador
select is(public.save_analysis_draft(tests.uid('e5'), 0, '[]', '', 'Chrome') ->> 'error', 'NOT_FOUND',
  'outro avaliador não grava no rascunho alheio');
select is(public.get_analysis_draft(tests.uid('e5')) ->> 'error', 'NOT_FOUND', 'outro avaliador não lê o rascunho alheio');
select tests.como(tests.uid('02'));  -- gestor do projeto
select is(public.get_analysis_draft(tests.uid('e5')) ->> 'error', 'NOT_FOUND', 'o gestor não lê o rascunho');
select tests.como(tests.uid('07'));  -- validador
select is(public.get_analysis_draft(tests.uid('e5')) ->> 'error', 'NOT_FOUND', 'o validador não lê o rascunho');
select throws_ok($$select count(*) from private.analysis_drafts$$, '42501', null,
  'a tabela de rascunhos não é lida direto pelo app');

-- Salvar de propósito: vira versão, entra no log e apaga o rascunho
select tests.como(tests.uid('04'));
select throws_ok($$select public.save_analysis_version(tests.uid('e5'), 0, '[]', '', 'Chrome', 'autosave')$$, '22023', null,
  'salvamento automático não cria mais versão');
select is(public.save_analysis_version(tests.uid('e5'), 0, pg_temp.marcas(3), 'ideia melhor', 'Chrome') ->> 'ok', 'true',
  'salvar de propósito cria a versão');
select is(pg_temp.rascunhos(), 0, 'salvar de propósito apaga o rascunho');
select is(pg_temp.logs(), current_setting('teste.logs_antes')::int + 1, 'só o salvar de propósito entra no log');

-- Finalizar também apaga o rascunho
select public.save_analysis_draft(tests.uid('e5'), 1, pg_temp.marcas(4), '', 'Chrome');
select public.finalize_analysis(tests.uid('e5'), 1, pg_temp.marcas(4), '', 'Chrome');
select is(pg_temp.rascunhos(), 0, 'finalizar apaga o rascunho');

select * from finish();
rollback;
