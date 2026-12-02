-- R-24: no máximo 20 classes ATIVAS por projeto (desativadas não contam).
begin;
create extension if not exists pgtap with schema extensions;
select plan(4);
select tests.criar_cenario();

-- P1 já tem 2 classes; o gestor chega a 20.
select tests.como(tests.uid('02'));
insert into public.labels (project_id, key, name, color, symbol, sort_order)
select tests.uid('a1'), 'classe_' || n, 'Classe ' || n, '#123456', 'circulo', n from generate_series(3, 20) n;
select is((select count(*)::int from public.labels where project_id = tests.uid('a1') and is_active), 20,
  'o projeto chega a 20 classes ativas');
select throws_ok($$insert into public.labels (project_id, key, name, color, symbol)
                  values (tests.uid('a1'), 'classe_21', 'Classe 21', '#123456', 'circulo')$$, '23514', null,
  'a 21ª classe ativa é recusada');

-- Desativar libera a vaga; reativar acima do limite é recusado.
update public.labels set is_active = false where project_id = tests.uid('a1') and key = 'classe_20';
select lives_ok($$insert into public.labels (project_id, key, name, color, symbol)
                  values (tests.uid('a1'), 'classe_21', 'Classe 21', '#123456', 'circulo')$$,
  'desativar uma classe libera a vaga');
select throws_ok($$update public.labels set is_active = true where project_id = tests.uid('a1') and key = 'classe_20'$$,
  '23514', null, 'reativar acima do limite é recusado');

select * from finish();
rollback;
