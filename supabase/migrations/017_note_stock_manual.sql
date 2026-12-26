-- Remember when stock was chosen by a person, so part-number guesses
-- never replace or clear that choice. Existing notes that already have
-- a stock are treated as manual.

alter table public.notes
  add column if not exists stock_manual boolean not null default false;

update public.notes
set stock_manual = true
where stock_id is not null
  and stock_manual = false;
