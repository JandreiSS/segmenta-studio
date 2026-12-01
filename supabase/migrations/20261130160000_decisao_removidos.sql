-- R-27 (parte 3, RN-13): decisão da gestão sobre as análises de quem saiu da equipe.
--
-- As análises finalizadas de quem saiu continuam na comparação, marcadas
-- (evaluator_removed). Elas contam para o resultado até o gestor do projeto decidir o
-- contrário pela RPC set_analysis_inclusion, sempre com justificativa e log. Cada decisão
-- é uma linha nova em analysis_inclusion_decisions (nada se apaga; vale a mais recente),
-- e nada muda depois que a imagem foi validada ou concluída.
-- Análise excluída: aparece com counts = false, não entra nas métricas e não pode ser
-- adotada pelo validador.

create table public.analysis_inclusion_decisions (
  id            uuid primary key default gen_random_uuid(),
  analysis_id   uuid not null references public.analyses (id),
  include       boolean not null,
  justification text not null check (char_length(btrim(justification)) between 10 and 2000),
  decided_by    uuid not null references public.profiles (id),
  decided_at    timestamptz not null default clock_timestamp()
);
create index analysis_inclusion_decisions_idx on public.analysis_inclusion_decisions (analysis_id, decided_at desc);

alter table public.analysis_inclusion_decisions enable row level security;
create policy "analysis_inclusion_decisions: gestor do projeto lê" on public.analysis_inclusion_decisions
  for select to authenticated using (private.manages_analysis(analysis_id) or (select private.is_admin()));
revoke all on public.analysis_inclusion_decisions from public, anon, authenticated;
grant select on public.analysis_inclusion_decisions to authenticated;  -- escrita só pela RPC

create trigger analysis_inclusion_decisions_no_update before update on public.analysis_inclusion_decisions
  for each row execute function private.reject_mutation('Decisões não mudam: registre uma nova');
create trigger analysis_inclusion_decisions_no_delete before delete on public.analysis_inclusion_decisions
  for each row execute function private.reject_mutation('Decisões não são apagadas');
create trigger analysis_inclusion_decisions_no_truncate before truncate on public.analysis_inclusion_decisions
  for each statement execute function private.reject_mutation('TRUNCATE bloqueado');

-- Quem saiu da equipe: o avaliador da análise não está mais na equipe do projeto.
create function private.evaluator_removed(p_analysis_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not private.is_member(i.project_id, a.evaluator_id, 'avaliador')
  from public.analyses a join public.images i on i.id = a.image_id
  where a.id = p_analysis_id
$$;

-- Vale a decisão mais recente; sem decisão, a análise conta.
create function private.analysis_excluded(p_analysis_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select not d.include from public.analysis_inclusion_decisions d
                   where d.analysis_id = p_analysis_id order by d.decided_at desc, d.id desc limit 1), false)
$$;

create function public.set_analysis_inclusion(p_analysis_id uuid, p_include boolean, p_justification text,
                                              p_device text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_a record;
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;
  select a.id, a.status, a.image_id, i.status as image_status, i.project_id into v_a
  from public.analyses a join public.images i on i.id = a.image_id
  where a.id = p_analysis_id
  for update of i;
  if not found or not private.manages_project(v_a.project_id) then
    perform private.write_audit('ACESSO_NEGADO', 'security', 'analysis', p_analysis_id,
      p_details => jsonb_build_object('rpc', 'set_analysis_inclusion'), p_device => p_device);
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  if char_length(btrim(coalesce(p_justification, ''))) < 10 then
    raise exception 'A decisão exige justificativa (mínimo de 10 caracteres).' using errcode = '22023';
  end if;
  if v_a.status <> 'finalizada' then
    raise exception 'Só análises finalizadas entram nesta decisão.' using errcode = 'PT409';
  end if;
  if v_a.image_status in ('validada', 'concluida') then
    raise exception 'A imagem já foi fechada: a decisão não muda mais.' using errcode = 'PT409';
  end if;
  if not private.evaluator_removed(p_analysis_id) then
    raise exception 'RN-13: só se decide sobre análises de quem saiu da equipe do projeto.' using errcode = '23514';
  end if;

  insert into public.analysis_inclusion_decisions (analysis_id, include, justification, decided_by)
  values (p_analysis_id, p_include, btrim(p_justification), auth.uid());
  perform private.write_audit(
    case when p_include then 'ANALISE_INCLUIDA_NO_RESULTADO' else 'ANALISE_EXCLUIDA_DO_RESULTADO' end,
    'validation', 'analysis', p_analysis_id, p_project_id => v_a.project_id, p_image_id => v_a.image_id,
    p_details => jsonb_build_object('motivo', left(btrim(p_justification), 300)), p_device => p_device);
  return jsonb_build_object('ok', true, 'include', p_include);
end $$;

-- Análises finalizadas de quem saiu da equipe, para o gestor decidir.
create function public.removed_member_analyses(p_project_id uuid)
returns table (analysis_id uuid, image_id uuid, image_code text, image_status public.image_status,
               blind_code char(1), evaluator_id uuid, evaluator_name text, finalized_at timestamptz,
               counts boolean, last_justification text, decided_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.manages_project(p_project_id) then
    perform private.forbid('Só o gestor do projeto vê esta lista.');
  end if;
  return query
    select a.id, i.id, i.code, i.status, a.blind_code, a.evaluator_id, pr.name, a.finalized_at,
           not private.analysis_excluded(a.id),
           (select d.justification from public.analysis_inclusion_decisions d
             where d.analysis_id = a.id order by d.decided_at desc, d.id desc limit 1),
           (select d.decided_at from public.analysis_inclusion_decisions d
             where d.analysis_id = a.id order by d.decided_at desc, d.id desc limit 1)
    from public.analyses a
    join public.images i    on i.id = a.image_id
    join public.profiles pr on pr.id = a.evaluator_id
    where i.project_id = p_project_id and a.status = 'finalizada'
      and not private.is_member(p_project_id, a.evaluator_id, 'avaliador')
    order by i.code, a.blind_code;
end $$;

revoke execute on function public.set_analysis_inclusion(uuid, boolean, text, text) from public, anon;
revoke execute on function public.removed_member_analyses(uuid) from public, anon;
revoke execute on function private.evaluator_removed(uuid) from public, anon;
revoke execute on function private.analysis_excluded(uuid) from public, anon;
grant execute on function public.set_analysis_inclusion(uuid, boolean, text, text) to authenticated;
grant execute on function public.removed_member_analyses(uuid) to authenticated;
grant execute on function private.evaluator_removed(uuid) to authenticated;
grant execute on function private.analysis_excluded(uuid) to authenticated;

-- Comparação e fechamento: as mesmas funções, agora com a marcação e a decisão (R-27).

create or replace function public.get_comparison(p_image_id uuid, p_device text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_img      record;
  v_analyses jsonb;
  v_metrics  jsonb;
  v_result   jsonb;
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;

  select i.id, i.code, i.status, i.project_id, i.organ, i.optical_magnification, b.name as batch_name,
         b.evaluators_per_image as n, v.id as image_version_id, v.width_px, v.height_px, v.mime_type
    into v_img
  from public.images i
  join public.batches b on b.id = i.batch_id
  left join public.image_versions v on v.id = private.latest_image_version(i.id)
  where i.id = p_image_id
    and i.status in ('pronta_para_validacao', 'validada')
    and (private.can_validate_image(i.id) or private.manages_project(i.project_id));

  if not found then
    perform private.write_audit('ACESSO_NEGADO', 'security', 'image', p_image_id,
      p_details => jsonb_build_object('rpc', 'get_comparison',
                                      'motivo', 'imagem incompleta, inexistente ou anotada pelo próprio validador'),
      p_device => p_device);
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'blind_code', a.blind_code, 'version_number', av.version_number, 'finalized_at', a.finalized_at,
           'marks', av.marks, 'observation', av.observation, 'reagents', av.reagents_count,
           'non_reagents', av.non_reagents_count, 'ki67_index', av.ki67_index,
           'content_sha256', av.content_sha256,
           -- R-27: quem saiu da equipe aparece marcado; a decisão do gestor diz se conta
           'evaluator_removed', private.evaluator_removed(a.id),
           'counts', not private.analysis_excluded(a.id)) order by a.blind_code), '[]'::jsonb)
    into v_analyses
  from public.analyses a
  join public.analysis_versions av on av.analysis_id = a.id and av.version_number = a.current_version
  where a.image_id = p_image_id and a.status = 'finalizada';

  select jsonb_build_object(
           'min', min(av.ki67_index), 'max', max(av.ki67_index),
           'delta_pp', max(av.ki67_index) - min(av.ki67_index),
           'median', percentile_cont(0.5) within group (order by av.ki67_index))
    into v_metrics
  from public.analyses a
  join public.analysis_versions av on av.analysis_id = a.id and av.version_number = a.current_version
  where a.image_id = p_image_id and a.status = 'finalizada' and av.ki67_index is not null
    and not private.analysis_excluded(a.id);  -- R-27: análise excluída não entra nas métricas

  select to_jsonb(c) - 'validator_id' - 'adopted_analysis_id' - 'adopted_version_id' into v_result
  from public.consensus_results c where c.image_id = p_image_id;

  perform private.write_audit('COMPARACAO_ABERTA', 'validation', 'image', p_image_id,
    p_image_id => p_image_id, p_device => p_device);

  return jsonb_build_object(
    'ok', true,
    'image', jsonb_build_object('id', v_img.id, 'code', v_img.code, 'status', v_img.status,
      'organ', v_img.organ, 'optical_magnification', v_img.optical_magnification,
      'batch_name', v_img.batch_name, 'n', v_img.n, 'image_version_id', v_img.image_version_id,
      'width', v_img.width_px, 'height', v_img.height_px, 'mime_type', v_img.mime_type),
    'labels', (select coalesce(jsonb_agg(jsonb_build_object('key', l.key, 'name', l.name, 'color', l.color,
                                                            'symbol', l.symbol, 'index_role', l.index_role)
                                         order by l.sort_order), '[]'::jsonb)
               from public.labels l where l.project_id = v_img.project_id),
    'analyses', v_analyses,
    'metrics',  v_metrics,
    'result',   v_result);
end $$;

create or replace function public.submit_validation(
  p_image_id           uuid,
  p_kind               public.validation_kind,
  p_justification      text,
  p_adopted_blind_code text    default null,
  p_consensus_marks    jsonb   default null,
  p_consensus_ki67     numeric default null,
  p_metrics            jsonb   default '{}'::jsonb,
  p_device             text    default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_img              record;
  v_cnt              record;
  v_adopted_analysis uuid;
  v_adopted_version  uuid;
  v_adopted_code     char(1);
  v_reag             integer;
  v_nonreag          integer;
  v_ki67             numeric;
  v_delta            numeric;
  v_row              public.consensus_results;
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;

  select i.id, i.status, i.project_id into v_img from public.images i where i.id = p_image_id for update;

  if not found or not private.can_validate_image(p_image_id) then
    perform private.write_audit('ACESSO_NEGADO', 'security', 'image', p_image_id,
      p_details => jsonb_build_object('rpc', 'submit_validation'), p_device => p_device);
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;
  if v_img.status = 'validada' then
    raise exception 'Esta imagem já tem resultado validado.' using errcode = 'PT409';
  end if;
  if char_length(btrim(coalesce(p_justification, ''))) < 10 then
    raise exception 'A justificativa técnica é obrigatória (mínimo de 10 caracteres).' using errcode = '22023';
  end if;

  select max(av.ki67_index) - min(av.ki67_index) into v_delta
  from public.analyses a
  join public.analysis_versions av on av.analysis_id = a.id and av.version_number = a.current_version
  where a.image_id = p_image_id and a.status = 'finalizada' and av.ki67_index is not null
    and not private.analysis_excluded(a.id);  -- R-27

  if p_kind = 'escolha' then
    select a.id, av.id, a.blind_code, av.reagents_count, av.non_reagents_count, av.ki67_index
      into v_adopted_analysis, v_adopted_version, v_adopted_code, v_reag, v_nonreag, v_ki67
    from public.analyses a
    join public.analysis_versions av on av.analysis_id = a.id and av.version_number = a.current_version
    where a.image_id = p_image_id and a.status = 'finalizada' and a.blind_code = upper(btrim(p_adopted_blind_code))
      and not private.analysis_excluded(a.id);  -- R-27: análise excluída pelo gestor não é adotada
    if not found then
      raise exception 'Análise % não encontrada nesta imagem ou excluída do resultado pela gestão.', p_adopted_blind_code using errcode = '22023';
    end if;
    if v_ki67 is null then
      raise exception 'A análise escolhida não tem núcleos contados.' using errcode = '22023';
    end if;
  else
    if p_consensus_marks is not null then
      select * into v_cnt from private.count_marks(v_img.project_id, p_consensus_marks);
      v_reag := v_cnt.reagents; v_nonreag := v_cnt.non_reagents;
      v_ki67 := private.ki67_index(v_reag, v_nonreag);
    else
      v_ki67 := round(p_consensus_ki67, 1);
    end if;
    if v_ki67 is null or v_ki67 < 0 or v_ki67 > 100 then
      raise exception 'Informe as marcações de consenso ou um índice Ki-67 entre 0 e 100.' using errcode = '22023';
    end if;
  end if;

  insert into public.consensus_results
    (image_id, validator_id, kind, adopted_analysis_id, adopted_version_id, adopted_blind_code, consensus_marks,
     reagents_count, non_reagents_count, consensus_ki67, icc_score, divergence_delta_pp, spatial_agreement_pct,
     agreement_metrics, justification, device, content_sha256)
  values
    (p_image_id, auth.uid(), p_kind, v_adopted_analysis, v_adopted_version, v_adopted_code,
     case when p_kind = 'consenso' then p_consensus_marks end,
     v_reag, v_nonreag, v_ki67,
     nullif(p_metrics ->> 'icc_score', '')::numeric,
     v_delta,
     nullif(p_metrics ->> 'spatial_agreement_pct', '')::numeric,
     coalesce(p_metrics, '{}'::jsonb), btrim(p_justification), private.device_label(p_device), '')
  returning * into v_row;

  update public.images set status = 'validada' where id = p_image_id;

  perform private.write_audit('VALIDACAO_REGISTRADA', 'validation', 'consensus_result', v_row.id,
    p_image_id => p_image_id,
    p_details => jsonb_build_object('tipo', p_kind, 'analise_adotada', v_row.adopted_blind_code,
                                    'ki67', v_ki67, 'content_sha256', v_row.content_sha256),
    p_device => p_device);

  return jsonb_build_object('ok', true, 'id', v_row.id, 'consensus_ki67', v_row.consensus_ki67,
                            'divergence_delta_pp', v_row.divergence_delta_pp,
                            'content_sha256', v_row.content_sha256, 'frozen_at', v_row.frozen_at);
end $$;
