-- Model / part number printed on the physical part ("På delen").
-- Distinct from the warehouse part number stored in notes.title.
alter table public.notes
  add column if not exists on_part_number text not null default '';
