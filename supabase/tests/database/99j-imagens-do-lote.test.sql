-- Imagens do lote: o gestor do projeto edita os dados (órgão e aumento) e retira imagens.
-- Retirar pede motivo e só vale enquanto ninguém começou a analisar (nem rascunho); as
-- análises pendentes são canceladas (guardadas, mas somem do avaliador e não abrem nem
-- salvam), e a imagem não recebe mais atribuições. Nada é apagado; tudo vai para o log.
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);
select tests.criar_cenario();

create function pg_temp.ultimo_log() returns jsonb language sql security definer as $$
  select jsonb_build_object('acao', action, 'detalhes', details) from public.audit_logs order by id desc limit 1 $$;

-- Editar os dados.
select tests.como(tests.uid('02'));
select is(public.update_image_metadata(tests.uid('c3'), 'Mama', '40x', 'teste') ->> 'ok', 'true', 'o gestor edita os dados da imagem');
select is((select row(organ, optical_magnification)::text from public.images where id = tests.uid('c3')), row('Mama', '40x')::text,
  'órgão e aumento ficam gravados');
select is(pg_temp.ultimo_log() ->> 'acao', 'IMAGEM_ATUALIZADA', 'a edição entra no log');
select is(pg_temp.ultimo_log() -> 'detalhes' -> 'depois' ->> 'organ', 'Mama', 'com o depois (e o antes)');
select tests.como(tests.uid('03'));
select is(public.update_image_metadata(tests.uid('c3'), 'Pulmão', null, 'teste') ->> 'error', 'NOT_FOUND', 'gestor de outro projeto não edita');
select tests.como(tests.uid('04'));
select is(public.update_image_metadata(tests.uid('c3'), 'Pulmão', null, 'teste') ->> 'error', 'NOT_FOUND', 'avaliador não edita');

-- Retirar: regras.
select tests.como(tests.uid('02'));
select throws_ok($$select public.withdraw_image(tests.uid('c1'), 'Imagem fora de foco', 'teste')$$, 'PT409', null,
  'imagem com análise já começada não é retirada');
select throws_ok($$select public.withdraw_image(tests.uid('c3'), 'curto', 'teste')$$, '22023', null, 'retirar exige motivo');
select tests.como(tests.uid('04'));
select public.save_analysis_draft(tests.uid('e5'), 0, '[]', 'comecei', 'teste');
select tests.como(tests.uid('02'));
select throws_ok($$select public.withdraw_image(tests.uid('c3'), 'Imagem fora de foco', 'teste')$$, 'PT409', null,
  'um rascunho já conta como trabalho começado');
select tests.como(tests.uid('04'));
select public.discard_analysis_draft(tests.uid('e5'));

-- Retirar com análise atribuída e não começada: cancela a análise.
select tests.como(tests.uid('02'));
select is(public.withdraw_image(tests.uid('c3'), 'Imagem fora de foco', 'teste') ->> 'cancelled', '1',
  'o gestor retira e a análise pendente é cancelada');
select is(pg_temp.ultimo_log() ->> 'acao', 'IMAGEM_RETIRADA', 'a retirada entra no log');
select is((select count(*)::int from public.analyses where id = tests.uid('e5') and cancelled_at is not null), 1,
  'a análise fica guardada, marcada como cancelada');
select throws_ok($$select public.assign_evaluators(array[tests.uid('c3')], array[tests.uid('05')], 'teste')$$, '23514', null,
  'imagem retirada não recebe atribuição');
select is(public.update_image_metadata(tests.uid('c3'), 'Pele', null, 'teste') ->> 'error', 'WITHDRAWN', 'nem é mais editada');
select is(public.assign_evaluators_to_batch(tests.uid('b1'), array[tests.uid('05')], 'teste') ->> 'ok', 'true',
  'atribuir o lote inteiro pula a imagem retirada (e não falha por causa dela)');

-- O avaliador não vê, não abre e não salva.
select tests.como(tests.uid('04'));
select is((select count(*)::int from public.v_my_analyses where analysis_id = tests.uid('e5')), 0, 'a análise some da fila do avaliador');
select is(public.open_analysis(tests.uid('e5'), 'teste') ->> 'error', 'NOT_FOUND', 'e não abre');
select throws_ok($$select public.save_analysis_version(tests.uid('e5'), 0, '[]', '', 'teste')$$, '42501', null, 'nem salva versão');
select throws_ok($$select public.save_analysis_draft(tests.uid('e5'), 0, '[]', '', 'teste')$$, '42501', null, 'nem rascunho');

select tests.como(tests.uid('02'));
select is((select withdraw_reason from public.images where id = tests.uid('c3')), 'Imagem fora de foco', 'o gestor vê o motivo da retirada');

select tests.como(tests.uid('01'));
select is(public.verify_audit_chain() ->> 'ok', 'true', 'a cadeia do log continua íntegra');

select * from finish();
rollback;
