-- R-09 + R-24 (parte 1): o sistema passa a ser genérico (Segmenta Studio).
--
-- O Ki-67 era um projeto, não a aplicação. Saem do banco o índice (Ki-67), o ICC, a
-- divergência e a concordância espacial; cada versão de análise e cada resultado
-- validado passam a guardar a contagem de CADA classe do projeto (class_counts),
-- calculada pelo servidor a partir das marcações. As classes perdem o "papel no índice".
--
-- Decisão do grupo (30/11/2026): os dados atuais são só de teste, então as colunas do
-- índice são removidas. As versões e resultados já gravados recebem class_counts a partir
-- das marcações, mas o hash de conteúdo deles foi calculado com os campos antigos: no
-- deploy, limpe os dados de teste (supabase/reset_dados_teste.sql) junto com esta migração.
-- O log de auditoria antigo não muda (é encadeado e imutável).

-- 1. Quem depende das colunas que saem.
drop view public.v_my_analyses;
drop view public.v_project_analyses;
drop function public.submit_validation(uuid, public.validation_kind, text, text, jsonb, numeric, jsonb, text);
drop function public.validation_queue(boolean);
drop function private.count_marks(uuid, jsonb);
drop function private.ki67_index(integer, integer);

-- 2. Classes sem papel em índice.
create or replace function private.guard_label() returns trigger
language plpgsql as $$
begin
  if new.project_id <> old.project_id or new.key <> old.key then
    perform private.forbid('Projeto e chave de uma classe são imutáveis (desative e crie outra).');
  end if;
  return new;
end $$;

alter table public.labels drop column index_role;
drop type public.label_index_role;

create or replace function private.seed_project_labels() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Duas classes iniciais; o projeto cria, renomeia, recolore e desativa as suas (R-24).
  insert into public.labels (project_id, key, name, color, symbol, sort_order) values
    (new.id, 'reagente',     'Reagente (DAB)',              '#8e4d2d', 'circulo', 1),
    (new.id, 'nao_reagente', 'Não reagente (Hematoxilina)', '#0284c7', 'anel',    2);
  return new;
end $$;

-- 3. Contagem por classe: valida as marcações e devolve {"chave_da_classe": quantidade}.
--    O servidor recalcula sempre: nunca confia nos totais enviados pelo app.
create function private.count_marks(p_project_id uuid, p_marks jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_bad text;
begin
  if p_marks is null or jsonb_typeof(p_marks) <> 'array' then
    raise exception 'As marcações devem ser um array JSON.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_marks) > 20000 then
    raise exception 'Limite de 20.000 marcações por versão excedido.' using errcode = '22023';
  end if;

  select coalesce(m ->> 'id', '(sem id)') into v_bad
  from jsonb_array_elements(p_marks) m
  where jsonb_typeof(m) <> 'object'
     or coalesce(m ->> 'id', '') = ''
     or coalesce(m ->> 'type', '') not in ('point', 'box', 'polygon')
     or not exists (select 1 from public.labels l
                    where l.project_id = p_project_id and l.key = m ->> 'label')
  limit 1;
  if found then
    raise exception 'Marcação inválida (id %): tipo ou classe que não é do projeto.', v_bad using errcode = '22023';
  end if;

  return coalesce((select jsonb_object_agg(s.k, s.n)
                   from (select m ->> 'label' as k, count(*) as n
                         from jsonb_array_elements(p_marks) m group by 1) s), '{}'::jsonb);
end $$;

-- 4. Versões: contagem por classe no lugar do índice.
alter table public.analysis_versions
  add column class_counts jsonb not null default '{}' check (jsonb_typeof(class_counts) = 'object');
alter table public.analysis_versions disable trigger analysis_versions_worm;
update public.analysis_versions set class_counts = coalesce(
  (select jsonb_object_agg(s.k, s.n) from (select m ->> 'label' as k, count(*) as n
                                          from jsonb_array_elements(marks) m group by 1) s), '{}'::jsonb);
alter table public.analysis_versions enable trigger analysis_versions_worm;
alter table public.analysis_versions drop column ki67_index,
                                     drop column reagents_count,
                                     drop column non_reagents_count;

create or replace function private.seal_analysis_version() returns trigger
language plpgsql as $$
begin
  new.created_at     := clock_timestamp();
  new.content_sha256 := private.sha256_hex(concat_ws('|',
    new.analysis_id, new.version_number, new.image_version_id, new.author_id, new.kind,
    new.marks::text, new.observation, new.class_counts::text,
    coalesce(new.restored_from_version::text, ''), new.device,
    to_char(new.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')));
  return new;
end $$;

-- 5. Resultado validado: contagem por classe, sem índice nem métricas.
alter table public.consensus_results
  add column class_counts jsonb not null default '{}' check (jsonb_typeof(class_counts) = 'object');
alter table public.consensus_results disable trigger consensus_worm;
update public.consensus_results c set class_counts = coalesce(
  case when c.consensus_marks is not null then
    (select jsonb_object_agg(s.k, s.n) from (select m ->> 'label' as k, count(*) as n
                                            from jsonb_array_elements(c.consensus_marks) m group by 1) s)
  else (select v.class_counts from public.analysis_versions v where v.id = c.adopted_version_id) end, '{}'::jsonb);
alter table public.consensus_results enable trigger consensus_worm;
alter table public.consensus_results drop column consensus_ki67,
                                     drop column icc_score,
                                     drop column divergence_delta_pp,
                                     drop column spatial_agreement_pct,
                                     drop column agreement_metrics,
                                     drop column reagents_count,
                                     drop column non_reagents_count;

create or replace function private.seal_consensus() returns trigger
language plpgsql as $$
begin
  new.frozen_at      := clock_timestamp();
  new.content_sha256 := private.sha256_hex(concat_ws('|',
    new.image_id, new.validator_id, new.kind, coalesce(new.adopted_analysis_id::text, ''),
    coalesce(new.adopted_version_id::text, ''), coalesce(new.consensus_marks::text, ''),
    new.class_counts::text, new.justification,
    to_char(new.frozen_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')));
  return new;
end $$;

-- 6. Abrir, salvar e comparar: as mesmas funções, com a contagem por classe.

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
                                                            'symbol', l.symbol)
                                         order by l.sort_order), '[]'::jsonb)
               from public.labels l where l.project_id = v_a.project_id and l.is_active),
    'latest_version', case when v_latest.version_number is null then null else jsonb_build_object(
      'version_number', v_latest.version_number, 'kind', v_latest.kind, 'marks', v_latest.marks,
      'observation', v_latest.observation, 'class_counts', v_latest.class_counts,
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
  v_counts  jsonb;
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

  v_counts := private.count_marks(v_a.project_id, p_marks);  -- contagem de cada classe
  v_number := v_a.current_version + 1;

  insert into public.analysis_versions
    (analysis_id, version_number, image_version_id, author_id, kind, marks, observation,
     class_counts, restored_from_version, device, content_sha256)
  values
    (v_a.id, v_number, v_a.image_version_id, auth.uid(), p_kind, p_marks, coalesce(p_observation, ''),
     v_counts, p_restored_from, private.device_label(p_device), '');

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

  return jsonb_build_object('ok', true, 'version_number', v_number, 'class_counts', v_counts, 'saved_at', v_now);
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
                                                            'symbol', l.symbol)
                                         order by l.sort_order), '[]'::jsonb)
               from public.labels l where l.project_id = v_img.project_id),
    'analyses', v_analyses,
    'result',   v_result);
end $$;

-- 7. Fila do validador, sem índices.
create function public.validation_queue(p_include_validated boolean default false)
returns table (
  image_id              uuid,
  image_code            text,
  status                public.image_status,
  batch_id              uuid,
  batch_name            text,
  project_id            uuid,
  project_name          text,
  organ                 text,
  optical_magnification text,
  evaluators_per_image  smallint,
  finalized_count       bigint,
  ready_since           timestamptz,
  image_version_id      uuid,
  width_px              integer,
  height_px             integer
)
language sql stable security definer set search_path = '' as $$
  select i.id, i.code, i.status, b.id, b.name, p.id, p.name, i.organ, i.optical_magnification,
         b.evaluators_per_image,
         (select count(*) from public.analyses a where a.image_id = i.id and a.status = 'finalizada'),
         i.status_changed_at,
         v.id, v.width_px, v.height_px
  from public.images i
  join public.batches b  on b.id = i.batch_id
  join public.projects p on p.id = i.project_id
  left join public.image_versions v on v.id = private.latest_image_version(i.id)
  where (i.status = 'pronta_para_validacao' or (p_include_validated and i.status = 'validada'))
    and (private.can_validate_image(i.id) or private.manages_project(i.project_id))
  order by i.status_changed_at
$$;

-- 8. Fechamento só com contagens (R-09): adota uma análise que conta (R-27) ou grava o
--    consenso a partir das marcações de consenso.
create function public.submit_validation(
  p_image_id           uuid,
  p_kind               public.validation_kind,
  p_justification      text,
  p_adopted_blind_code text  default null,
  p_consensus_marks    jsonb default null,
  p_device             text  default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_img              record;
  v_adopted_analysis uuid;
  v_adopted_version  uuid;
  v_adopted_code     char(1);
  v_counts           jsonb;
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

  if p_kind = 'escolha' then
    select a.id, av.id, a.blind_code, av.class_counts
      into v_adopted_analysis, v_adopted_version, v_adopted_code, v_counts
    from public.analyses a
    join public.analysis_versions av on av.analysis_id = a.id and av.version_number = a.current_version
    where a.image_id = p_image_id and a.status = 'finalizada' and a.blind_code = upper(btrim(p_adopted_blind_code))
      and not private.analysis_excluded(a.id);  -- R-27: análise excluída pela gestão não é adotada
    if not found then
      raise exception 'Análise % não encontrada nesta imagem ou excluída do resultado pela gestão.', p_adopted_blind_code using errcode = '22023';
    end if;
  else
    if p_consensus_marks is null then
      raise exception 'O consenso exige as marcações de consenso.' using errcode = '22023';
    end if;
    v_counts := private.count_marks(v_img.project_id, p_consensus_marks);
  end if;

  insert into public.consensus_results
    (image_id, validator_id, kind, adopted_analysis_id, adopted_version_id, adopted_blind_code, consensus_marks,
     class_counts, justification, device, content_sha256)
  values
    (p_image_id, auth.uid(), p_kind, v_adopted_analysis, v_adopted_version, v_adopted_code,
     case when p_kind = 'consenso' then p_consensus_marks end,
     v_counts, btrim(p_justification), private.device_label(p_device), '')
  returning * into v_row;

  update public.images set status = 'validada' where id = p_image_id;

  perform private.write_audit('VALIDACAO_REGISTRADA', 'validation', 'consensus_result', v_row.id,
    p_image_id => p_image_id,
    p_details => jsonb_build_object('tipo', p_kind, 'analise_adotada', v_row.adopted_blind_code,
                                    'contagens', v_counts, 'content_sha256', v_row.content_sha256),
    p_device => p_device);

  return jsonb_build_object('ok', true, 'id', v_row.id, 'class_counts', v_row.class_counts,
                            'content_sha256', v_row.content_sha256, 'frozen_at', v_row.frozen_at);
end $$;

-- 9. Views com a contagem por classe.
create view public.v_my_analyses with (security_invoker = true) as
select a.id as analysis_id, a.image_id, a.status, a.blind_code, a.current_version,
       a.assigned_at, a.started_at, a.last_saved_at, a.finalized_at,
       i.code as image_code, i.organ, i.optical_magnification,
       b.id as batch_id, b.code as batch_code, b.name as batch_name,
       p.id as project_id, p.name as project_name,
       v.class_counts
from public.analyses a
join public.images i   on i.id = a.image_id
join public.batches b  on b.id = i.batch_id
join public.projects p on p.id = i.project_id
left join public.analysis_versions v on v.analysis_id = a.id and v.version_number = a.current_version
where a.evaluator_id = auth.uid();

create view public.v_project_analyses with (security_invoker = true) as
select a.id as analysis_id, a.image_id, a.evaluator_id, a.blind_code, a.status, a.current_version,
       a.assigned_at, a.last_saved_at, a.finalized_at,
       i.code as image_code, i.batch_id, i.project_id,
       v.marks, v.observation, v.class_counts, v.content_sha256
from public.analyses a
join public.images i on i.id = a.image_id
left join public.analysis_versions v on v.analysis_id = a.id and v.version_number = a.current_version;

-- 10. Permissões.
revoke all on public.v_my_analyses, public.v_project_analyses from public, anon;
grant select on public.v_my_analyses, public.v_project_analyses to authenticated;
revoke execute on function public.validation_queue(boolean) from public, anon;
revoke execute on function public.submit_validation(uuid, public.validation_kind, text, text, jsonb, text) from public, anon;
grant execute on function public.validation_queue(boolean) to authenticated;
grant execute on function public.submit_validation(uuid, public.validation_kind, text, text, jsonb, text) to authenticated;
revoke execute on function private.count_marks(uuid, jsonb) from public, anon, authenticated;
