-- R-21 (parte 1, art. 18, II e V da LGPD): o usuário exporta tudo o que o sistema guarda
-- sobre ele. Sempre e só do usuário logado. Nada de terceiros: análises de outros
-- avaliadores não entram (cegamento), e nos eventos que outras pessoas fizeram sobre ele
-- sai a ação e quem fez, sem o IP e o dispositivo dessa pessoa. Imagens das lâminas não
-- são dado pessoal do usuário e não entram. Cada exportação vai para o log.
-- A anonimização ao fim do vínculo (parte 2) depende dos prazos do docs/07, seção 5.

create function public.export_my_data(p_device text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_out jsonb;
begin
  if v_uid is null then
    perform private.forbid('Sessão obrigatória.');
  end if;

  select jsonb_build_object(
    'gerado_em', now(),
    'sistema', 'Segmenta Studio',
    'perfil', (select jsonb_build_object(
        'id', p.id, 'nome', p.name, 'email', p.email, 'papeis', p.roles, 'instituicao', p.institution,
        'ativo', p.is_active, 'criado_em', p.created_at, 'ultimo_login', p.last_login_at, 'desativado_em', p.deactivated_at)
      from public.profiles p where p.id = v_uid),
    'equipes', (select coalesce(jsonb_agg(jsonb_build_object(
        'projeto_id', m.project_id, 'projeto', pr.name, 'papel', m.role, 'entrou_em', m.added_at, 'saiu_em', m.removed_at)
        order by m.added_at), '[]'::jsonb)
      from public.project_members m join public.projects pr on pr.id = m.project_id where m.profile_id = v_uid),
    'analises', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'imagem', i.code, 'projeto', pr.name, 'situacao', a.status, 'letra_cega', a.blind_code,
        'atribuida_em', a.assigned_at, 'iniciada_em', a.started_at, 'finalizada_em', a.finalized_at,
        'versoes', (select coalesce(jsonb_agg(jsonb_build_object(
            'versao', v.version_number, 'tipo', v.kind, 'criada_em', v.created_at, 'contagem', v.class_counts,
            'observacao', v.observation, 'dispositivo', v.device, 'marcacoes', v.marks, 'sha256', v.content_sha256)
            order by v.version_number), '[]'::jsonb)
          from public.analysis_versions v where v.analysis_id = a.id))
        order by a.assigned_at), '[]'::jsonb)
      from public.analyses a join public.images i on i.id = a.image_id join public.projects pr on pr.id = i.project_id
      where a.evaluator_id = v_uid),
    'validacoes', (select coalesce(jsonb_agg(jsonb_build_object(
        'imagem', i.code, 'tipo', c.kind, 'analise_adotada', c.adopted_blind_code, 'contagem', c.class_counts,
        'marcacoes_de_consenso', c.consensus_marks, 'justificativa', c.justification, 'congelado_em', c.frozen_at,
        'sha256', c.content_sha256) order by c.frozen_at), '[]'::jsonb)
      from public.consensus_results c join public.images i on i.id = c.image_id where c.validator_id = v_uid),
    'pedidos_de_reavaliacao', (select coalesce(jsonb_agg(jsonb_build_object(
        'analise_id', r.analysis_id, 'motivo', r.reason, 'pedido_em', r.requested_at, 'situacao', r.status,
        'decidido_em', r.decided_at, 'resposta', r.decision_note) order by r.requested_at), '[]'::jsonb)
      from public.reevaluation_requests r where r.requested_by = v_uid),
    'atividades', jsonb_build_object(
      'feitas_por_mim', (select coalesce(jsonb_agg(jsonb_build_object(
          'data', l.occurred_at, 'acao', l.action, 'categoria', l.category, 'detalhes', l.details,
          'ip', l.ip_address, 'dispositivo', l.device) order by l.id), '[]'::jsonb)
        from public.audit_logs l where l.user_id = v_uid),
      -- Feitas por outras pessoas sobre mim: sem o IP e o dispositivo de quem fez.
      'sobre_mim', (select coalesce(jsonb_agg(jsonb_build_object(
          'data', l.occurred_at, 'acao', l.action, 'feito_por', l.user_name, 'detalhes', l.details) order by l.id), '[]'::jsonb)
        from public.audit_logs l
        where l.user_id is distinct from v_uid
          and (l.details ->> 'pessoa' = v_uid::text or (l.entity = 'profile' and l.entity_id = v_uid))))
  ) into v_out;

  perform private.write_audit('EXPORTACAO_DADOS_PESSOAIS', 'export', 'profile', v_uid, p_device => p_device);
  return v_out;
end $$;

revoke execute on function public.export_my_data(text) from public, anon;
grant execute on function public.export_my_data(text) to authenticated;
