-- R-24 · Classes por projeto (RN-10, RN-11): admin e gestor do projeto criam, renomeiam,
-- mudam a cor e desativam classes; nenhuma é apagada. Toda mudança entra no registro de
-- atividades do projeto, com destaque e com o valor antes e depois.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);
select tests.criar_cenario();

create function pg_temp.ultimo_log() returns jsonb language sql security definer as $$
  select jsonb_build_object('acao', action, 'projeto', project_id, 'detalhes', details)
  from public.audit_logs order by id desc limit 1 $$;
create function pg_temp.classe(p_chave text) returns text language sql security definer as $$
  select row(name, color, is_active)::text from public.labels where project_id = tests.uid('a1') and key = p_chave $$;

-- Admin cria classe em qualquer projeto.
select tests.como(tests.uid('01'));
select lives_ok($$insert into public.labels (project_id, key, name, color, symbol, sort_order)
                  values (tests.uid('a1'), 'mitose', 'Mitose', '#22aa55', 'triangulo', 3)$$, 'o admin cria uma classe');
select is(pg_temp.ultimo_log() ->> 'acao', 'CLASSE_CRIADA', 'a criação entra no log');
select is((pg_temp.ultimo_log() ->> 'projeto')::uuid, tests.uid('a1'), 'no registro de atividades do projeto');
select is(pg_temp.ultimo_log() -> 'detalhes' ->> 'destaque', 'true', 'com destaque');

-- Gestor renomeia e muda a cor: vale para as marcações antigas (a chave não muda).
select tests.como(tests.uid('02'));
update public.labels set name = 'Positivo', color = '#aa0000' where project_id = tests.uid('a1') and key = 'reagente';
select is(pg_temp.ultimo_log() ->> 'acao', 'CLASSE_ALTERADA', 'renomear entra no log como alteração');
select is(pg_temp.ultimo_log() -> 'detalhes' -> 'antes', '{"name": "Reagente (DAB)", "color": "#8e4d2d", "symbol": "circulo"}'::jsonb,
  'com o nome, a cor e o símbolo de antes');
select is(pg_temp.ultimo_log() -> 'detalhes' -> 'depois', '{"name": "Positivo", "color": "#aa0000", "symbol": "circulo"}'::jsonb,
  'e os de depois');
select is(pg_temp.ultimo_log() -> 'detalhes' ->> 'destaque', 'true', 'a alteração também é destacada');

-- Desativar e reativar.
update public.labels set is_active = false where project_id = tests.uid('a1') and key = 'mitose';
select is(pg_temp.ultimo_log() ->> 'acao', 'CLASSE_DESATIVADA', 'desativar entra no log');
update public.labels set is_active = true where project_id = tests.uid('a1') and key = 'mitose';
select is(pg_temp.ultimo_log() ->> 'acao', 'CLASSE_REATIVADA', 'reativar entra no log');
select throws_ok($$delete from public.labels where project_id = tests.uid('a1') and key = 'mitose'$$, '42501', null,
  'nenhuma classe é apagada');
select throws_ok($$update public.labels set key = 'outra' where project_id = tests.uid('a1') and key = 'mitose'$$, '42501', null,
  'a chave da classe não muda');

-- Quem não pode.
select tests.como(tests.uid('03'));  -- gestor de outro projeto
update public.labels set name = 'Invasão' where project_id = tests.uid('a1') and key = 'nao_reagente';
select tests.como(tests.uid('04'));  -- avaliador
select throws_ok($$insert into public.labels (project_id, key, name, color, symbol)
                  values (tests.uid('a1'), 'intrusa', 'Intrusa', '#000000', 'circulo')$$, '42501', null,
  'o avaliador não cria classes');
select tests.como(tests.uid('01'));
select is(pg_temp.classe('nao_reagente'), row('Não reagente (Hematoxilina)', '#0284c7', true)::text,
  'o gestor de outro projeto não altera classes alheias');

-- Classe desativada continua aparecendo para desenhar as marcações antigas.
select tests.como(tests.uid('02'));
update public.labels set is_active = false where project_id = tests.uid('a1') and key = 'mitose';
select tests.como(tests.uid('04'));
select is((select l ->> 'is_active' from jsonb_array_elements(public.open_analysis(tests.uid('e5'), 'teste') -> 'labels') l
           where l ->> 'key' = 'mitose'), 'false', 'abrir a análise traz a classe desativada, marcada como inativa');
select tests.como(tests.uid('07'));
select is((select l ->> 'name' from jsonb_array_elements(public.get_comparison(tests.uid('c1'), 'teste') -> 'labels') l
           where l ->> 'key' = 'reagente'), 'Positivo', 'a comparação mostra o nome novo nas marcações antigas');

select tests.como(tests.uid('01'));
select lives_ok($$update public.labels set name = 'Negativo' where project_id = tests.uid('a2') and key = 'nao_reagente'$$,
  'o admin edita classes de qualquer projeto');
select is(public.verify_audit_chain() ->> 'ok', 'true', 'a cadeia do log continua íntegra');

select * from finish();
rollback;
