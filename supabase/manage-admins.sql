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

-- Nomme ou retire un admin à partir de son pseudo.
-- Le membre est retrouvé d'abord par son profil, sinon par son identifiant
-- technique <pseudo>@login.crof.invalid (comptes créés depuis le site)
-- ou <pseudo>@crof.local (comptes créés manuellement dans Supabase Auth).
create or replace function public.admin_set_admin(p_username text, p_make_admin boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_username text;
  target_username text;
  target_id uuid;
  caller_is_admin boolean;
begin
  select exists (
    select 1 from public.site_admins s
    where s.auth_user_id = (select auth.uid())
  ) into caller_is_admin;
  if not caller_is_admin then
    raise exception 'Action réservée à l''administrateur connecté.';
  end if;

  target_username := trim(coalesce(p_username, ''));
  requested_username := target_username;
  if target_username = '' then
    raise exception 'Pseudo manquant.';
  end if;

  select p.id, p.username
    into target_id, target_username
  from public.profiles p
  where lower(p.username) = lower(requested_username)
  limit 1;

  if target_id is null then
    select u.id,
           coalesce(split_part(u.email, '@', 1), requested_username)
      into target_id, target_username
    from auth.users u
    where lower(u.email) in (
      lower(requested_username) || '@login.crof.invalid',
      lower(requested_username) || '@crof.local'
    )
    limit 1;
  end if;

  if target_id is null then
    raise exception 'Membre « % » introuvable côté serveur : aucun compte Authentication ne correspond (identifiants attendus : % ou %).',
      requested_username,
      lower(requested_username) || '@login.crof.invalid',
      lower(requested_username) || '@crof.local';
  end if;

  if coalesce(p_make_admin, false) then
    if not exists (
      select 1 from public.site_admins s where s.auth_user_id = target_id
    ) then
      insert into public.site_admins (auth_user_id, username_normalized)
      values (target_id, lower(target_username));
    end if;
  else
    delete from public.site_admins where auth_user_id = target_id;
  end if;

  return target_username;
end;
$$;

revoke execute on function public.admin_set_admin(text, boolean) from anon, public;
grant execute on function public.admin_set_admin(text, boolean) to authenticated;
