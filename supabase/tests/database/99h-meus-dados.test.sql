-- R-21 (parte 1, art. 18 da LGPD): cada usuário exporta TUDO o que o sistema guarda
-- sobre ele, e NADA de outras pessoas: nem análises de outros avaliadores (cegamento),
-- nem IP ou dispositivo de quem agiu sobre ele. Cada exportação entra no log.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);
select tests.criar_cenario();

-- O gestor retira o avaliador E1 da equipe: um evento de outra pessoa sobre ele.
select tests.como(tests.uid('02'));
select public.remove_project_member(tests.uid('a1'), tests.uid('04'), 'avaliador', 'Firefox do gestor');

select tests.como(tests.uid('04'));
create temp table d as select public.export_my_data('teste') as j;
grant select on d to authenticated;

select is((select j -> 'perfil' ->> 'email' from d), 'teste04@teste.local', 'o perfil é o do próprio usuário');
select is((select jsonb_array_length(j -> 'analises') from d), 3, 'traz as três análises dele');
select ok(not exists (select 1 from d, jsonb_array_elements(j -> 'analises') a where (a ->> 'id')::uuid <> all
  (array[tests.uid('e1'), tests.uid('e3'), tests.uid('e5')])), 'e nenhuma análise de outro avaliador');
select is((select jsonb_array_length(a -> 'versoes') from d, jsonb_array_elements(j -> 'analises') a
           where (a ->> 'id')::uuid = tests.uid('e1')), 1, 'cada análise vem com todas as versões');
select ok((select bool_or(e ->> 'papel' = 'avaliador' and (e ->> 'projeto_id')::uuid = tests.uid('a1') and e ->> 'saiu_em' is not null)
           from d, jsonb_array_elements(j -> 'equipes') e), 'as equipes trazem a entrada e a saída');
select ok((select count(*) > 0 from d, jsonb_array_elements(j -> 'atividades' -> 'feitas_por_mim') a
           where a ->> 'acao' = 'ANALISE_FINALIZADA'), 'as atividades que ele fez estão lá');
select ok((select bool_and(a ? 'ip' and a ? 'dispositivo') from d, jsonb_array_elements(j -> 'atividades' -> 'feitas_por_mim') a),
  'com o IP e o dispositivo dele');
select is((select a ->> 'feito_por' from d, jsonb_array_elements(j -> 'atividades' -> 'sobre_mim') a
           where a ->> 'acao' = 'EQUIPE_RETIRADA'), 'Gestor P1', 'o que outros fizeram sobre ele aparece, com quem fez');
select ok((select bool_and(not (a ? 'ip') and not (a ? 'dispositivo') and position('Firefox' in a::text) = 0)
           from d, jsonb_array_elements(j -> 'atividades' -> 'sobre_mim') a), 'sem o IP e o dispositivo da outra pessoa');

reset role;
select is((select row(action, user_id)::text from public.audit_logs order by id desc limit 1),
  row('EXPORTACAO_DADOS_PESSOAIS', tests.uid('04'))::text, 'a exportação entra no log');

-- Validador: as validações dele.
select tests.como(tests.uid('07'));
select public.submit_validation(tests.uid('c1'), 'escolha', 'Análise A completa e coerente', 'A');
select is((select jsonb_array_length(public.export_my_data('teste') -> 'validacoes')), 1, 'o validador recebe as validações dele');
select is((select jsonb_array_length(public.export_my_data('teste') -> 'analises')), 0, 'e nenhuma análise de avaliador');

-- Outro usuário não vê os dados do E1.
select tests.como(tests.uid('05'));
select ok(position(tests.uid('04')::text in public.export_my_data('teste')::text) = 0, 'a exportação de outra pessoa não cita o E1');

select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok($$select public.export_my_data()$$, '42501', null, 'sem login não há exportação');

select * from finish();
rollback;
