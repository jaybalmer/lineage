-- Story Guide episode page, Part B: a member confirms ("That's me") or refutes
-- ("Not me") an archive mention of themselves, and may name who it really is.
-- A refute flips the member's own row to draft (every public read already
-- filters status = 'published') and keeps it, so importers and re-publishes
-- skip it. A handed-on copy points back at the refuted row; the cascade removes
-- it when the original is deleted or its episode is unpublished.
-- Additive only: nullable columns and one partial index.

alter table public.mentions
  add column if not exists confirmed_by uuid references public.profiles(id) on delete set null,
  add column if not exists confirmed_at timestamptz,
  add column if not exists refuted_by uuid references public.profiles(id) on delete set null,
  add column if not exists refuted_at timestamptz,
  add column if not exists reassigned_from uuid references public.mentions(id) on delete cascade;

create index if not exists mentions_reassigned_from
  on public.mentions (reassigned_from) where reassigned_from is not null;
