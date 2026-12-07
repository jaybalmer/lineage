-- Story Guide first testers, Piece C: gift the guide to an email before the
-- person has an account. Redeemed by /me/story-guide (and requireStoryGuide)
-- when a signed-in account with that confirmed email opens it. Server only.
create table if not exists public.story_guide_gifts (
  id uuid primary key default gen_random_uuid(),
  email text not null,            -- stored lowercased
  person_id text,                 -- archive entry when known (text: ids are not all uuids)
  granted_by uuid,
  granted_at timestamptz not null default now(),
  redeemed_by uuid,
  redeemed_at timestamptz
);
create unique index if not exists story_guide_gifts_open_email
  on public.story_guide_gifts (email) where redeemed_at is null;
alter table public.story_guide_gifts enable row level security;
