-- ============================================================
-- CROF : gestion des admins directement depuis le site.
-- À exécuter UNE SEULE FOIS dans Supabase > SQL Editor.
-- Ensuite tout se fait depuis le panneau 🔓 Administration du site :
--   - donner les droits admin à un identifiant (crée le compte au besoin)
--   - retirer les droits d'un admin
-- ============================================================

-- Liste des admins (réservée aux admins connectés)
create or replace function public.admin_list_admins()
returns table (admin_id uuid, admin_email text)
language sql
security definer
set search_path = public, auth
as $$
  select s.auth_user_id, u.email
  from public.site_admins s
  join auth.users u on u.id = s.auth_user_id
  where exists (
    select 1
    from public.site_admins me
    where me.auth_user_id = (select auth.uid())
  )
  order by u.email;
$$;

-- Donne ou retire les droits admin.
--   p_email    : identifiant (ex. "Bourguet" → bourguet@crof.local) ou courriel complet
--   p_password : mot de passe ; utilisé uniquement si le compte n'existe pas encore
--   p_grant    : true = donner les droits, false = retirer les droits
create or replace function public.admin_set_admin(p_email text, p_password text default null, p_grant boolean default true)
returns text
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_email text;
  v_id uuid;
  v_count int;
begin
  v_email := lower(btrim(coalesce(p_email, '')));
  if v_email = '' then
    raise exception 'Identifiant manquant.';
  end if;
  if position('@' in v_email) = 0 then
    v_email := v_email || '@crof.local';
  end if;

  -- L'appelant doit déjà être admin du site
  if not exists (
    select 1 from public.site_admins s
    where s.auth_user_id = (select auth.uid())
  ) then
    raise exception 'Action réservée aux admins du site.';
  end if;

  if not p_grant then
    select s.auth_user_id into v_id
    from public.site_admins s
    join auth.users u on u.id = s.auth_user_id
    where lower(u.email) = v_email;
    if v_id is null then
      raise exception 'Aucun admin trouvé pour « % ».', v_email;
    end if;
    if v_id = (select auth.uid()) then
      select count(*) into v_count from public.site_admins;
      if v_count <= 1 then
        raise exception 'Impossible de retirer le dernier admin du site.';
      end if;
    end if;
    delete from public.site_admins where auth_user_id = v_id;
    return 'Admin retiré : ' || v_email;
  end if;

  select id into v_id from auth.users where lower(email) = v_email;
  if v_id is null then
    if coalesce(p_password, '') = '' then
      raise exception 'Compte introuvable : indiquez un mot de passe pour le créer.';
    end if;
    if length(p_password) < 6 then
      raise exception 'Mot de passe trop court (6 caractères minimum).';
    end if;
    insert into auth.users
      (aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, created_at, updated_at)
    values
      ('authenticated', 'authenticated', v_email, crypt(p_password, gen_salt('bf')),
       now(), '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
    returning id into v_id;
    insert into auth.identities
      (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values
      ('email', v_id,
       jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
       'email', now(), now(), now())
    on conflict do nothing;
  end if;

  insert into public.site_admins (auth_user_id)
  select v_id
  where not exists (
    select 1 from public.site_admins s where s.auth_user_id = v_id
  );
  return 'Admin enregistré : ' || v_email;
end;
$$;

-- Seuls les comptes authentifiés peuvent appeler ces fonctions
revoke execute on function public.admin_list_admins() from public, anon;
grant execute on function public.admin_list_admins() to authenticated;
revoke execute on function public.admin_set_admin(text, text, boolean) from public, anon;
grant execute on function public.admin_set_admin(text, text, boolean) to authenticated;

-- Vérification : la fonction doit lister les admins actuels
select * from public.admin_list_admins();
