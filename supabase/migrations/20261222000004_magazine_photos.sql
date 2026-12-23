-- Photos and named tricks in the public magazine archive.
-- Facts and page links only: no image, scan or thumbnail is stored.
--
-- SAFE: one new table (RLS on, no policies, server routes only) and one new
-- column with a default on magazine_items.
create table if not exists public.magazine_photos (
  issue_slug text not null references public.magazine_issues(slug) on delete cascade,
  photo_id text not null,
  item_id text not null,
  page int not null,
  position int not null,
  is_ad boolean not null default false,
  shot text not null default '',
  sport text not null default 'snowboard',
  title text not null,
  -- [{ "name", "id" }]; id is null when the person is not on Linestry.
  riders jsonb not null default '[]'::jsonb,
  photographers jsonb not null default '[]'::jsonb,
  place text not null default '',
  -- Only as the magazine prints it. Never identified from the picture.
  trick text not null default '',
  created_at timestamptz not null default now(),
  primary key (issue_slug, photo_id)
);
alter table public.magazine_photos enable row level security;
-- Tricks named in the article text: [{ "trick", "who", "page" }].
alter table public.magazine_items add column if not exists tricks jsonb not null default '[]'::jsonb;
