-- CROF : gestion des admins depuis le site (bouton « Gérer les admins »).
-- À exécuter une fois dans Supabase > SQL Editor.
--
-- Après ce script :
--   - un admin connecté peut nommer ou retirer un autre admin depuis le site ;
--   - un membre connecté non admin ne peut rien modifier dans site_admins ;
--   - le dernier admin restant ne peut pas être retiré.

alter table public.site_admins enable row level security;

drop policy if exists "Les admins sont visibles par les membres connectés" on public.site_admins;
create policy "Les admins sont visibles par les membres connectés"
  on public.site_admins for select
  to authenticated
  using (true);

drop policy if exists "Un admin peut nommer un nouvel admin" on public.site_admins;
create policy "Un admin peut nommer un nouvel admin"
  on public.site_admins for insert
  to authenticated
  with check (
    exists (
      select 1 from public.site_admins s
      where s.auth_user_id = (select auth.uid())
    )
  );

drop policy if exists "Un admin peut retirer un admin" on public.site_admins;
create policy "Un admin peut retirer un admin"
  on public.site_admins for delete
  to authenticated
  using (
    exists (
      select 1 from public.site_admins s
      where s.auth_user_id = (select auth.uid())
    )
  );

-- Empêche de retirer le dernier administrateur restant.
create or replace function public.guard_last_site_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.site_admins) <= 1 then
    raise exception 'Impossible de retirer le dernier administrateur du site.';
  end if;
  return old;
end;
$$;

drop trigger if exists guard_last_site_admin on public.site_admins;
create trigger guard_last_site_admin
  before delete on public.site_admins
  for each row execute procedure public.guard_last_site_admin();
