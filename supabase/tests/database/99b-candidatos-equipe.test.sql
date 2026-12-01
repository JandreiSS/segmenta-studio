-- R-27: para montar a equipe, o gestor vê quem pode entrar (avaliadores e validadores
-- ativos), só com nome, e-mail e papéis. Quem não é gestor não vê a lista.
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);
select tests.criar_cenario();

reset role;
update public.profiles set is_active = false where id = tests.uid('05');

select tests.como(tests.uid('02'));  -- gestor
select ok(exists (select 1 from public.team_candidates() c where c.id = tests.uid('07')),
  'o gestor vê o validador como candidato, mesmo fora da equipe dele');
select ok(not exists (select 1 from public.team_candidates() c where c.id = tests.uid('05')),
  'quem está desativado não aparece');
select ok(not exists (select 1 from public.team_candidates() c where c.id in (tests.uid('01'), tests.uid('02'), tests.uid('03'))),
  'admin e gestores sem papel de avaliador ou validador não aparecem');
select is((select array_agg(c.roles::text order by c.roles::text) from public.team_candidates() c where c.id = tests.uid('08')),
  array['{avaliador,validador}'], 'os papéis vêm junto, para o gestor escolher como a pessoa entra');

select tests.como(tests.uid('04'));  -- avaliador
select throws_ok($$select * from public.team_candidates()$$, '42501', null, 'quem não é gestor não vê a lista');

select * from finish();
rollback;
