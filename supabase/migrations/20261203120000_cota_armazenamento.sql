-- Cota do armazenamento de imagens (R2). A Edge Function r2-upload-url soma o que já
-- está guardado e recusa o envio que passaria do limite (R2_QUOTA_GB), para a conta da
-- Cloudflare nunca sair do plano gratuito. Conta todas as versões, inclusive as de imagens
-- retiradas, porque o arquivo continua no bucket.
create or replace function public.storage_used_bytes()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(size_bytes), 0)::bigint from public.image_versions;
$$;

revoke all on function public.storage_used_bytes() from public, anon, authenticated;
grant execute on function public.storage_used_bytes() to service_role;

comment on function public.storage_used_bytes() is
  'Bytes guardados no bucket de imagens (soma de image_versions.size_bytes). Só a Edge Function r2-upload-url chama.';
