-- R-30 (RN-04, RN-05, RF-42): reavaliação depois de finalizar.
--
-- O avaliador não reabre sozinho: pede a reavaliação ao gestor, com motivo
-- (request_reevaluation). O gestor do projeto aprova ou recusa (decide_reevaluation;
-- recusar exige justificativa). Aprovada, a análise volta a "em andamento" a partir de
-- uma versão nova do tipo "reabertura" (cópia da finalizada); a versão finalizada
-- original fica intacta. A imagem volta a esperar a análise (sai da fila de validação)
-- até ela ser finalizada de novo. Imagem já validada ou concluída não reabre (o
-- resultado validado é imutável). Pedido, decisão e nova finalização vão para o log.

create table public.reevaluation_requests (
  id            uuid primary key default gen_random_uuid(),
  analysis_id   uuid not null references public.analyses (id),
  requested_by  uuid not null references public.profiles (id),
  reason        text not null check (char_length(btrim(reason)) between 10 and 2000),
  requested_at  timestamptz not null default now(),
  status        text not null default 'pendente' check (status in ('pendente', 'aprovado', 'recusado')),
  decided_by    uuid references public.profiles (id),
  decided_at    timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 2000),
  reopened_version integer
);
create unique index reevaluation_requests_pendente_idx on public.reevaluation_requests (analysis_id)
  where status = 'pendente';

alter table public.reevaluation_requests enable row level security;
create policy "reevaluation_requests: quem pediu e o gestor do projeto leem" on public.reevaluation_requests
  for select to authenticated using (requested_by = (select auth.uid()) or private.manages_analysis(analysis_id));
revoke all on public.reevaluation_requests from public, anon, authenticated;
grant select on public.reevaluation_requests to authenticated;  -- escrita só pelas RPCs

create trigger reevaluation_requests_no_delete before delete on public.reevaluation_requests
  for each row execute function private.reject_mutation('Pedidos de reavaliação não são apagados');

-- Pedido do avaliador.
create function public.request_reevaluation(p_analysis_id uuid, p_reason text, p_device text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_a  record;
  v_id uuid;
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;
  select a.id, a.status, a.image_id, i.status as image_status, i.project_id into v_a
  from public.analyses a join public.images i on i.id = a.image_id
  where a.id = p_analysis_id and a.evaluator_id = auth.uid() and private.has_role('avaliador')
    and private.is_member(i.project_id, auth.uid(), 'avaliador');
  if not found then
    perform private.write_audit('ACESSO_NEGADO', 'security', 'analysis', p_analysis_id,
      p_details => jsonb_build_object('rpc', 'request_reevaluation'), p_device => p_device);
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception 'O pedido exige um motivo (mínimo de 10 caracteres).' using errcode = '22023';
  end if;
  if v_a.status <> 'finalizada' then
    raise exception 'Só análise finalizada pode ser reavaliada.' using errcode = 'PT409';
  end if;
  if v_a.image_status in ('validada', 'concluida') then
    raise exception 'A imagem já tem resultado validado: a análise não reabre.' using errcode = 'PT409';
  end if;
  if exists (select 1 from public.reevaluation_requests r where r.analysis_id = p_analysis_id and r.status = 'pendente') then
    raise exception 'Já existe um pedido de reavaliação pendente para esta análise.' using errcode = 'PT409';
  end if;

  insert into public.reevaluation_requests (analysis_id, requested_by, reason)
  values (p_analysis_id, auth.uid(), btrim(p_reason))
  returning id into v_id;
  perform private.write_audit('REAVALIACAO_PEDIDA', 'annotation', 'analysis', p_analysis_id,
    p_project_id => v_a.project_id, p_image_id => v_a.image_id,
    p_details => jsonb_build_object('motivo', left(btrim(p_reason), 300)), p_device => p_device);
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- Decisão do gestor do projeto.
create function public.decide_reevaluation(p_request_id uuid, p_approve boolean, p_note text default null,
                                           p_device text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_r   record;
  v_v   public.analysis_versions;
  v_num integer;
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;
  select r.id, r.status, r.analysis_id, a.status as analysis_status, a.current_version, a.image_id,
         i.status as image_status, i.project_id
    into v_r
  from public.reevaluation_requests r
  join public.analyses a on a.id = r.analysis_id
  join public.images i   on i.id = a.image_id
  where r.id = p_request_id
  for update of r, a, i;
  if not found or not private.manages_project(v_r.project_id) then
    perform private.write_audit('ACESSO_NEGADO', 'security', 'reevaluation_request', p_request_id,
      p_details => jsonb_build_object('rpc', 'decide_reevaluation'), p_device => p_device);
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  if v_r.status <> 'pendente' then
    raise exception 'Este pedido já foi decidido.' using errcode = 'PT409';
  end if;

  if not p_approve then
    if char_length(btrim(coalesce(p_note, ''))) < 10 then
      raise exception 'Recusar exige justificativa (mínimo de 10 caracteres).' using errcode = '22023';
    end if;
    update public.reevaluation_requests
      set status = 'recusado', decided_by = auth.uid(), decided_at = now(), decision_note = btrim(p_note)
    where id = p_request_id;
    perform private.write_audit('REAVALIACAO_RECUSADA', 'annotation', 'analysis', v_r.analysis_id,
      p_project_id => v_r.project_id, p_image_id => v_r.image_id,
      p_details => jsonb_build_object('justificativa', left(btrim(p_note), 300)), p_device => p_device);
    return jsonb_build_object('ok', true, 'status', 'recusado');
  end if;

  if v_r.image_status in ('validada', 'concluida') then
    raise exception 'A imagem já tem resultado validado: a análise não reabre.' using errcode = 'PT409';
  end if;
  if v_r.analysis_status <> 'finalizada' then
    raise exception 'A análise não está finalizada.' using errcode = 'PT409';
  end if;

  -- Versão de reabertura: cópia da finalizada, em nome de quem reabriu.
  select * into v_v from public.analysis_versions
  where analysis_id = v_r.analysis_id and version_number = v_r.current_version;
  v_num := v_r.current_version + 1;
  insert into public.analysis_versions
    (analysis_id, version_number, image_version_id, author_id, kind, marks, observation, class_counts,
     restored_from_version, device, content_sha256)
  values
    (v_r.analysis_id, v_num, v_v.image_version_id, auth.uid(), 'reabertura', v_v.marks, v_v.observation,
     v_v.class_counts, v_v.version_number, private.device_label(p_device), '');

  perform set_config('ki67.allow_reopen', 'on', true);  -- guard_analysis_update: reabertura aprovada
  update public.analyses
    set status = 'em_andamento', current_version = v_num, finalized_at = null, last_saved_at = now()
  where id = v_r.analysis_id;
  perform set_config('ki67.allow_reopen', 'off', true);

  -- RN-05: análise reaberta conta como não finalizada.
  update public.images set status = 'aguardando_analises'
  where id = v_r.image_id and status = 'pronta_para_validacao';

  update public.reevaluation_requests
    set status = 'aprovado', decided_by = auth.uid(), decided_at = now(),
        decision_note = nullif(btrim(coalesce(p_note, '')), ''), reopened_version = v_num
  where id = p_request_id;
  perform private.write_audit('REAVALIACAO_APROVADA', 'annotation', 'analysis', v_r.analysis_id,
    p_project_id => v_r.project_id, p_image_id => v_r.image_id,
    p_details => jsonb_build_object('versao_reabertura', v_num, 'versao_finalizada', v_r.current_version),
    p_device => p_device);
  return jsonb_build_object('ok', true, 'status', 'aprovado', 'version_number', v_num);
end $$;

revoke execute on function public.request_reevaluation(uuid, text, text) from public, anon;
revoke execute on function public.decide_reevaluation(uuid, boolean, text, text) from public, anon;
grant execute on function public.request_reevaluation(uuid, text, text) to authenticated;
grant execute on function public.decide_reevaluation(uuid, boolean, text, text) to authenticated;

-- "Foi reavaliada": tem pedido aprovado. As views ganham a coluna.
create or replace view public.v_my_analyses with (security_invoker = true) as
select a.id as analysis_id, a.image_id, a.status, a.blind_code, a.current_version,
       a.assigned_at, a.started_at, a.last_saved_at, a.finalized_at,
       i.code as image_code, i.organ, i.optical_magnification,
       b.id as batch_id, b.code as batch_code, b.name as batch_name,
       p.id as project_id, p.name as project_name,
       v.class_counts,
       exists (select 1 from public.reevaluation_requests r where r.analysis_id = a.id and r.status = 'aprovado') as reevaluated
from public.analyses a
join public.images i   on i.id = a.image_id
join public.batches b  on b.id = i.batch_id
join public.projects p on p.id = i.project_id
left join public.analysis_versions v on v.analysis_id = a.id and v.version_number = a.current_version
where a.evaluator_id = auth.uid();

create or replace view public.v_project_analyses with (security_invoker = true) as
select a.id as analysis_id, a.image_id, a.evaluator_id, a.blind_code, a.status, a.current_version,
       a.assigned_at, a.last_saved_at, a.finalized_at,
       i.code as image_code, i.batch_id, i.project_id,
       v.marks, v.observation, v.class_counts, v.content_sha256,
       exists (select 1 from public.reevaluation_requests r where r.analysis_id = a.id and r.status = 'aprovado') as reevaluated
from public.analyses a
join public.images i on i.id = a.image_id
left join public.analysis_versions v on v.analysis_id = a.id and v.version_number = a.current_version;
