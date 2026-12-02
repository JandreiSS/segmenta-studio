-- R-28: rascunho da análise no servidor.
--
-- Antes, o salvamento automático (a cada 5 s) criava uma versão e uma linha no log a
-- cada vez. Agora ele grava só um RASCUNHO: uma linha por análise, sempre sobrescrita,
-- sem versão, sem log e sem mudar o "último salvamento". Versão e log só nascem quando
-- o avaliador salva de propósito, finaliza ou restaura, e qualquer versão nova apaga o
-- rascunho (ele já foi incorporado).
--
-- A tabela fica no schema private: o app só a alcança pelas RPCs, que conferem que quem
-- chama é o avaliador dono da análise (cegamento: nem outro avaliador, nem gestor, nem
-- validador veem o rascunho).

create table private.analysis_drafts (
  analysis_id  uuid primary key references public.analyses (id),
  base_version integer not null check (base_version >= 0),  -- versão em que o rascunho se baseou
  marks        jsonb not null check (jsonb_typeof(marks) = 'array'),
  observation  text not null default '' check (char_length(observation) <= 2000),
  device       text,
  updated_at   timestamptz not null default now()
);
alter table private.analysis_drafts enable row level security;  -- sem políticas: só pelas RPCs
revoke all on private.analysis_drafts from public, anon, authenticated;

-- Grava (ou sobrescreve) o rascunho da própria análise.
create function public.save_analysis_draft(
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
  where a.id = p_analysis_id and a.evaluator_id = auth.uid() and private.has_role('avaliador');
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

-- Lê o rascunho da própria análise (null se não houver).
create function public.get_analysis_draft(p_analysis_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_d private.analysis_drafts;
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;
  if not exists (select 1 from public.analyses a
                 where a.id = p_analysis_id and a.evaluator_id = auth.uid() and private.has_role('avaliador')) then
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

-- Descarta o rascunho da própria análise (o avaliador escolheu ficar com a versão salva).
create function public.discard_analysis_draft(p_analysis_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    perform private.forbid('Sessão obrigatória.');
  end if;
  delete from private.analysis_drafts d
  using public.analyses a
  where d.analysis_id = p_analysis_id and a.id = d.analysis_id and a.evaluator_id = auth.uid();
  return jsonb_build_object('ok', true);
end $$;

-- Toda versão nova (salvar de propósito, finalizar, restaurar) incorpora o trabalho:
-- o rascunho deixa de existir.
create function private.clear_analysis_draft() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.analysis_drafts where analysis_id = new.analysis_id;
  return new;
end $$;

create trigger analysis_versions_clear_draft
  after insert on public.analysis_versions
  for each row execute function private.clear_analysis_draft();

-- O salvamento automático não cria mais versão: só 'manual' passa por aqui, e é o padrão.
create or replace function public.save_analysis_version(
  p_analysis_id  uuid,
  p_base_version integer,
  p_marks        jsonb,
  p_observation  text default '',
  p_device       text default null,
  p_kind         public.version_kind default 'manual'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_kind = 'autosave' then
    raise exception 'O salvamento automático grava o rascunho (save_analysis_draft), não uma versão (R-28).' using errcode = '22023';
  end if;
  if p_kind <> 'manual' then
    raise exception 'Use finalize_analysis ou restore_analysis_version para este tipo de versão.' using errcode = '22023';
  end if;
  return private.append_analysis_version(p_analysis_id, p_base_version, p_kind, p_marks, p_observation, p_device);
end $$;

revoke execute on function public.save_analysis_draft(uuid, integer, jsonb, text, text) from public, anon;
revoke execute on function public.get_analysis_draft(uuid) from public, anon;
revoke execute on function public.discard_analysis_draft(uuid) from public, anon;
revoke execute on function private.clear_analysis_draft() from public, anon, authenticated;
grant execute on function public.save_analysis_draft(uuid, integer, jsonb, text, text) to authenticated;
grant execute on function public.get_analysis_draft(uuid) to authenticated;
grant execute on function public.discard_analysis_draft(uuid) to authenticated;
