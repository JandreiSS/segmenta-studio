-- R-09 + R-24: o sistema é genérico. Não existe mais índice (Ki-67), ICC nem divergência;
-- cada versão e cada resultado guardam a contagem de CADA classe do projeto (class_counts),
-- calculada pelo servidor a partir das marcações.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);
select tests.criar_cenario();

-- Estrutura: nada de índice.
select hasnt_column('public', 'labels', 'index_role', 'a classe não tem mais papel em índice');
select hasnt_column('public', 'analysis_versions', 'ki67_index', 'a versão não guarda índice');
select hasnt_column('public', 'analysis_versions', 'reagents_count', 'nem contagem fixa de reagentes');
select has_column('public', 'analysis_versions', 'class_counts', 'a versão guarda a contagem por classe');
select hasnt_column('public', 'consensus_results', 'consensus_ki67', 'o resultado não guarda índice');
select hasnt_column('public', 'consensus_results', 'icc_score', 'nem ICC');
select has_column('public', 'consensus_results', 'class_counts', 'o resultado guarda a contagem por classe');
select hasnt_function('private', 'ki67_index', 'a função do índice não existe mais');

-- Uma terceira classe no projeto P1, criada pelo gestor.
select tests.como(tests.uid('02'));
insert into public.labels (project_id, key, name, color, symbol, sort_order)
values (tests.uid('a1'), 'mitose', 'Mitose', '#22aa55', 'triangulo', 3);

-- Salvar conta cada classe, inclusive a nova.
select tests.como(tests.uid('04'));
select is(public.save_analysis_version(tests.uid('e5'), 0,
  '[{"id":"m1","type":"point","label":"reagente","x":1,"y":1},
    {"id":"m2","type":"point","label":"reagente","x":2,"y":2},
    {"id":"m3","type":"point","label":"nao_reagente","x":3,"y":3},
    {"id":"m4","type":"point","label":"mitose","x":4,"y":4}]', '', 'teste') -> 'class_counts',
  '{"reagente": 2, "nao_reagente": 1, "mitose": 1}'::jsonb, 'salvar devolve a contagem de cada classe');
select is((public.open_analysis(tests.uid('e5'), 'teste') -> 'latest_version' -> 'class_counts'),
  '{"reagente": 2, "nao_reagente": 1, "mitose": 1}'::jsonb, 'abrir a análise traz a contagem por classe');
select ok(not (public.open_analysis(tests.uid('e5'), 'teste') -> 'latest_version') ? 'ki67_index',
  'e nenhum índice');
select ok(not exists (select 1 from jsonb_array_elements(public.open_analysis(tests.uid('e5'), 'teste') -> 'labels') l
                      where l ? 'index_role'), 'as classes não trazem papel em índice');
select throws_ok($$select public.save_analysis_version(tests.uid('e5'), 1,
  '[{"id":"x","type":"point","label":"de_outro_projeto","x":1,"y":1}]', '', 'teste')$$, '22023', null,
  'marcação com classe que não é do projeto é recusada');

-- Comparação e fila do validador sem índice.
select tests.como(tests.uid('07'));
select ok(not (public.get_comparison(tests.uid('c1'), 'teste') ? 'metrics'), 'a comparação não traz métricas de índice');
select is((public.get_comparison(tests.uid('c1'), 'teste') -> 'analyses' -> 0 -> 'class_counts'),
  '{"reagente": 1}'::jsonb, 'cada análise da comparação traz a contagem por classe');
select ok(not exists (select 1 from public.validation_queue() q where to_jsonb(q) ? 'ki67_indices'),
  'a fila do validador não traz índices');

-- Fechamento só com contagens.
select throws_ok($$select public.submit_validation(tests.uid('c1'), 'consenso', 'Consenso sem marcações informadas')$$,
  '22023', null, 'consenso exige as marcações de consenso');
select is(public.submit_validation(tests.uid('c1'), 'consenso', 'Consenso revisado ponto a ponto',
  p_consensus_marks => '[{"id":"c1","type":"point","label":"mitose","x":5,"y":5}]') -> 'class_counts',
  '{"mitose": 1}'::jsonb, 'o consenso grava a contagem de cada classe');
reset role;
select ok((select content_sha256 <> '' from public.consensus_results where image_id = tests.uid('c1')),
  'o resultado continua selado com o hash do conteúdo');

-- Projeto novo nasce com as duas classes padrão, sem papel em índice.
insert into public.projects (code, name, manager_id) values ('GENERICO-1', 'Projeto genérico', tests.uid('02'));
select is((select count(*)::int from public.labels l join public.projects p on p.id = l.project_id where p.code = 'GENERICO-1'), 2,
  'projeto novo nasce com as duas classes padrão');

select * from finish();
rollback;
