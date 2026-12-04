-- Collection order: first time a note was added to the cart.
-- Quantity changes keep added_at; remove/re-add gets a new value.
alter table public.cart_items
  add column if not exists added_at timestamptz;

-- Existing rows: keep a deterministic order (note_id) under a shared timestamp.
update public.cart_items
set added_at = coalesce(added_at, now())
where added_at is null;

alter table public.cart_items
  alter column added_at set default now();

alter table public.cart_items
  alter column added_at set not null;

create index if not exists cart_items_owner_added_idx
  on public.cart_items (owner_id, added_at);
