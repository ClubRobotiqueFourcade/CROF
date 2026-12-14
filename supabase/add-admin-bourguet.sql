-- Deuxième compte admin : Bourguet
-- ============================================================
-- ÉTAPE 1 (à faire dans Supabase Studio, pas en SQL) :
--   Authentication → Users → Add user
--     Email    : bourguet@crof.local
--     Password : le mot de passe choisi pour Bourguet (il le note)
--     Cocher "Auto Confirm User" (ou "Confirm email")
--
-- ÉTAPE 2 : exécuter le SQL ci-dessous dans SQL Editor.
-- ============================================================

insert into public.site_admins (auth_user_id)
select u.id
from auth.users u
where u.email = 'bourguet@crof.local'
  and not exists (
    select 1 from public.site_admins s where s.auth_user_id = u.id
  );

-- Vérification : doit afficher la ligne de Bourguet
select s.auth_user_id, u.email
from public.site_admins s
join auth.users u on u.id = s.auth_user_id;
