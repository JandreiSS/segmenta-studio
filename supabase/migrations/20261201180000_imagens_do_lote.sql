-- Imagens do lote: o gestor do projeto vê, edita os dados e retira imagens.
--
-- update_image_metadata: órgão/material e aumento óptico, com antes e depois no log.
-- withdraw_image: retira a imagem do estudo com motivo, sem apagar. Só vale enquanto
-- ninguém começou a analisar (nenhuma versão e nenhum rascunho). As análises pendentes
-- são canceladas (analyses.cancelled_at): somem da fila do avaliador, não abrem, não
-- salvam versão nem rascunho; a imagem não recebe mais atribuições. Tudo vai para o log.

alter table public.images
  add column withdrawn_at    timestamptz,
  add column withdrawn_by    uuid references public.profiles (id),
  add column withdraw_reason text check (withdraw_reason is null or char_length(withdraw_reason) <= 2000);
alter table public.analyses add column cancelled_at timestamptz;

-- O avaliador não vê análise cancelada (o gestor continua vendo).
drop policy "analyses: dono ou gestor do projeto" on public.analyses;
create policy "analyses: dono ou gestor do projeto" on public.analyses
  for select to authenticated using (
    (evaluator_id = (select auth.uid()) and (select private.has_role('avaliador')) and cancelled_at is null)
    or private.manages_image(image_id));

-- Análise cancelada não muda mais (salvar, finalizar, restaurar passam por aqui).
create function private.guard_cancelled_analysis() returns trigger
language plpgsql as $$
begin
  if old.cancelled_at is not null then
    perform private.forbid('Análise cancelada: a imagem foi retirada do lote.');
  end if;
  return new;
end $$;
create trigger analyses_guard_cancelled before update on public.analyses
  for each row execute function private.guard_cancelled_analysis();

-- Nem rascunho.
create function private.guard_cancelled_draft() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.analyses a where a.id = new.analysis_id and a.cancelled_at is not null) then
    perform private.forbid('Análise cancelada: a imagem foi retirada do lote.');
  end if;
  return new;
end $$;
create trigger analysis_drafts_guard_cancelled before insert or update on private.analysis_drafts
  for each row execute function private.guard_cancelled_draft();

-- Imagem retirada não recebe atribuição.
create function private.guard_withdrawn_image() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.images i where i.id = new.image_id and i.withdrawn_at is not null) then
    raise exception 'A imagem foi retirada do lote e não recebe atribuições.' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger analyses_guard_withdrawn before insert on public.analyses
  for each row execute function private.guard_withdrawn_image();

create function public.update_image_metadata(p_image_id uuid, p_organ text, p_optical_magnification text,
                                             p_device text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_img record;
  v_organ text := nullif(btrim(coalesce(p_organ, '')), '');
  v_mag   text := nullif(btrim(coalesce(p_optical_magnification, '')), '');
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;
  select i.id, i.project_id, i.batch_id, i.organ, i.optical_magnification, i.withdrawn_at into v_img
  from public.images i where i.id = p_image_id for update;
  if not found or not private.manages_project(v_img.project_id) then
    perform private.write_audit('ACESSO_NEGADO', 'security', 'image', p_image_id,
      p_details => jsonb_build_object('rpc', 'update_image_metadata'), p_device => p_device);
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  if v_img.withdrawn_at is not null then
    return jsonb_build_object('ok', false, 'error', 'WITHDRAWN');
  end if;
  if char_length(coalesce(v_organ, '')) > 160 or char_length(coalesce(v_mag, '')) > 40 then
    raise exception 'Órgão até 160 caracteres e aumento até 40.' using errcode = '22023';
  end if;

  update public.images set organ = v_organ, optical_magnification = v_mag where id = p_image_id;
  perform private.write_audit('IMAGEM_ATUALIZADA', 'batch', 'image', p_image_id,
    p_project_id => v_img.project_id, p_batch_id => v_img.batch_id, p_image_id => p_image_id,
    p_details => jsonb_build_object(
      'antes', jsonb_build_object('organ', v_img.organ, 'optical_magnification', v_img.optical_magnification),
      'depois', jsonb_build_object('organ', v_organ, 'optical_magnification', v_mag)),
    p_device => p_device);
  return jsonb_build_object('ok', true);
end $$;

create function public.withdraw_image(p_image_id uuid, p_reason text, p_device text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_img       record;
  v_cancelled integer;
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;
  select i.id, i.project_id, i.batch_id, i.withdrawn_at into v_img
  from public.images i where i.id = p_image_id for update;
  if not found or not private.manages_project(v_img.project_id) then
    perform private.write_audit('ACESSO_NEGADO', 'security', 'image', p_image_id,
      p_details => jsonb_build_object('rpc', 'withdraw_image'), p_device => p_device);
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  if v_img.withdrawn_at is not null then
    return jsonb_build_object('ok', true, 'already', true, 'cancelled', 0);
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Retirar exige um motivo (mínimo de 10 caracteres).' using errcode = '22023';
  end if;
  if exists (select 1 from public.analyses a where a.image_id = p_image_id
             and (a.status <> 'pendente' or a.current_version > 0))
     or exists (select 1 from private.analysis_drafts d join public.analyses a on a.id = d.analysis_id
                where a.image_id = p_image_id) then
    raise exception 'Um avaliador já começou a analisar esta imagem: ela não pode mais ser retirada.' using errcode = 'PT409';
  end if;

  update public.images set withdrawn_at = now(), withdrawn_by = auth.uid(), withdraw_reason = btrim(p_reason)
  where id = p_image_id;
  update public.analyses set cancelled_at = now() where image_id = p_image_id and cancelled_at is null;
  get diagnostics v_cancelled = row_count;
  perform private.write_audit('IMAGEM_RETIRADA', 'batch', 'image', p_image_id,
    p_project_id => v_img.project_id, p_batch_id => v_img.batch_id, p_image_id => p_image_id,
    p_details => jsonb_build_object('motivo', left(btrim(p_reason), 300), 'analises_canceladas', v_cancelled),
    p_device => p_device);
  return jsonb_build_object('ok', true, 'already', false, 'cancelled', v_cancelled);
end $$;

revoke execute on function public.update_image_metadata(uuid, text, text, text) from public, anon;
revoke execute on function public.withdraw_image(uuid, text, text) from public, anon;
grant execute on function public.update_image_metadata(uuid, text, text, text) to authenticated;
grant execute on function public.withdraw_image(uuid, text, text) to authenticated;

-- Abrir a análise: a mesma função, sem abrir análise cancelada.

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
    and private.is_member(i.project_id, auth.uid(), 'avaliador')  -- R-27: só quem está na equipe
    and a.cancelled_at is null;  -- imagem retirada do lote: análise cancelada não abre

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

-- Atribuir o lote inteiro pula as imagens retiradas.
create or replace function public.assign_evaluators_to_batch(p_batch_id uuid, p_evaluator_ids uuid[], p_device text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_images  uuid[];
begin
  select b.project_id into v_project from public.batches b where b.id = p_batch_id;
  if v_project is null or not private.manages_project(v_project) then
    perform private.write_audit('ACESSO_NEGADO', 'security', 'batch', p_batch_id,
      p_details => jsonb_build_object('rpc', 'assign_evaluators_to_batch'), p_device => p_device);
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  v_images := array(select i.id from public.images i
                    where i.batch_id = p_batch_id and i.status in ('nao_atribuida', 'aguardando_analises')
                      and i.withdrawn_at is null  -- imagem retirada não entra na atribuição do lote
                    order by i.sequence_number);
  if cardinality(v_images) = 0 then
    return jsonb_build_object('ok', true, 'created', 0, 'skipped', 0);
  end if;
  return public.assign_evaluators(v_images, p_evaluator_ids, p_device);
end $$;
