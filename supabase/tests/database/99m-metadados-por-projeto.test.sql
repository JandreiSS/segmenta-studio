-- Metadados por projeto (08/12/2026): quem cria o projeto escolhe manter ou remover os
-- metadados das imagens; a escolha não muda depois, e os projetos do Drive sempre mantêm.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);
select tests.criar_cenario();

-- Backend (service_role): sem claims de usuário.
reset role;
select set_config('request.jwt.claims', '', true);

select is((select keep_metadata from public.projects where id = tests.uid('a1')), false,
  'por padrão o projeto remove os metadados');
select throws_ok($$update public.projects set keep_metadata = true where id = tests.uid('a1')$$, '42501', null,
  'a escolha não muda depois que o projeto é criado');
select lives_ok($$update public.projects set name = 'Projeto P1 renomeado' where id = tests.uid('a1')$$,
  'as outras edições do projeto continuam');

insert into public.projects (id, code, name, manager_id, keep_metadata) values
  (tests.uid('a3'), 'TESTE-P3', 'Projeto que mantém', tests.uid('02'), true);
insert into public.projects (id, code, name, manager_id, storage) values
  (tests.uid('a4'), 'TESTE-P4', 'Projeto do Drive', tests.uid('02'), 'drive');
select is((select keep_metadata from public.projects where id = tests.uid('a4')), true,
  'projeto do Drive mantém os metadados (o arquivo fica no Drive como está)');

insert into public.batches (id, project_id, code, name, evaluators_per_image) values
  (tests.uid('b3'), tests.uid('a3'), 'LT01', 'Lote B3', 1);

select is(public.register_verified_image(tests.uid('02'), tests.uid('b1'), repeat('e', 64),
            'projects/' || tests.uid('a1') || '/batches/' || tests.uid('b1') || '/' || repeat('e', 64) || '.png',
            'image/png', 100, 10, 10) ->> 'ok', 'true', 'imagem registrada no projeto que remove');
select is(public.register_verified_image(tests.uid('02'), tests.uid('b3'), repeat('f', 64),
            'projects/' || tests.uid('a3') || '/batches/' || tests.uid('b3') || '/' || repeat('f', 64) || '.png',
            'image/png', 100, 10, 10) ->> 'ok', 'true', 'imagem registrada no projeto que mantém');
select is((select array_agg(metadata_sanitized order by sha256) from public.image_versions
           where sha256 in (repeat('e', 64), repeat('f', 64))),
  array[true, false], 'metadata_sanitized segue a escolha do projeto');

select * from finish();
rollback;
