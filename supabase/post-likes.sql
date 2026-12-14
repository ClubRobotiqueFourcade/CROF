-- CROF : likes ("Bravo !") sur les annonces.
-- À exécuter dans Supabase > SQL Editor (comme les autres scripts du dossier supabase/).
-- Chaque visiteur ne peut mettre qu'un seul like par annonce (identifiant stocké sur son appareil).

create table if not exists public.post_likes (
  post_id text not null,
  voter_id text not null,
  created_at timestamptz not null default now(),
  primary key (post_id, voter_id)
);

alter table public.post_likes enable row level security;

drop policy if exists "Tout le monde voit les likes" on public.post_likes;
create policy "Tout le monde voit les likes"
  on public.post_likes for select
  to anon, authenticated
  using (true);

drop policy if exists "Tout le monde peut liker" on public.post_likes;
create policy "Tout le monde peut liker"
  on public.post_likes for insert
  to anon, authenticated
  with check (true);

drop policy if exists "Chacun retire son like" on public.post_likes;
create policy "Chacun retire son like"
  on public.post_likes for delete
  to anon, authenticated
  using (true);

grant select, insert, delete on table public.post_likes to anon, authenticated;

create index if not exists post_likes_post_id_idx on public.post_likes (post_id);
