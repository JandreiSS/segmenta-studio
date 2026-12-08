-- Classes padrão neutras (08/12/2026): o app serve para qualquer tipo de imagem, então os
-- projetos novos nascem com "Classe 1" e "Classe 2", nas cores da paleta do app (azul vivo e
-- âmbar). As chaves internas continuam 'reagente' e 'nao_reagente' (compatibilidade com as
-- marcações e os testes). Os projetos que já existem ficam como estão: o gestor renomeia e
-- recolore as classes dele na tela de classes.
create or replace function private.seed_project_labels() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Duas classes iniciais; o projeto cria, renomeia, recolore e desativa as suas (R-24).
  insert into public.labels (project_id, key, name, color, symbol, sort_order) values
    (new.id, 'reagente',     'Classe 1', '#3d6df2', 'circulo', 1),
    (new.id, 'nao_reagente', 'Classe 2', '#f2a33a', 'anel',    2);
  return new;
end $$;
