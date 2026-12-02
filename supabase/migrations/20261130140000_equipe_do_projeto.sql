-- R-27 (parte 1): equipe do projeto (RN-12, RN-13).
--
-- Só quem está na equipe do projeto recebe imagens dele (avaliador) ou valida imagens
-- dele (validador). Só o gestor do projeto inclui e retira pessoas, pelas RPCs
-- add_project_member e remove_project_member; as duas vão para o log.
--
-- Retirar não apaga nada (a linha ganha removed_at):
--   - o avaliador retirado deixa de ver, abrir e salvar as análises do projeto;
--   - as análises dele continuam para o gestor e, as finalizadas, na comparação;
--   - a análise NÃO finalizada de quem saiu deixa de ocupar vaga (RF-29), e o gestor
--     pode atribuir um substituto. Quem volta para a equipe retoma o acesso.
-- Projetos que já existiam: entram na equipe quem já avaliou ou validou no projeto.

create table public.project_members (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects (id),
  profile_id  uuid not null references public.profiles (id),
  role        public.app_role not null check (role in ('avaliador', 'validador')),
  added_by    uuid references public.profiles (id),
  added_at    timestamptz not null default now(),
  removed_at  timestamptz,
  removed_by  uuid references public.profiles (id)
);
create unique index project_members_ativo_idx on public.project_members (project_id, profile_id, role)
  where removed_at is null;
create index project_members_profile_idx on public.project_members (profile_id) where removed_at is null;

alter table public.project_members enable row level security;
create policy "project_members: admin, gestor do projeto e a própria pessoa leem" on public.project_members
  for select to authenticated using (
    (select private.is_admin()) or private.manages_project(project_id) or profile_id = (select auth.uid()));
revoke all on public.project_members from public, anon, authenticated;
grant select on public.project_members to authenticated;  -- escrita só pelas RPCs

create trigger project_members_no_delete before delete on public.project_members for each row
  execute function private.reject_mutation('A equipe não é apagada: retire a pessoa (removed_at)');
create trigger project_members_no_truncate before truncate on public.project_members for each statement
  execute function private.reject_mutation('TRUNCATE bloqueado');

-- Projetos que já existiam: quem já avaliou ou validou entra na equipe.
insert into public.project_members (project_id, profile_id, role, added_by)
select distinct i.project_id, a.evaluator_id, 'avaliador'::public.app_role, p.manager_id
from public.analyses a join public.images i on i.id = a.image_id join public.projects p on p.id = i.project_id
union
select distinct i.project_id, c.validator_id, 'validador'::public.app_role, p.manager_id
from public.consensus_results c join public.images i on i.id = c.image_id join public.projects p on p.id = i.project_id;

create function private.is_member(p_project_id uuid, p_profile_id uuid, p_role public.app_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.project_members m
                 where m.project_id = p_project_id and m.profile_id = p_profile_id
                   and m.role = p_role and m.removed_at is null)
$$;

-- Regras de acesso do avaliador e do validador passam a exigir a equipe.
create or replace function private.owns_analysis(p_analysis_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_role('avaliador')
     and exists (select 1 from public.analyses a join public.images i on i.id = a.image_id
                 where a.id = p_analysis_id and a.evaluator_id = auth.uid()
                   and private.is_member(i.project_id, auth.uid(), 'avaliador'))
$$;

create or replace function private.evaluates_image(p_image_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_role('avaliador')
     and exists (select 1 from public.analyses a join public.images i on i.id = a.image_id
                 where a.image_id = p_image_id and a.evaluator_id = auth.uid()
                   and private.is_member(i.project_id, auth.uid(), 'avaliador'))
$$;

create or replace function private.evaluates_in_batch(p_batch_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_role('avaliador')
     and exists (select 1 from public.analyses a join public.images i on i.id = a.image_id
                 where i.batch_id = p_batch_id and a.evaluator_id = auth.uid()
                   and private.is_member(i.project_id, auth.uid(), 'avaliador'))
$$;

create or replace function private.evaluates_in_project(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_role('avaliador')
     and private.is_member(p_project_id, auth.uid(), 'avaliador')
     and exists (select 1 from public.analyses a join public.images i on i.id = a.image_id
                 where i.project_id = p_project_id and a.evaluator_id = auth.uid())
$$;

-- RN-05 + RN-08 + RN-12: validador da equipe, imagem pronta/validada que ele não anotou.
create or replace function private.can_validate_image(p_image_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_role('validador')
     and exists (select 1 from public.images i
                 where i.id = p_image_id and i.status in ('pronta_para_validacao', 'validada')
                   and private.is_member(i.project_id, auth.uid(), 'validador'))
     and not exists (select 1 from public.analyses a
                     where a.image_id = p_image_id and a.evaluator_id = auth.uid())
$$;

-- O gestor enxerga o perfil de quem está (ou esteve) na equipe dos projetos dele.
create or replace function private.works_in_my_projects(p_profile_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_role('gestor') and (
    exists (select 1 from public.project_members m join public.projects p on p.id = m.project_id
            where m.profile_id = p_profile_id and p.manager_id = auth.uid())
    or exists (select 1 from public.analyses a join public.images i on i.id = a.image_id
                                            join public.projects p on p.id = i.project_id
               where a.evaluator_id = p_profile_id and p.manager_id = auth.uid())
    or exists (select 1 from public.consensus_results c join public.images i on i.id = c.image_id
                                                       join public.projects p on p.id = i.project_id
               where c.validator_id = p_profile_id and p.manager_id = auth.uid()))
$$;

-- Atribuição: só para a equipe; a análise não finalizada de quem saiu não ocupa vaga.
create or replace function private.guard_analysis_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_image  record;
  v_count  integer;
  v_total  integer;
begin
  select i.id, i.status, i.project_id, b.evaluators_per_image as n, p.manager_id, p.status as project_status
    into v_image
  from public.images i
  join public.batches b  on b.id = i.batch_id
  join public.projects p on p.id = i.project_id
  where i.id = new.image_id
  for update of i;

  if not found then
    raise exception 'Imagem não encontrada.' using errcode = 'PT404';
  end if;
  if v_image.project_status <> 'ativo' then
    raise exception 'O projeto não está ativo.' using errcode = '23514';
  end if;
  if v_image.status in ('pronta_para_validacao', 'validada', 'concluida') then
    raise exception 'A imagem já concluiu a etapa de análise.' using errcode = '23514';
  end if;
  if new.evaluator_id = v_image.manager_id then
    raise exception 'RN-07: o gestor do projeto não pode ser avaliador nele (protocolo duplo-cego).' using errcode = '23514';
  end if;
  if not exists (select 1 from public.profiles pr
                 where pr.id = new.evaluator_id and pr.is_active and 'avaliador' = any (pr.roles)) then
    raise exception 'O usuário atribuído precisa estar ativo e ter o papel Avaliador.' using errcode = '23514';
  end if;
  if not private.is_member(v_image.project_id, new.evaluator_id, 'avaliador') then
    raise exception 'RN-12: o avaliador precisa estar na equipe do projeto para receber imagens.' using errcode = '23514';
  end if;

  -- Vagas (RF-29): finalizadas e as de quem continua na equipe. A não finalizada de quem
  -- saiu fica guardada, mas libera a vaga para um substituto.
  select count(*) filter (where a.status = 'finalizada' or private.is_member(v_image.project_id, a.evaluator_id, 'avaliador')),
         count(*)
    into v_count, v_total
  from public.analyses a where a.image_id = new.image_id;
  if v_count >= v_image.n then
    raise exception 'RF-29: a imagem já tem os % avaliadores definidos para o lote.', v_image.n using errcode = '23514';
  end if;
  if v_total >= 26 then
    raise exception 'Limite de letras cegas da imagem atingido.' using errcode = '23514';
  end if;

  new.blind_code      := chr(65 + v_total);  -- A, B, C... na ordem de atribuição, sem repetir
  new.status          := 'pendente';
  new.current_version := 0;
  new.assigned_by     := coalesce(auth.uid(), new.assigned_by);
  new.assigned_at     := now();
  new.started_at      := null;
  new.last_saved_at   := null;
  new.finalized_at    := null;
  return new;
end $$;

-- Incluir na equipe (só o gestor do projeto).
create function public.add_project_member(p_project_id uuid, p_profile_id uuid, p_role public.app_role,
                                          p_device text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_manager uuid;
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;
  select p.manager_id into v_manager from public.projects p where p.id = p_project_id;
  if v_manager is null or not private.manages_project(p_project_id) then
    perform private.write_audit('ACESSO_NEGADO', 'security', 'project', p_project_id,
      p_details => jsonb_build_object('rpc', 'add_project_member'), p_device => p_device);
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  if p_role not in ('avaliador', 'validador') then
    raise exception 'A equipe tem avaliadores e validadores.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles pr
                 where pr.id = p_profile_id and pr.is_active and p_role = any (pr.roles)) then
    raise exception 'A pessoa precisa estar ativa e ter o papel %.', initcap(p_role::text) using errcode = '23514';
  end if;
  if p_profile_id = v_manager then
    raise exception 'RN-07: o gestor do projeto não entra na equipe dele (protocolo duplo-cego).' using errcode = '23514';
  end if;
  if private.is_member(p_project_id, p_profile_id, p_role) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;

  insert into public.project_members (project_id, profile_id, role, added_by)
  values (p_project_id, p_profile_id, p_role, auth.uid());
  perform private.write_audit('EQUIPE_INCLUSAO', 'batch', 'project', p_project_id, p_project_id => p_project_id,
    p_details => jsonb_build_object('pessoa', p_profile_id, 'papel', p_role), p_device => p_device);
  return jsonb_build_object('ok', true, 'already', false);
end $$;

-- Retirar da equipe (só o gestor do projeto). Nada é apagado.
create function public.remove_project_member(p_project_id uuid, p_profile_id uuid, p_role public.app_role,
                                             p_device text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rows      integer;
  v_suspended integer := 0;
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;
  if not exists (select 1 from public.projects p where p.id = p_project_id) or not private.manages_project(p_project_id) then
    perform private.write_audit('ACESSO_NEGADO', 'security', 'project', p_project_id,
      p_details => jsonb_build_object('rpc', 'remove_project_member'), p_device => p_device);
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;

  update public.project_members set removed_at = now(), removed_by = auth.uid()
  where project_id = p_project_id and profile_id = p_profile_id and role = p_role and removed_at is null;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return jsonb_build_object('ok', true, 'removed', false, 'suspended', 0);
  end if;

  if p_role = 'avaliador' then
    select count(*) into v_suspended
    from public.analyses a join public.images i on i.id = a.image_id
    where i.project_id = p_project_id and a.evaluator_id = p_profile_id and a.status <> 'finalizada';
  end if;
  perform private.write_audit('EQUIPE_RETIRADA', 'batch', 'project', p_project_id, p_project_id => p_project_id,
    p_details => jsonb_build_object('pessoa', p_profile_id, 'papel', p_role, 'analises_suspensas', v_suspended),
    p_device => p_device);
  return jsonb_build_object('ok', true, 'removed', true, 'suspended', v_suspended);
end $$;

revoke execute on function public.add_project_member(uuid, uuid, public.app_role, text) from public, anon;
revoke execute on function public.remove_project_member(uuid, uuid, public.app_role, text) from public, anon;
revoke execute on function private.is_member(uuid, uuid, public.app_role) from public, anon;
grant execute on function public.add_project_member(uuid, uuid, public.app_role, text) to authenticated;
grant execute on function public.remove_project_member(uuid, uuid, public.app_role, text) to authenticated;
grant execute on function private.is_member(uuid, uuid, public.app_role) to authenticated;

-- Abrir, salvar e rascunho: as mesmas funções, agora exigindo a equipe (R-27).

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

  select av.version_number, av.kind, av.marks, av.observation, av.reagents_count, av.non_reagents_count,
         av.ki67_index, av.created_at, av.content_sha256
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
                                                            'symbol', l.symbol, 'index_role', l.index_role)
                                         order by l.sort_order), '[]'::jsonb)
               from public.labels l where l.project_id = v_a.project_id and l.is_active),
    'latest_version', case when v_latest.version_number is null then null else jsonb_build_object(
      'version_number', v_latest.version_number, 'kind', v_latest.kind, 'marks', v_latest.marks,
      'observation', v_latest.observation, 'reagents', v_latest.reagents_count,
      'non_reagents', v_latest.non_reagents_count, 'ki67_index', v_latest.ki67_index,
      'created_at', v_latest.created_at, 'content_sha256', v_latest.content_sha256) end,
    -- RF-18: a mesma pré-anotação para todos, só enquanto não existe versão própria
    'pre_annotation', case when v_a.current_version = 0 then coalesce(v_a.pre_annotation, '[]'::jsonb) end);
end $$;

create or replace function private.append_analysis_version(
  p_analysis_id  uuid,
  p_base_version integer,
  p_kind         public.version_kind,
  p_marks        jsonb,
  p_observation  text,
  p_device       text,
  p_restored_from integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_a       record;
  v_cnt     record;
  v_ki67    numeric;
  v_number  integer;
  v_now     timestamptz := now();
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;

  select a.id, a.image_id, a.status, a.current_version, i.project_id, p.status as project_status,
         private.latest_image_version(i.id) as image_version_id
    into v_a
  from public.analyses a
  join public.images i   on i.id = a.image_id
  join public.projects p on p.id = i.project_id
  where a.id = p_analysis_id and a.evaluator_id = auth.uid() and private.has_role('avaliador')
    and private.is_member(i.project_id, auth.uid(), 'avaliador')  -- R-27: só quem está na equipe
  for update of a;

  if not found then
    perform private.write_audit('ACESSO_NEGADO', 'security', 'analysis', p_analysis_id,
      p_details => jsonb_build_object('rpc', 'save', 'kind', p_kind), p_device => p_device);
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  if v_a.status = 'finalizada' then
    raise exception 'Análise finalizada não aceita novas versões (RF-21).' using errcode = 'PT409';
  end if;
  if v_a.project_status <> 'ativo' then
    raise exception 'O projeto não está ativo.' using errcode = 'PT409';
  end if;
  if p_base_version is distinct from v_a.current_version then
    -- Outro aparelho salvou antes (02-arquitetura.md §6.4): o app decide qual seguir.
    return jsonb_build_object('ok', false, 'error', 'VERSION_CONFLICT', 'current_version', v_a.current_version);
  end if;
  if char_length(coalesce(p_observation, '')) > 2000 then
    raise exception 'A observação tem limite de 2.000 caracteres (RF-20).' using errcode = '22023';
  end if;

  select * into v_cnt from private.count_marks(v_a.project_id, p_marks);
  v_ki67   := private.ki67_index(v_cnt.reagents, v_cnt.non_reagents);
  v_number := v_a.current_version + 1;

  insert into public.analysis_versions
    (analysis_id, version_number, image_version_id, author_id, kind, marks, observation,
     reagents_count, non_reagents_count, ki67_index, restored_from_version, device, content_sha256)
  values
    (v_a.id, v_number, v_a.image_version_id, auth.uid(), p_kind, p_marks, coalesce(p_observation, ''),
     v_cnt.reagents, v_cnt.non_reagents, v_ki67, p_restored_from, private.device_label(p_device), '');

  update public.analyses set
    current_version = v_number,
    status          = case when p_kind = 'finalizacao' then 'finalizada'::public.analysis_status
                           else 'em_andamento'::public.analysis_status end,
    started_at      = coalesce(started_at, v_now),
    last_saved_at   = v_now,
    finalized_at    = case when p_kind = 'finalizacao' then v_now end
  where id = v_a.id;

  perform private.write_audit(
    case p_kind when 'finalizacao' then 'ANALISE_FINALIZADA'
                when 'restauracao' then 'VERSAO_RESTAURADA'
                else 'ANALISE_SALVA' end,
    'annotation', 'analysis', v_a.id, p_image_id => v_a.image_id,
    p_details => jsonb_build_object('versao', v_number, 'tipo', p_kind, 'restaurada_de', p_restored_from),
    p_device => p_device);

  return jsonb_build_object('ok', true, 'version_number', v_number, 'reagents', v_cnt.reagents,
                            'non_reagents', v_cnt.non_reagents, 'ki67_index', v_ki67, 'saved_at', v_now);
end $$;

create or replace function public.save_analysis_draft(
  p_analysis_id  uuid,
  p_base_version integer,
  p_marks        jsonb,
  p_observation  text default '',
  p_device       text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_a   record;
  v_now timestamptz := now();
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;
  select a.id, a.status, p.status as project_status into v_a
  from public.analyses a
  join public.images i   on i.id = a.image_id
  join public.projects p on p.id = i.project_id
  where a.id = p_analysis_id and a.evaluator_id = auth.uid() and private.has_role('avaliador')
    and private.is_member(i.project_id, auth.uid(), 'avaliador');  -- R-27
  if not found then
    -- Sem log de propósito: o rascunho é gravado a cada poucos segundos.
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  if v_a.status = 'finalizada' then
    raise exception 'Análise finalizada não aceita rascunho.' using errcode = 'PT409';
  end if;
  if v_a.project_status <> 'ativo' then
    raise exception 'O projeto não está ativo.' using errcode = 'PT409';
  end if;
  if jsonb_typeof(p_marks) is distinct from 'array' then
    raise exception 'As marcações precisam ser uma lista.' using errcode = '22023';
  end if;
  if octet_length(p_marks::text) > 5 * 1024 * 1024 then
    raise exception 'Rascunho grande demais.' using errcode = '22023';
  end if;
  if char_length(coalesce(p_observation, '')) > 2000 then
    raise exception 'A observação tem limite de 2.000 caracteres (RF-20).' using errcode = '22023';
  end if;

  insert into private.analysis_drafts (analysis_id, base_version, marks, observation, device, updated_at)
  values (v_a.id, coalesce(p_base_version, 0), p_marks, coalesce(p_observation, ''), private.device_label(p_device), v_now)
  on conflict (analysis_id) do update
    set base_version = excluded.base_version, marks = excluded.marks, observation = excluded.observation,
        device = excluded.device, updated_at = excluded.updated_at;
  return jsonb_build_object('ok', true, 'saved_at', v_now);
end $$;

create or replace function public.get_analysis_draft(p_analysis_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_d private.analysis_drafts;
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;
  if not exists (select 1 from public.analyses a join public.images i on i.id = a.image_id
                 where a.id = p_analysis_id and a.evaluator_id = auth.uid() and private.has_role('avaliador')
                   and private.is_member(i.project_id, auth.uid(), 'avaliador')) then  -- R-27
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  select * into v_d from private.analysis_drafts d where d.analysis_id = p_analysis_id;
  if not found then
    return jsonb_build_object('ok', true, 'draft', null);
  end if;
  return jsonb_build_object('ok', true, 'marks', v_d.marks, 'observation', v_d.observation,
                            'base_version', v_d.base_version, 'updated_at', v_d.updated_at,
                            'draft', true);
end $$;
