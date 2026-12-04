-- Projetos com as imagens no Google Drive de quem cria, e cadastro aberto.
--
-- Qualquer pessoa cria a conta (Edge Function auth-signup, com self_signup = true e os
-- papéis gestor, avaliador e validador), monta projetos cujas imagens ficam numa pasta
-- pública do Google Drive dela e convida a equipe pelo e-mail. A imagem do Drive é uma
-- image_version comum com storage_key 'drive:<lote>:<arquivo>': o editor, as versões,
-- a validação e o consenso não mudam. As anotações continuam no banco.
--
-- Privacidade: com o cadastro aberto, quem se cadastrou sozinho não vê a lista de
-- usuários (convida pelo e-mail exato) e não aparece na lista de candidatos dos outros.

-- 1. Colunas ------------------------------------------------------------------------------

alter table public.profiles add column self_signup boolean not null default false;
comment on column public.profiles.self_signup is 'Conta criada pela própria pessoa (cadastro aberto). Só o backend define.';

alter table public.projects add column storage text not null default 'r2'
  check (storage in ('r2', 'drive'));
comment on column public.projects.storage is 'Onde ficam as imagens: r2 (bucket do Segmenta) ou drive (pasta pública do Google Drive do gestor).';

alter table public.batches add column drive_folder_id text
  check (drive_folder_id is null or drive_folder_id ~ '^[A-Za-z0-9_-]{10,200}$');
comment on column public.batches.drive_folder_id is 'Pasta pública do Google Drive com as imagens do lote (projetos drive).';

-- A mesma foto pode estar no Drive de duas pessoas: o SHA-256 é único só no R2.
alter table public.image_versions drop constraint image_versions_sha256_key;
create unique index image_versions_sha256_r2 on public.image_versions (sha256) where storage_key not like 'drive:%';
create index image_versions_sha256 on public.image_versions (sha256);

-- O perfil novo guarda o self_signup vindo do app_metadata (só o backend escreve ali).
create or replace function private.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_roles   public.app_role[] := '{}';
  v_creator uuid;
begin
  begin
    select coalesce(array_agg(distinct r::public.app_role), '{}') into v_roles
    from jsonb_array_elements_text(coalesce(new.raw_app_meta_data -> 'roles', '[]'::jsonb)) r;
  exception when others then
    v_roles := '{}';
  end;
  begin
    v_creator := nullif(new.raw_app_meta_data ->> 'created_by', '')::uuid;
    if not exists (select 1 from public.profiles p where p.id = v_creator) then v_creator := null; end if;
  exception when others then
    v_creator := null;
  end;

  insert into public.profiles (id, name, email, roles, institution, created_by, self_signup)
  values (new.id,
          coalesce(nullif(btrim(new.raw_user_meta_data ->> 'name'), ''), lower(new.email)),
          lower(new.email),
          v_roles,
          nullif(btrim(new.raw_user_meta_data ->> 'institution'), ''),
          v_creator,
          coalesce((new.raw_app_meta_data ->> 'self_signup')::boolean, false));
  return new;
end $$;

-- self_signup não muda depois (nem pelo próprio usuário).
create or replace function private.guard_self_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.self_signup is distinct from old.self_signup and not private.is_backend() then
    perform private.forbid('O tipo de conta não muda.');
  end if;
  return new;
end $$;
create trigger profiles_guard_self_signup before update on public.profiles
  for each row execute function private.guard_self_signup();

-- O armazenamento do projeto e a pasta do lote: definidos na criação, depois fixos.
create or replace function private.guard_storage() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'projects' and new.storage is distinct from old.storage then
    perform private.forbid('O armazenamento do projeto não muda.');
  end if;
  if tg_table_name = 'batches' and new.drive_folder_id is distinct from old.drive_folder_id
     and exists (select 1 from public.images i where i.batch_id = new.id) then
    perform private.forbid('A pasta do Drive não muda depois que o lote tem imagens.');
  end if;
  return new;
end $$;
create trigger projects_guard_storage before update on public.projects
  for each row execute function private.guard_storage();
create trigger batches_guard_storage before update on public.batches
  for each row execute function private.guard_storage();

-- 2. Sessão: o app precisa saber se a conta é de cadastro aberto ---------------------------

create or replace function public.my_session() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_profile public.profiles;
begin
  if auth.uid() is null then
    return jsonb_build_object('authenticated', false);
  end if;
  select * into v_profile from public.profiles p where p.id = auth.uid();
  if not found then
    return jsonb_build_object('authenticated', true, 'has_profile', false);
  end if;
  return jsonb_build_object(
    'authenticated',       true,
    'has_profile',         true,
    'user_id',             v_profile.id,
    'name',                v_profile.name,
    'email',               v_profile.email,
    'roles',               to_jsonb(v_profile.roles),
    'is_active',           v_profile.is_active,
    'institution',         v_profile.institution,
    'avatar_url',          v_profile.avatar_url,
    'last_login_at',       v_profile.last_login_at,
    'two_factor_required', (select s.require_two_factor from private.app_settings s),
    'two_factor_verified', private.two_factor_ok(),
    'must_change_password', v_profile.must_change_password,
    'self_signup',         v_profile.self_signup);
end $$;

-- 3. Privacidade com o cadastro aberto ----------------------------------------------------

create or replace function private.is_self_signup() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.self_signup from public.profiles p where p.id = auth.uid()), false)
$$;
revoke execute on function private.is_self_signup() from public, anon;
grant execute on function private.is_self_signup() to authenticated;

-- O gestor "institucional" (criado pelo Admin) continua vendo os avaliadores institucionais.
-- Contas de cadastro aberto não veem a lista nem aparecem nela.
drop policy "profiles: gestor lê avaliadores e sua equipe" on public.profiles;
create policy "profiles: gestor lê avaliadores e sua equipe" on public.profiles
  for select to authenticated using (
    ((select private.has_role('gestor')) and not (select private.is_self_signup())
      and 'avaliador' = any (roles) and not self_signup)
    or private.works_in_my_projects(id));

create or replace function public.team_candidates()
returns table (id uuid, name text, email text, roles public.app_role[])
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_role('gestor') then
    perform private.forbid('Só o gestor monta a equipe do projeto.');
  end if;
  if private.is_self_signup() then
    return;  -- convida pelo e-mail (add_project_member_by_email)
  end if;
  return query
    select p.id, p.name, p.email,
           array(select r from unnest(p.roles) r where r in ('avaliador', 'validador') order by r)
    from public.profiles p
    where p.is_active and not p.self_signup
      and p.roles && array['avaliador', 'validador']::public.app_role[]
    order by p.name;
end $$;

-- O validador lia as classes de todos os projetos; agora só dos projetos em que valida.
drop policy "labels: leitura por quem participa do projeto" on public.labels;
create policy "labels: leitura por quem participa do projeto" on public.labels
  for select to authenticated using (
    private.can_see_project(project_id)
    or private.is_member(project_id, (select auth.uid()), 'validador'));

-- 4. Projetos e lotes do Drive ------------------------------------------------------------

create or replace function public.create_drive_project(p_name text, p_description text default '',
                                                       p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id   uuid;
  v_code text;
  v_name text := btrim(coalesce(p_name, ''));
begin
  if auth.uid() is null or not private.has_role('gestor') then
    perform private.forbid('Entre com a sua conta para criar projetos.');
  end if;
  if length(v_name) < 3 or length(v_name) > 120 then
    raise exception 'O nome do projeto precisa ter de 3 a 120 caracteres.' using errcode = '22023';
  end if;
  if p_request_id is not null then
    select p.id, p.code into v_id, v_code from public.projects p where p.request_id = p_request_id;
    if found then
      return jsonb_build_object('ok', true, 'project_id', v_id, 'code', v_code, 'repeated', true);
    end if;
  end if;
  if private.is_self_signup()
     and (select count(*) from public.projects p where p.manager_id = auth.uid()) >= 20 then
    raise exception 'Limite de 20 projetos por conta.' using errcode = '23514';
  end if;

  loop
    v_code := 'DRV-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
    exit when not exists (select 1 from public.projects p where p.code = v_code);
  end loop;

  insert into public.projects (code, name, description, manager_id, status, request_id, storage)
  values (v_code, v_name, left(btrim(coalesce(p_description, '')), 2000), auth.uid(), 'ativo', p_request_id, 'drive')
  returning id into v_id;

  -- a auditoria PROJETO_CRIADO vem do gatilho da tabela
  return jsonb_build_object('ok', true, 'project_id', v_id, 'code', v_code, 'repeated', false);
end $$;

create or replace function public.create_drive_batch(p_project_id uuid, p_name text, p_folder_id text,
                                                     p_evaluators_per_image integer default 3,
                                                     p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id   uuid;
  v_code text;
  v_n    integer;
begin
  if not private.manages_project(p_project_id)
     or not exists (select 1 from public.projects p where p.id = p_project_id and p.storage = 'drive') then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  if coalesce(p_folder_id, '') !~ '^[A-Za-z0-9_-]{10,200}$' then
    raise exception 'Link da pasta do Drive inválido.' using errcode = '22023';
  end if;
  if p_request_id is not null then
    select b.id, b.code into v_id, v_code from public.batches b where b.request_id = p_request_id;
    if found then
      return jsonb_build_object('ok', true, 'batch_id', v_id, 'code', v_code, 'repeated', true);
    end if;
  end if;

  perform 1 from public.projects p where p.id = p_project_id for update;  -- serializa a numeração
  select coalesce(max(substring(b.code from '^LT([0-9]+)$')::integer), 0) + 1 into v_n
  from public.batches b where b.project_id = p_project_id;
  v_code := 'LT' || lpad(v_n::text, 2, '0');

  insert into public.batches (project_id, code, name, description, evaluators_per_image, request_id, drive_folder_id)
  values (p_project_id, v_code, coalesce(nullif(btrim(p_name), ''), v_code), '',
          greatest(1, least(26, coalesce(p_evaluators_per_image, 3))), p_request_id, p_folder_id)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'batch_id', v_id, 'code', v_code, 'repeated', false);
end $$;

-- Registra uma imagem do Drive. Só o backend (Edge Function drive-sync) chama, depois de
-- listar a pasta pública com a chave da API do Google.
create or replace function public.register_drive_image(
  p_user_id    uuid,
  p_batch_id   uuid,
  p_file_id    text,
  p_sha256     text,
  p_mime_type  text,
  p_size_bytes bigint,
  p_width_px   integer,
  p_height_px  integer,
  p_device     text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_batch    record;
  v_sha      text := lower(btrim(coalesce(p_sha256, '')));
  v_key      text;
  v_reason   text;
  v_seq      integer;
  v_code     text;
  v_image_id uuid;
  v_ver_id   uuid;
begin
  if not private.is_backend() then
    perform private.forbid('Somente o backend registra imagens do Drive.');
  end if;

  select b.id, b.code, b.project_id, p.status as project_status into v_batch
  from public.batches b join public.projects p on p.id = b.project_id
  where b.id = p_batch_id and p.storage = 'drive'
    and p.manager_id = p_user_id
    and exists (select 1 from public.profiles u
                where u.id = p_user_id and u.is_active and 'gestor' = any (u.roles))
  for update of b;
  if not found then
    return jsonb_build_object('ok', false, 'status', 'rejected', 'reason', 'NOT_FOUND');
  end if;

  v_key := 'drive:' || v_batch.id || ':' || coalesce(p_file_id, '');
  v_reason := case
    when v_batch.project_status <> 'ativo'                              then 'O projeto não está ativo.'
    when coalesce(p_file_id, '') !~ '^[A-Za-z0-9_-]{10,200}$'           then 'Arquivo do Drive inválido.'
    when v_sha !~ '^[0-9a-f]{64}$'                                      then 'Hash SHA-256 inválido.'
    when p_mime_type not in ('image/jpeg', 'image/png')                 then 'Formato não aceito (use JPG ou PNG).'
    when coalesce(p_size_bytes, 0) <= 0                                 then 'Arquivo vazio.'
    when p_size_bytes > (select s.max_upload_bytes from private.app_settings s) then 'Arquivo acima de 50 MB.'
    when coalesce(p_width_px, 0) <= 0 or coalesce(p_height_px, 0) <= 0 then 'Dimensões da imagem inválidas.'
  end;
  if v_reason is not null then
    return jsonb_build_object('ok', false, 'status', 'rejected', 'reason', v_reason);
  end if;

  if exists (select 1 from public.image_versions v where v.storage_key = v_key) then
    return jsonb_build_object('ok', true, 'status', 'already');
  end if;
  if exists (select 1 from public.image_versions v join public.images i on i.id = v.image_id
             where v.sha256 = v_sha and i.project_id = v_batch.project_id) then
    return jsonb_build_object('ok', false, 'status', 'duplicate');
  end if;

  select coalesce(max(i.sequence_number), 0) + 1 into v_seq from public.images i where i.batch_id = v_batch.id;
  v_code := v_batch.code || '-' || lpad(v_seq::text, 4, '0');

  insert into public.images (batch_id, project_id, code, sequence_number, uploaded_by)
  values (v_batch.id, v_batch.project_id, v_code, v_seq, p_user_id)
  returning id into v_image_id;

  -- metadata_sanitized = false: o arquivo fica no Drive do gestor, como ele enviou.
  insert into public.image_versions (image_id, version_number, sha256, storage_key, mime_type,
                                     size_bytes, width_px, height_px, metadata_sanitized, uploaded_by)
  values (v_image_id, 1, v_sha, v_key, p_mime_type, p_size_bytes, p_width_px, p_height_px, false, p_user_id)
  returning id into v_ver_id;

  perform private.write_audit('UPLOAD', 'batch', 'image', v_image_id, p_image_id => v_image_id,
    p_details => jsonb_build_object('code', v_code, 'sha256', v_sha, 'size_bytes', p_size_bytes,
                                    'mime_type', p_mime_type, 'origem', 'google_drive'),
    p_device => p_device, p_user_id => p_user_id);
  return jsonb_build_object('ok', true, 'status', 'uploaded', 'image_id', v_image_id,
                            'image_version_id', v_ver_id, 'code', v_code);
end $$;

-- 5. Convite pelo e-mail ------------------------------------------------------------------

create or replace function public.add_project_member_by_email(p_project_id uuid, p_email text,
                                                              p_role public.app_role,
                                                              p_device text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_profile uuid;
begin
  if auth.uid() is null or not private.manages_project(p_project_id) then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  select p.id into v_profile from public.profiles p
  where p.email = lower(btrim(coalesce(p_email, ''))) and p.is_active;
  if v_profile is null then
    return jsonb_build_object('ok', false, 'error', 'NO_ACCOUNT');
  end if;
  return public.add_project_member(p_project_id, v_profile, p_role, p_device);
end $$;

-- 6. Cota do R2 e envio ao R2: as imagens do Drive não entram -----------------------------

create or replace function public.storage_used_bytes()
returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(size_bytes), 0)::bigint from public.image_versions where storage_key not like 'drive:%';
$$;

-- O envio ao R2 confere duplicada só contra o R2.
create or replace function public.register_verified_image(
  p_user_id               uuid,
  p_batch_id              uuid,
  p_sha256                text,
  p_storage_key           text,
  p_mime_type             text,
  p_size_bytes            bigint,
  p_width_px              integer,
  p_height_px             integer,
  p_organ                 text default null,
  p_optical_magnification text default null,
  p_device                text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_batch    record;
  v_sha      text := lower(btrim(coalesce(p_sha256, '')));
  v_ext      text := case p_mime_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
                                      when 'image/tiff' then 'tif' end;
  v_reason   text;
  v_existing record;
  v_seq      integer;
  v_code     text;
  v_image_id uuid;
  v_ver_id   uuid;
begin
  if not private.is_backend() then
    perform private.forbid('Somente o backend registra imagens conferidas.');
  end if;

  select b.id, b.code, b.project_id, p.status as project_status into v_batch
  from public.batches b join public.projects p on p.id = b.project_id
  where b.id = p_batch_id
    and p.manager_id = p_user_id
    and exists (select 1 from public.profiles u
                where u.id = p_user_id and u.is_active and 'gestor' = any (u.roles))
  for update of b;  -- serializa a numeração das imagens do lote

  if not found then
    perform private.write_audit('ACESSO_NEGADO', 'security', 'batch', p_batch_id,
      p_details => jsonb_build_object('rpc', 'register_verified_image'), p_device => p_device, p_user_id => p_user_id);
    return jsonb_build_object('ok', false, 'status', 'rejected', 'reason', 'NOT_FOUND');
  end if;

  v_reason := case
    when v_batch.project_status <> 'ativo'                               then 'O projeto não está ativo.'
    when v_sha !~ '^[0-9a-f]{64}$'                                       then 'Hash SHA-256 inválido.'
    when v_ext is null                                                   then 'Formato não aceito (use JPG, PNG ou TIFF).'
    when coalesce(p_size_bytes, 0) <= 0                                  then 'Arquivo vazio.'
    when p_size_bytes > (select s.max_upload_bytes from private.app_settings s) then 'Arquivo acima de 50 MB.'
    when coalesce(p_width_px, 0) <= 0 or coalesce(p_height_px, 0) <= 0  then 'Dimensões da imagem inválidas.'
    when p_storage_key is distinct from
         'projects/' || v_batch.project_id || '/batches/' || v_batch.id || '/' || v_sha || '.' || v_ext
                                                                         then 'Chave de armazenamento fora do padrão do lote.'
  end;
  if v_reason is not null then
    perform private.write_audit('UPLOAD_RECUSADO', 'batch', 'batch', v_batch.id, p_batch_id => v_batch.id,
      p_details => jsonb_build_object('motivo', v_reason), p_device => p_device, p_user_id => p_user_id);
    return jsonb_build_object('ok', false, 'status', 'rejected', 'reason', v_reason);
  end if;

  select i.code, i.project_id into v_existing
  from public.image_versions v join public.images i on i.id = v.image_id
  where v.sha256 = v_sha and v.storage_key not like 'drive:%';  -- só o R2: o Drive de cada um é à parte
  if found then
    perform private.write_audit('UPLOAD_DUPLICADO', 'batch', 'batch', v_batch.id, p_batch_id => v_batch.id,
      p_details => jsonb_build_object('sha256', v_sha), p_device => p_device, p_user_id => p_user_id);
    return jsonb_build_object('ok', false, 'status', 'duplicate',
      'existing_code', case when v_existing.project_id = v_batch.project_id then v_existing.code end);
  end if;

  select coalesce(max(i.sequence_number), 0) + 1 into v_seq from public.images i where i.batch_id = v_batch.id;
  v_code := v_batch.code || '-' || lpad(v_seq::text, 4, '0');

  insert into public.images (batch_id, project_id, code, sequence_number, organ, optical_magnification, uploaded_by)
  values (v_batch.id, v_batch.project_id, v_code, v_seq,
          nullif(btrim(p_organ), ''), nullif(btrim(p_optical_magnification), ''), p_user_id)
  returning id into v_image_id;

  -- metadata_sanitized = true: o servidor conferiu que o arquivo não tem metadados de texto.
  insert into public.image_versions (image_id, version_number, sha256, storage_key, mime_type,
                                     size_bytes, width_px, height_px, metadata_sanitized, uploaded_by)
  values (v_image_id, 1, v_sha, p_storage_key, p_mime_type,
          p_size_bytes, p_width_px, p_height_px, true, p_user_id)
  returning id into v_ver_id;

  perform private.write_audit('UPLOAD', 'batch', 'image', v_image_id, p_image_id => v_image_id,
    p_details => jsonb_build_object('code', v_code, 'sha256', v_sha, 'size_bytes', p_size_bytes,
                                    'mime_type', p_mime_type, 'metadata_sanitized', true, 'conferido_no_servidor', true),
    p_device => p_device, p_user_id => p_user_id);

  return jsonb_build_object('ok', true, 'status', 'uploaded', 'image_id', v_image_id,
                            'image_version_id', v_ver_id, 'code', v_code);
end $$;

-- 7. Permissões ---------------------------------------------------------------------------

revoke execute on function public.create_drive_project(text, text, uuid) from public, anon;
revoke execute on function public.create_drive_batch(uuid, text, text, integer, uuid) from public, anon;
revoke execute on function public.add_project_member_by_email(uuid, text, public.app_role, text) from public, anon;
revoke execute on function public.register_drive_image(uuid, uuid, text, text, text, bigint, integer, integer, text)
  from public, anon, authenticated;
grant execute on function public.create_drive_project(text, text, uuid) to authenticated;
grant execute on function public.create_drive_batch(uuid, text, text, integer, uuid) to authenticated;
grant execute on function public.add_project_member_by_email(uuid, text, public.app_role, text) to authenticated;
grant execute on function public.register_drive_image(uuid, uuid, text, text, text, bigint, integer, integer, text)
  to service_role;

-- 8. Cadastro aberto: limite por IP ---------------------------------------------------------
-- A Edge Function auth-signup consulta antes de criar a conta e registra depois. O IP vem do
-- cabeçalho repassado pela função (mesma regra do log de login).

create or replace function public.count_recent_signups() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ip text := private.request_ip();
begin
  if not private.is_backend() then
    perform private.forbid('Somente o backend consulta cadastros.');
  end if;
  return jsonb_build_object(
    'ip',  (select count(*) from public.audit_logs l
            where l.action = 'CADASTRO_ABERTO' and l.occurred_at >= now() - interval '1 hour'
              and v_ip is not null and l.ip_address = v_ip),
    'dia', (select count(*) from public.audit_logs l
            where l.action = 'CADASTRO_ABERTO' and l.occurred_at >= now() - interval '1 day'));
end $$;

create or replace function public.log_signup(p_user_id uuid, p_device text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_backend() then
    perform private.forbid('Somente o backend registra cadastros.');
  end if;
  perform private.write_audit('CADASTRO_ABERTO', 'user_management', 'profile', p_user_id,
    p_device => p_device, p_user_id => p_user_id);
end $$;

create index audit_logs_cadastro_idx on public.audit_logs (occurred_at desc) where action = 'CADASTRO_ABERTO';

revoke execute on function public.count_recent_signups() from public, anon, authenticated;
revoke execute on function public.log_signup(uuid, text) from public, anon, authenticated;
grant execute on function public.count_recent_signups() to service_role;
grant execute on function public.log_signup(uuid, text) to service_role;
