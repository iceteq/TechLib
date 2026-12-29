-- TechLib Supabase schema
-- Solo install: run this file, then migrations/001_workspace_roles.sql
-- (001 adds shared-library membership: viewer / editor / admin)
-- through migrations/006_note_created_by.sql (author-scoped editor mutations)
-- and migrations/007_note_edit_locks.sql (soft edit locks / presence)
-- and migrations/008_realtime_library_tables.sql (live wall sync publication)
-- and migrations/009_team_reactions.sql (team-visible reactions)
-- and migrations/010_library_member_labels.sql (wall author labels).
-- Migration 002 is already included in this file for fresh installs.

-- Stock locations (bay / shelf codes) — before notes so notes.stock_id can FK
create table if not exists public.stock_locations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  unique (owner_id, name)
);

-- User-defined product types (Monitor, Printer, custom, …)
-- Text PK so seeded ids like `monitor` work. Solo-owner for now.
-- parent_id enables one-level subtypes (e.g. Cables → Network cable).
create table if not exists public.note_types (
  id text primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  color text not null default 'slate',
  icon text not null default 'package',
  parent_id text references public.note_types (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (owner_id, name)
);

create index if not exists note_types_owner_parent_idx
  on public.note_types (owner_id, parent_id);

-- For databases created before parent_id existed
alter table public.note_types
  add column if not exists parent_id text references public.note_types (id) on delete cascade;

-- Notes
create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  -- Author of the note (editors may only mutate their own; admins may mutate all).
  -- Migration 006 enforces author-scoped RLS; default covers fresh inserts.
  created_by uuid not null default auth.uid() references auth.users (id),
  title text not null default '',
  -- Number printed on the physical part ("På delen"), not the warehouse part number.
  on_part_number text not null default '',
  description text not null default '',
  background text not null default 'default',
  disposition text not null default 'none',
  -- Legacy enum-ish text; kept for read fallback / migration. Prefer category_id.
  category text not null default 'none',
  category_id text references public.note_types (id) on delete set null,
  special_case text not null default '',
  stock_id uuid references public.stock_locations (id) on delete set null,
  -- True when a person chose this stock. Part-number guesses must not override it.
  stock_manual boolean not null default false,
  -- Main photo source: po | pick | return (null = unset). See migration 012.
  photo_source text,
  pinned boolean not null default false,
  archived boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Wall order: bumps on part-number (title) / stock edits only (see migration 013).
  activity_at timestamptz not null default now()
);

create index if not exists notes_owner_updated_idx
  on public.notes (owner_id, updated_at desc);

create index if not exists notes_owner_activity_idx
  on public.notes (owner_id, activity_at desc);

-- For databases created before stock_id / category_id existed
alter table public.notes
  add column if not exists stock_id uuid references public.stock_locations (id) on delete set null;

alter table public.notes
  add column if not exists category_id text references public.note_types (id) on delete set null;

alter table public.notes
  add column if not exists guideline_lines jsonb not null default '[]'::jsonb;

alter table public.notes
  add column if not exists ask_items jsonb not null default '[]'::jsonb;

alter table public.notes
  add column if not exists photo_source text;

alter table public.notes
  add column if not exists on_part_number text not null default '';

alter table public.notes
  add column if not exists stock_manual boolean not null default false;

-- Labels
create table if not exists public.labels (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  unique (owner_id, name)
);

-- Note ↔ label
create table if not exists public.note_labels (
  note_id uuid not null references public.notes (id) on delete cascade,
  label_id uuid not null references public.labels (id) on delete cascade,
  primary key (note_id, label_id)
);

-- Undirected related notes (canonical order note_id_a < note_id_b)
create table if not exists public.note_links (
  note_id_a uuid not null references public.notes (id) on delete cascade,
  note_id_b uuid not null references public.notes (id) on delete cascade,
  primary key (note_id_a, note_id_b),
  check (note_id_a < note_id_b)
);

create index if not exists note_links_b_idx on public.note_links (note_id_b);

-- Undirected similar notes (canonical order note_id_a < note_id_b)
create table if not exists public.note_similar_links (
  note_id_a uuid not null references public.notes (id) on delete cascade,
  note_id_b uuid not null references public.notes (id) on delete cascade,
  primary key (note_id_a, note_id_b),
  check (note_id_a < note_id_b)
);

create index if not exists note_similar_links_b_idx
  on public.note_similar_links (note_id_b);

-- Image metadata (files live in Storage bucket note-images)
create table if not exists public.note_images (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references public.notes (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  -- Uploader; mutation rights follow the parent note's created_by (see migration 006).
  created_by uuid not null default auth.uid() references auth.users (id),
  storage_path text not null,
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists note_images_note_idx
  on public.note_images (note_id, position);

-- Cart
create table if not exists public.cart_items (
  owner_id uuid not null references auth.users (id) on delete cascade,
  note_id uuid not null references public.notes (id) on delete cascade,
  quantity integer not null default 1 check (quantity > 0),
  -- First-add time; quantity changes keep this; remove/re-add gets a new value.
  added_at timestamptz not null default now(),
  primary key (owner_id, note_id)
);

create index if not exists cart_items_owner_added_idx
  on public.cart_items (owner_id, added_at);

-- Reactions (kept for parity with local mode)
create table if not exists public.reactions (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references public.notes (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  emoji text not null,
  count integer not null default 1 check (count > 0),
  unique (note_id, owner_id, emoji)
);

-- RLS
alter table public.notes enable row level security;
alter table public.labels enable row level security;
alter table public.stock_locations enable row level security;
alter table public.note_types enable row level security;
alter table public.note_labels enable row level security;
alter table public.note_links enable row level security;
alter table public.note_similar_links enable row level security;
alter table public.note_images enable row level security;
alter table public.cart_items enable row level security;
alter table public.reactions enable row level security;

create policy "notes_owner_all" on public.notes
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy "labels_owner_all" on public.labels
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy "stock_locations_owner_all" on public.stock_locations
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy "note_types_owner_all" on public.note_types
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy "note_labels_owner_all" on public.note_labels
  for all using (
    exists (
      select 1 from public.notes n
      where n.id = note_id and n.owner_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.notes n
      where n.id = note_id and n.owner_id = auth.uid()
    )
  );

create policy "note_similar_links_owner_all" on public.note_similar_links
  for all using (
    exists (
      select 1 from public.notes n
      where n.id = note_id_a and n.owner_id = auth.uid()
    )
    and exists (
      select 1 from public.notes n
      where n.id = note_id_b and n.owner_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.notes n
      where n.id = note_id_a and n.owner_id = auth.uid()
    )
    and exists (
      select 1 from public.notes n
      where n.id = note_id_b and n.owner_id = auth.uid()
    )
  );

create policy "note_links_owner_all" on public.note_links
  for all using (
    exists (
      select 1 from public.notes n
      where n.id = note_id_a and n.owner_id = auth.uid()
    )
    and exists (
      select 1 from public.notes n
      where n.id = note_id_b and n.owner_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.notes n
      where n.id = note_id_a and n.owner_id = auth.uid()
    )
    and exists (
      select 1 from public.notes n
      where n.id = note_id_b and n.owner_id = auth.uid()
    )
  );

create policy "note_images_owner_all" on public.note_images
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy "cart_items_owner_all" on public.cart_items
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy "reactions_owner_all" on public.reactions
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

-- Storage bucket for note photos
insert into storage.buckets (id, name, public)
values ('note-images', 'note-images', false)
on conflict (id) do nothing;

create policy "note_images_storage_select"
  on storage.objects for select
  using (bucket_id = 'note-images' and auth.uid()::text = (storage.foldername(name))[1]);

create policy "note_images_storage_insert"
  on storage.objects for insert
  with check (bucket_id = 'note-images' and auth.uid()::text = (storage.foldername(name))[1]);

create policy "note_images_storage_update"
  on storage.objects for update
  using (bucket_id = 'note-images' and auth.uid()::text = (storage.foldername(name))[1]);

create policy "note_images_storage_delete"
  on storage.objects for delete
  using (bucket_id = 'note-images' and auth.uid()::text = (storage.foldername(name))[1]);
