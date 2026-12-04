-- Correções do cadastro aberto e dos projetos do Drive (20261204120000):
--  1. private.guard_storage lia new.drive_folder_id em projects e new.storage em batches,
--     colunas que não existem na outra tabela: todo UPDATE de projeto ou lote falhava.
--     Agora há uma função por tabela.
--  2. O Supabase Auth grava o app_metadata depois de inserir a conta, então o trigger de
--     inserção criava o perfil do cadastro aberto sem papéis. Um trigger na atualização do
--     raw_app_meta_data completa os papéis e o self_signup enquanto o perfil está sem papel.

drop trigger if exists projects_guard_storage on public.projects;
drop trigger if exists batches_guard_storage on public.batches;
drop function if exists private.guard_storage();

create function private.guard_project_storage() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.storage is distinct from old.storage then
    perform private.forbid('O armazenamento do projeto não muda.');
  end if;
  return new;
end $$;

create function private.guard_batch_folder() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.drive_folder_id is distinct from old.drive_folder_id
     and exists (select 1 from public.images i where i.batch_id = new.id) then
    perform private.forbid('A pasta do Drive não muda depois que o lote tem imagens.');
  end if;
  return new;
end $$;

create trigger projects_guard_storage before update on public.projects
  for each row execute function private.guard_project_storage();
create trigger batches_guard_storage before update on public.batches
  for each row execute function private.guard_batch_folder();

-- Papéis do cadastro aberto, gravados pelo Auth depois do insert.
create function private.sync_signup_metadata() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_roles public.app_role[];
begin
  if coalesce((new.raw_app_meta_data ->> 'self_signup')::boolean, false) is not true then
    return new;
  end if;
  select coalesce(array_agg(r::public.app_role), '{}')
    into v_roles
    from jsonb_array_elements_text(coalesce(new.raw_app_meta_data -> 'roles', '[]'::jsonb)) r
   where r in ('gestor', 'avaliador', 'validador');
  update public.profiles p
     set roles = v_roles, self_signup = true
   where p.id = new.id and p.roles = '{}';
  return new;
end $$;

create trigger on_auth_user_metadata_updated
  after update of raw_app_meta_data on auth.users
  for each row execute function private.sync_signup_metadata();

-- Contas do cadastro aberto já criadas sem papel.
update public.profiles p
   set roles = '{gestor,avaliador,validador}', self_signup = true
  from auth.users u
 where u.id = p.id and p.roles = '{}'
   and coalesce((u.raw_app_meta_data ->> 'self_signup')::boolean, false);
