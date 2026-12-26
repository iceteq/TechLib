-- Undirected similar-note links (canonical note_id_a < note_id_b).
-- Separate from used-with links in note_links.

create table if not exists public.note_similar_links (
  note_id_a uuid not null references public.notes (id) on delete cascade,
  note_id_b uuid not null references public.notes (id) on delete cascade,
  primary key (note_id_a, note_id_b),
  check (note_id_a < note_id_b)
);

create index if not exists note_similar_links_b_idx
  on public.note_similar_links (note_id_b);

alter table public.note_similar_links enable row level security;

drop policy if exists "note_similar_links_owner_all" on public.note_similar_links;
drop policy if exists "note_similar_links_member_select" on public.note_similar_links;
drop policy if exists "note_similar_links_editor_insert" on public.note_similar_links;
drop policy if exists "note_similar_links_editor_update" on public.note_similar_links;
drop policy if exists "note_similar_links_editor_delete" on public.note_similar_links;

create policy "note_similar_links_member_select" on public.note_similar_links
  for select using (
    exists (
      select 1 from public.notes n
      where n.id = note_id_a and n.owner_id = public.library_owner_id()
    )
    and exists (
      select 1 from public.notes n
      where n.id = note_id_b and n.owner_id = public.library_owner_id()
    )
  );

create policy "note_similar_links_editor_insert" on public.note_similar_links
  for insert with check (
    public.can_edit_library()
    and exists (
      select 1 from public.notes n
      where n.id = note_id_a and n.owner_id = public.library_owner_id()
    )
    and exists (
      select 1 from public.notes n
      where n.id = note_id_b and n.owner_id = public.library_owner_id()
    )
  );

create policy "note_similar_links_editor_update" on public.note_similar_links
  for update using (
    public.can_edit_library()
    and exists (
      select 1 from public.notes n
      where n.id = note_id_a and n.owner_id = public.library_owner_id()
    )
    and exists (
      select 1 from public.notes n
      where n.id = note_id_b and n.owner_id = public.library_owner_id()
    )
  )
  with check (
    public.can_edit_library()
    and exists (
      select 1 from public.notes n
      where n.id = note_id_a and n.owner_id = public.library_owner_id()
    )
    and exists (
      select 1 from public.notes n
      where n.id = note_id_b and n.owner_id = public.library_owner_id()
    )
  );

create policy "note_similar_links_editor_delete" on public.note_similar_links
  for delete using (
    public.can_edit_library()
    and exists (
      select 1 from public.notes n
      where n.id = note_id_a and n.owner_id = public.library_owner_id()
    )
    and exists (
      select 1 from public.notes n
      where n.id = note_id_b and n.owner_id = public.library_owner_id()
    )
  );

do $$
begin
  alter publication supabase_realtime add table public.note_similar_links;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
