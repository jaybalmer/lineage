-- Photographer credits on stories: what a tagged person did on the story.
--   rider         in the story (every existing tag)
--   photographer  took the photos, not in them
--   both
--
-- SAFE: one additive column with a default. story_riders_public is left as it
-- is; readers fetch the credit for rows that view already returned
-- (src/lib/photo-credits.ts), so a hidden tag's credit never shows.
--
-- HARD PRE-MERGE GATE: the story write paths send `credit` on every insert.
alter table public.story_riders
  add column if not exists credit text not null default 'rider'
  constraint story_riders_credit_check check (credit in ('rider', 'photographer', 'both'));
