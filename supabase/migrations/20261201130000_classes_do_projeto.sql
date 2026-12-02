-- R-24 (parte 2): classes por projeto (RN-10, RN-11).
--
-- Admin e gestor do projeto criam, renomeiam, mudam a cor e o símbolo e desativam
-- classes; nenhuma é apagada (labels_no_delete) e a chave não muda (guard_label), então
-- renomear ou recolorir vale também para as marcações antigas. Toda mudança entra no
-- registro de atividades do projeto com destaque (details.destaque = true) e com os
-- valores antes e depois: CLASSE_CRIADA, CLASSE_ALTERADA, CLASSE_DESATIVADA, CLASSE_REATIVADA.
-- Abrir a análise e a comparação passam a trazer também as classes desativadas
-- (is_active = false), para desenhar as marcações antigas; o app só marca com as ativas.

drop policy "labels: gestor cria" on public.labels;
drop policy "labels: gestor edita" on public.labels;
create policy "labels: admin e gestor do projeto criam" on public.labels
  for insert to authenticated with check ((select private.is_admin()) or private.manages_project(project_id));
create policy "labels: admin e gestor do projeto editam" on public.labels
  for update to authenticated
  using ((select private.is_admin()) or private.manages_project(project_id))
  with check ((select private.is_admin()) or private.manages_project(project_id));

create function private.audit_label() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_antes  jsonb;
  v_depois jsonb := jsonb_build_object('name', new.name, 'color', new.color, 'symbol', new.symbol);
begin
  if tg_op = 'INSERT' then
    perform private.write_audit('CLASSE_CRIADA', 'batch', 'label', new.id, p_project_id => new.project_id,
      p_details => jsonb_build_object('classe', new.key, 'depois', v_depois, 'destaque', true));
    return new;
  end if;

  v_antes := jsonb_build_object('name', old.name, 'color', old.color, 'symbol', old.symbol);
  if v_antes <> v_depois then
    perform private.write_audit('CLASSE_ALTERADA', 'batch', 'label', new.id, p_project_id => new.project_id,
      p_details => jsonb_build_object('classe', new.key, 'antes', v_antes, 'depois', v_depois, 'destaque', true));
  end if;
  if new.is_active <> old.is_active then
    perform private.write_audit(case when new.is_active then 'CLASSE_REATIVADA' else 'CLASSE_DESATIVADA' end,
      'batch', 'label', new.id, p_project_id => new.project_id,
      p_details => jsonb_build_object('classe', new.key, 'nome', new.name, 'destaque', true));
  end if;
  return new;
end $$;

create trigger labels_audit after insert or update on public.labels
  for each row execute function private.audit_label();

-- Abrir e comparar: todas as classes do projeto, com is_active.

create or replace function public.open_analysis(p_analysis_id uuid, p_device text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_a      record;
  v_latest record;
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;

  select a.id, a.status, a.blind_code, a.current_version, a.assigned_at, a.started_at, a.last_saved_at,
         a.finalized_at, i.id as image_id, i.code as image_code, i.organ, i.optical_magnification,
         i.project_id, b.name as batch_name, b.code as batch_code, p.name as project_name, p.status as project_status,
         v.id as image_version_id, v.width_px, v.height_px, v.mime_type, v.pre_annotation
    into v_a
  from public.analyses a
  join public.images i   on i.id = a.image_id
  join public.batches b  on b.id = i.batch_id
  join public.projects p on p.id = i.project_id
  left join public.image_versions v on v.id = private.latest_image_version(i.id)
  where a.id = p_analysis_id and a.evaluator_id = auth.uid() and private.has_role('avaliador')
    and private.is_member(i.project_id, auth.uid(), 'avaliador');  -- R-27: só quem está na equipe

  if not found then
    perform private.write_audit('ACESSO_NEGADO', 'security', 'analysis', p_analysis_id,
      p_details => jsonb_build_object('rpc', 'open_analysis'), p_device => p_device);
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;

  select av.version_number, av.kind, av.marks, av.observation, av.class_counts, av.created_at, av.content_sha256
    into v_latest
  from public.analysis_versions av
  where av.analysis_id = v_a.id and av.version_number = v_a.current_version;

  perform private.write_audit('ANALISE_ABERTA', 'annotation', 'analysis', v_a.id,
    p_image_id => v_a.image_id, p_device => p_device);

  return jsonb_build_object(
    'ok', true,
    'analysis', jsonb_build_object(
      'id', v_a.id, 'status', v_a.status, 'blind_code', v_a.blind_code,
      'current_version', v_a.current_version, 'assigned_at', v_a.assigned_at,
      'started_at', v_a.started_at, 'last_saved_at', v_a.last_saved_at, 'finalized_at', v_a.finalized_at,
      'read_only', v_a.status = 'finalizada' or v_a.project_status <> 'ativo'),
    'image', jsonb_build_object(
      'id', v_a.image_id, 'code', v_a.image_code, 'organ', v_a.organ,
      'optical_magnification', v_a.optical_magnification,
      'batch_name', v_a.batch_name, 'batch_code', v_a.batch_code, 'project_name', v_a.project_name,
      'image_version_id', v_a.image_version_id, 'width', v_a.width_px, 'height', v_a.height_px,
      'mime_type', v_a.mime_type),
    'labels', (select coalesce(jsonb_agg(jsonb_build_object('key', l.key, 'name', l.name, 'color', l.color,
                                                            'symbol', l.symbol, 'is_active', l.is_active)
                                         order by l.sort_order), '[]'::jsonb)
               from public.labels l where l.project_id = v_a.project_id),  -- R-24: inativas desenham as marcações antigas
    'latest_version', case when v_latest.version_number is null then null else jsonb_build_object(
      'version_number', v_latest.version_number, 'kind', v_latest.kind, 'marks', v_latest.marks,
      'observation', v_latest.observation, 'class_counts', v_latest.class_counts,
      'created_at', v_latest.created_at, 'content_sha256', v_latest.content_sha256) end,
    -- RF-18: a mesma pré-anotação para todos, só enquanto não existe versão própria
    'pre_annotation', case when v_a.current_version = 0 then coalesce(v_a.pre_annotation, '[]'::jsonb) end);
end $$;

create or replace function public.get_comparison(p_image_id uuid, p_device text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_img      record;
  v_analyses jsonb;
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
           'marks', av.marks, 'observation', av.observation, 'class_counts', av.class_counts,
           'content_sha256', av.content_sha256,
           -- R-27: quem saiu da equipe aparece marcado; a decisão do gestor diz se conta
           'evaluator_removed', private.evaluator_removed(a.id),
           'counts', not private.analysis_excluded(a.id)) order by a.blind_code), '[]'::jsonb)
    into v_analyses
  from public.analyses a
  join public.analysis_versions av on av.analysis_id = a.id and av.version_number = a.current_version
  where a.image_id = p_image_id and a.status = 'finalizada';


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
                                                            'symbol', l.symbol, 'is_active', l.is_active)
                                         order by l.sort_order), '[]'::jsonb)
               from public.labels l where l.project_id = v_img.project_id),
    'analyses', v_analyses,
    'result',   v_result);
end $$;
