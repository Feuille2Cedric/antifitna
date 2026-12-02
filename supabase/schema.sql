-- antifitna : schéma Supabase
-- À coller dans Supabase > SQL Editor > New query, puis "Run".
-- Une seule table générique : chaque ligne est un jeu, un duel, une session coop,
-- un défi ou une tentative (colonne kind), le détail est dans data (JSON).

create table if not exists public.items (
  id uuid primary key,
  kind text not null check (kind in ('game', 'match', 'coop', 'challenge', 'attempt')),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists items_kind_idx on public.items (kind);

-- Accès public sans compte (choix assumé : n'importe qui peut lire et écrire).
alter table public.items enable row level security;

drop policy if exists "items lecture publique" on public.items;
drop policy if exists "items ajout public" on public.items;
drop policy if exists "items modif publique" on public.items;
drop policy if exists "items suppression publique" on public.items;

create policy "items lecture publique" on public.items for select using (true);
create policy "items ajout public" on public.items for insert with check (true);
create policy "items modif publique" on public.items for update using (true) with check (true);
create policy "items suppression publique" on public.items for delete using (true);

grant select, insert, update, delete on public.items to anon, authenticated;

-- Temps réel : l'autre voit les nouveaux scores sans recharger.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'items'
  ) then
    alter publication supabase_realtime add table public.items;
  end if;
end $$;
