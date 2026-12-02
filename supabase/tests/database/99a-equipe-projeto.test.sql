-- R-27 · Equipe do projeto (RN-12, RN-13): só quem está na equipe recebe imagens ou
-- valida imagens do projeto. Só o gestor do projeto inclui e retira pessoas. Retirar não
-- apaga nada: as análises continuam para o gestor e o validador; a análise não finalizada
-- de quem saiu deixa de ocupar a vaga, e o gestor pode atribuir um substituto.
begin;
create extension if not exists pgtap with schema extensions;
select plan(27);
select tests.criar_cenario();

create function pg_temp.ultimo_log() returns text language sql security definer as $$
  select action from public.audit_logs order by id desc limit 1 $$;
create function pg_temp.analises_da_imagem(p uuid) returns int language sql security definer as $$
  select count(*)::int from public.analyses where image_id = p $$;

-- Incluir na equipe: só o gestor do projeto.
select tests.como(tests.uid('03'));  -- gestor do P2
select is(public.add_project_member(tests.uid('a2'), tests.uid('04'), 'avaliador', 'teste') ->> 'ok', 'true',
  'o gestor inclui um avaliador na equipe do projeto');
select is(pg_temp.ultimo_log(), 'EQUIPE_INCLUSAO', 'a inclusão entra no log');
select is(public.add_project_member(tests.uid('a2'), tests.uid('04'), 'avaliador', 'teste') ->> 'already', 'true',
  'incluir de novo não duplica');
select throws_ok($$select public.add_project_member(tests.uid('a2'), tests.uid('07'), 'avaliador', 'teste')$$, '23514', null,
  'só entra como avaliador quem tem o papel Avaliador');

select tests.como(tests.uid('02'));  -- gestor do P1
select is(public.add_project_member(tests.uid('a2'), tests.uid('05'), 'avaliador', 'teste') ->> 'error', 'NOT_FOUND',
  'o gestor de outro projeto não mexe na equipe alheia');
select tests.como(tests.uid('04'));
select is(public.add_project_member(tests.uid('a1'), tests.uid('05'), 'avaliador', 'teste') ->> 'error', 'NOT_FOUND',
  'o avaliador não mexe na equipe');
select throws_ok($$insert into public.project_members (project_id, profile_id, role, added_by)
                  values (tests.uid('a1'), tests.uid('05'), 'validador', tests.uid('04'))$$, '42501', null,
  'o app não grava a equipe direto na tabela');

select tests.como(tests.uid('01'));  -- o admin dá ao gestor 03 também o papel Avaliador
reset role;
update public.profiles set roles = '{gestor,avaliador}' where id = tests.uid('03');
select tests.como(tests.uid('03'));
select throws_ok($$select public.add_project_member(tests.uid('a2'), tests.uid('03'), 'avaliador', 'teste')$$, '23514', null,
  'RN-07: o gestor não entra como avaliador no próprio projeto');

-- Atribuição só para a equipe (RN-12).
select throws_ok($$select public.assign_evaluators(array[tests.uid('c4')], array[tests.uid('05')], 'teste')$$, '23514', null,
  'quem não está na equipe não recebe imagens do projeto');
select throws_ok($$select public.assign_evaluators(array[tests.uid('c4')], array[tests.uid('04')], 'teste')$$, '23514', null,
  'com a vaga ocupada (N = 1), não entra mais ninguém');

-- Retirar da equipe (RN-13).
select is(public.remove_project_member(tests.uid('a2'), tests.uid('06'), 'avaliador', 'teste') ->> 'suspended', '1',
  'retirar o avaliador informa quantas análises não finalizadas deixaram de ocupar vaga');
select is(pg_temp.ultimo_log(), 'EQUIPE_RETIRADA', 'a retirada entra no log');
select is((select count(*)::int from public.project_members
           where project_id = tests.uid('a2') and profile_id = tests.uid('06') and removed_at is not null), 1,
  'a retirada fica registrada na equipe, sem apagar a linha');
select throws_ok($$delete from public.project_members where project_id = tests.uid('a2')$$, '42501', null,
  'ninguém apaga o histórico da equipe');

select tests.como(tests.uid('06'));
select is(public.open_analysis(tests.uid('e6'), 'teste') ->> 'error', 'NOT_FOUND', 'quem saiu não abre mais a imagem do projeto');
select is(public.save_analysis_version(tests.uid('e6'), 0, '[]', '', 'teste') ->> 'error', 'NOT_FOUND', 'nem salva versão');
select is(public.save_analysis_draft(tests.uid('e6'), 0, '[]', '', 'teste') ->> 'error', 'NOT_FOUND', 'nem grava rascunho');
select is((select count(*)::int from public.projects where id = tests.uid('a2')), 0, 'nem vê o projeto');

select tests.como(tests.uid('03'));
select is(public.assign_evaluators(array[tests.uid('c4')], array[tests.uid('04')], 'teste') ->> 'created', '1',
  'a vaga liberada recebe um substituto da equipe');
select is(pg_temp.analises_da_imagem(tests.uid('c4')), 2, 'a análise de quem saiu continua guardada');
select is((select count(*)::int from public.analyses where id = tests.uid('e6')), 1, 'o gestor continua vendo a análise de quem saiu');

-- Validador: só valida na equipe; quem saiu do projeto continua na comparação.
select tests.como(tests.uid('02'));
select is(public.remove_project_member(tests.uid('a1'), tests.uid('04'), 'avaliador', 'teste') ->> 'ok', 'true',
  'o gestor retira um avaliador que já finalizou análises');
select tests.como(tests.uid('07'));
select is(jsonb_array_length(public.get_comparison(tests.uid('c1'), 'teste') -> 'analyses'), 2,
  'as análises finalizadas de quem saiu continuam na comparação');
select tests.como(tests.uid('02'));
select public.remove_project_member(tests.uid('a1'), tests.uid('07'), 'validador', 'teste');
select tests.como(tests.uid('07'));
select is(public.get_comparison(tests.uid('c1'), 'teste') ->> 'error', 'FORBIDDEN', 'validador fora da equipe não valida o projeto');
select is((select count(*)::int from public.validation_queue() q where q.project_id = tests.uid('a1')), 0,
  'e as imagens do projeto saem da fila dele');

-- Voltar para a equipe devolve o acesso.
select tests.como(tests.uid('02'));
select public.add_project_member(tests.uid('a1'), tests.uid('07'), 'validador', 'teste');
select tests.como(tests.uid('07'));
select is(public.get_comparison(tests.uid('c1'), 'teste') ->> 'ok', 'true', 'quem volta para a equipe volta a validar');

select tests.como(tests.uid('01'));
select is(public.verify_audit_chain() ->> 'ok', 'true', 'a cadeia do log continua íntegra');

select * from finish();
rollback;
