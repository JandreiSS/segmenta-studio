-- R-24: no máximo 20 classes ATIVAS por projeto. Acima disso a lâmina fica difícil de ler
-- (cores e os 5 símbolos se repetem) e só as 9 primeiras têm atalho de teclado.
-- Desativadas não contam: desativar uma libera a vaga.

create function private.guard_label_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.is_active and (tg_op = 'INSERT' or not old.is_active) then
    perform 1 from public.projects p where p.id = new.project_id for update;  -- serializa por projeto
    if (select count(*) from public.labels l
        where l.project_id = new.project_id and l.is_active and l.id <> new.id) >= 20 then
      raise exception 'O projeto já tem 20 classes ativas. Desative uma antes de criar ou reativar outra.'
        using errcode = '23514';
    end if;
  end if;
  return new;
end $$;

create trigger labels_limit before insert or update on public.labels
  for each row execute function private.guard_label_limit();
