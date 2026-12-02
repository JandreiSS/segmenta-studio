-- R-27 (parte 2): para montar a equipe, o gestor precisa ver quem pode entrar. Pelo RLS
-- de profiles ele só vê avaliadores e quem já trabalha com ele; um validador novo ficaria
-- invisível. Esta função lista só o necessário (nome, e-mail e papéis) de quem está ativo
-- e tem papel de avaliador ou validador, e só para quem é gestor.

create function public.team_candidates()
returns table (id uuid, name text, email text, roles public.app_role[])
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_role('gestor') then
    perform private.forbid('Só o gestor monta a equipe do projeto.');
  end if;
  return query
    select p.id, p.name, p.email,
           array(select r from unnest(p.roles) r where r in ('avaliador', 'validador') order by r)
    from public.profiles p
    where p.is_active and p.roles && array['avaliador', 'validador']::public.app_role[]
    order by p.name;
end $$;

revoke execute on function public.team_candidates() from public, anon;
grant execute on function public.team_candidates() to authenticated;
