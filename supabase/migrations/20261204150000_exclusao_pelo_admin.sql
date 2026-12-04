-- Exclusão pelo admin (decidido em 04/12/2026):
--  - imagem: sai por inteiro (registro, versões, análises, validação, rascunhos); o arquivo
--    no R2 é apagado pela Edge Function admin-delete com as chaves que a função devolve;
--  - usuário: é anonimizado. Nome, e-mail, instituição e foto somem, a conta deixa de
--    entrar, e as análises continuam no estudo como "Usuário removido" (LGPD, art. 18, IV/VI).
-- O log de auditoria é uma cadeia de hashes somente-inclusão: as entradas antigas ficam como
-- estão (RF-38) e cada exclusão entra nele.
--
-- As travas de exclusão (reject_mutation) só cedem a estas funções: elas ligam
-- segmenta.purge na transação e são exclusivas do backend (service_role).

create or replace function private.reject_mutation() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('segmenta.purge', true) = 'on' and private.is_backend() then
    return old;
  end if;
  raise exception '% (operação % em %)', coalesce(tg_argv[0], 'Operação não permitida'), tg_op, tg_table_name
    using errcode = '42501';
end $$;

-- O log guarda o id da imagem excluída como histórico, sem a chave estrangeira.
alter table public.audit_logs drop constraint if exists audit_logs_image_id_fkey;

alter table public.profiles add column anonymized_at timestamptz;

-- 1. Imagem ------------------------------------------------------------------------------

create function public.admin_purge_image(p_admin uuid, p_image_id uuid, p_device text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_image     public.images;
  v_keys      text[];
  v_analyses  integer;
  v_versions  integer;
begin
  if not private.is_backend() then
    perform private.forbid('Somente o backend exclui imagens.');
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_admin and p.is_active and 'admin' = any (p.roles)) then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;
  select * into v_image from public.images i where i.id = p_image_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;

  -- Arquivos a apagar no R2 (as imagens do Drive ficam no Drive de quem criou).
  select coalesce(array_agg(k) filter (where k is not null and k not like 'drive:%'), '{}')
    into v_keys
    from public.image_versions v, unnest(array[v.storage_key, v.preview_storage_key]) k
   where v.image_id = p_image_id;
  select count(*) into v_analyses from public.analyses a where a.image_id = p_image_id;
  select count(*) into v_versions
    from public.analysis_versions av join public.analyses a on a.id = av.analysis_id
   where a.image_id = p_image_id;

  perform set_config('segmenta.purge', 'on', true);
  delete from private.analysis_drafts d using public.analyses a where a.id = d.analysis_id and a.image_id = p_image_id;
  delete from public.analysis_inclusion_decisions x using public.analyses a where a.id = x.analysis_id and a.image_id = p_image_id;
  delete from public.reevaluation_requests x using public.analyses a where a.id = x.analysis_id and a.image_id = p_image_id;
  delete from public.consensus_results c where c.image_id = p_image_id;
  delete from public.analysis_versions av using public.analyses a where a.id = av.analysis_id and a.image_id = p_image_id;
  delete from public.analyses a where a.image_id = p_image_id;
  delete from public.image_versions v where v.image_id = p_image_id;
  delete from public.images i where i.id = p_image_id;
  perform set_config('segmenta.purge', 'off', true);

  perform private.write_audit('IMAGEM_EXCLUIDA', 'batch', 'image', p_image_id,
    p_project_id => v_image.project_id, p_batch_id => v_image.batch_id, p_image_id => p_image_id,
    p_details => jsonb_build_object('codigo', v_image.code, 'analises', v_analyses, 'versoes', v_versions,
                                    'arquivos', coalesce(array_length(v_keys, 1), 0)),
    p_device => p_device, p_user_id => p_admin);

  return jsonb_build_object('ok', true, 'code', v_image.code, 'analyses', v_analyses, 'versions', v_versions,
                            'keys', to_jsonb(v_keys));
end $$;

-- 2. Usuário -----------------------------------------------------------------------------

create function public.admin_anonymize_user(p_admin uuid, p_user_id uuid, p_device text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_target public.profiles;
  v_email  text := 'removido-' || replace(p_user_id::text, '-', '') || '@removido.invalid';
begin
  if not private.is_backend() then
    perform private.forbid('Somente o backend exclui usuários.');
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_admin and p.is_active and 'admin' = any (p.roles)) then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;
  select * into v_target from public.profiles p where p.id = p_user_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  if p_user_id = p_admin then
    return jsonb_build_object('ok', false, 'error', 'SELF');
  end if;
  if 'admin' = any (v_target.roles) then
    return jsonb_build_object('ok', false, 'error', 'IS_ADMIN');
  end if;
  if v_target.anonymized_at is not null then
    return jsonb_build_object('ok', true, 'already', true);
  end if;

  update public.profiles
     set name = 'Usuário removido', email = v_email, institution = null, avatar_url = null,
         is_active = false, roles = '{}', anonymized_at = now(), updated_at = now()
   where id = p_user_id;

  -- A conta do Supabase Auth fica sem como entrar: e-mail trocado, sem senha, sem
  -- identidades, sessões ou fatores, e bloqueada.
  update auth.users
     set email = v_email, encrypted_password = '', raw_user_meta_data = '{}'::jsonb,
         phone = null, email_change = '', email_change_token_new = '', email_change_token_current = '',
         recovery_token = '', confirmation_token = '', banned_until = '2999-12-31'::timestamptz,
         updated_at = now()
   where id = p_user_id;
  delete from auth.identities where user_id = p_user_id;
  delete from auth.sessions where user_id = p_user_id;
  delete from auth.mfa_factors where user_id = p_user_id;
  delete from private.two_factor_challenges where user_id = p_user_id;

  perform private.write_audit('USUARIO_ANONIMIZADO', 'user_management', 'profile', p_user_id,
    p_details => jsonb_build_object('alvo', v_email), p_device => p_device, p_user_id => p_admin);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.admin_purge_image(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.admin_anonymize_user(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_purge_image(uuid, uuid, text) to service_role;
grant execute on function public.admin_anonymize_user(uuid, uuid, text) to service_role;
