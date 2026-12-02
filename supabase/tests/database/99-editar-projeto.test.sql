-- R-25 · O admin edita o projeto (nome, descrição, situação) e troca o gestor (RN-01).
-- Cada projeto tem um único gestor; quem já anotou no projeto não pode virar gestor dele
-- (RN-07); o gestor anterior perde o acesso de gestão; toda mudança entra no log.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);
select tests.criar_cenario();

create function pg_temp.ultimo_log() returns text language sql security definer as $$
  select action || '|' || coalesce(details ->> 'manager_id', '') || '|' || coalesce(details ->> 'gestor_anterior', '')
  from public.audit_logs order by id desc limit 1 $$;
create function pg_temp.projeto() returns text language sql security definer as $$
  select row(name, description, status, manager_id)::text from public.projects where id = tests.uid('a1') $$;

-- Quem não é admin não edita (o RLS ignora a mudança).
select tests.como(tests.uid('02'));  -- gestor do P1
update public.projects set name = 'Tentativa do gestor' where id = tests.uid('a1');
select is(pg_temp.projeto(), row('Projeto P1', '', 'ativo', tests.uid('02'))::text, 'o gestor não edita o próprio projeto');
update public.projects set manager_id = tests.uid('03') where id = tests.uid('a1');
select is(pg_temp.projeto(), row('Projeto P1', '', 'ativo', tests.uid('02'))::text, 'o gestor não se troca por outro');
select tests.como(tests.uid('04'));  -- avaliador
update public.projects set name = 'Tentativa do avaliador' where id = tests.uid('a1');
select tests.como(tests.uid('01'));
select is((select name from public.projects where id = tests.uid('a1')), 'Projeto P1', 'o avaliador não edita o projeto');

-- O admin edita nome, descrição e situação.
select lives_ok($$update public.projects set name = 'Estudo Ki67 mama', description = 'Piloto' where id = tests.uid('a1')$$,
  'o admin edita nome e descrição');
select is(split_part(pg_temp.ultimo_log(), '|', 1), 'PROJETO_ATUALIZADO', 'a edição entra no log');
select lives_ok($$update public.projects set status = 'concluido' where id = tests.uid('a1')$$, 'o admin encerra o projeto');
select lives_ok($$update public.projects set status = 'ativo' where id = tests.uid('a1')$$, 'o admin reabre o projeto');
select throws_ok($$update public.projects set code = 'OUTRO' where id = tests.uid('a1')$$, '42501', null,
  'o código do projeto não muda');

-- Troca de gestor: regras do novo gestor.
select throws_ok($$update public.projects set manager_id = tests.uid('04') where id = tests.uid('a1')$$, '23514', null,
  'quem não tem o papel Gestor não vira gestor');
reset role;
update public.profiles set roles = '{avaliador,validador,gestor}' where id = tests.uid('08');
update public.profiles set is_active = false where id = tests.uid('03');
select tests.como(tests.uid('01'));
select throws_ok($$update public.projects set manager_id = tests.uid('08') where id = tests.uid('a1')$$, '23514', null,
  'RN-07: quem já anotou no projeto não vira gestor dele');
select throws_ok($$update public.projects set manager_id = tests.uid('03') where id = tests.uid('a1')$$, '23514', null,
  'gestor desativado não é designado');
reset role;
update public.profiles set is_active = true where id = tests.uid('03');

-- Troca válida: o gestor 03 assume o P1.
select tests.como(tests.uid('01'));
select lives_ok($$update public.projects set manager_id = tests.uid('03') where id = tests.uid('a1')$$,
  'o admin troca o gestor do projeto');
select is(pg_temp.ultimo_log(), 'GESTOR_DESIGNADO|' || tests.uid('03') || '|' || tests.uid('02'),
  'a troca entra no log com o gestor novo e o anterior');

-- O gestor anterior perde o acesso; o novo ganha.
select tests.como(tests.uid('02'));
select is((select count(*)::int from public.projects where id = tests.uid('a1')), 0, 'o gestor anterior não vê mais o projeto');
select is((select count(*)::int from public.analyses a join public.images i on i.id = a.image_id
           where i.project_id = tests.uid('a1')), 0, 'o gestor anterior não vê mais as análises do projeto');
select tests.como(tests.uid('03'));
select is((select count(*)::int from public.analyses a join public.images i on i.id = a.image_id
           where i.project_id = tests.uid('a1')), 5, 'o novo gestor vê as análises do projeto');
select is((select count(*)::int from public.projects), 2, 'o novo gestor vê os dois projetos que gere');

select tests.como(tests.uid('01'));
select is(public.verify_audit_chain() ->> 'ok', 'true', 'a cadeia do log continua íntegra');

select * from finish();
rollback;
