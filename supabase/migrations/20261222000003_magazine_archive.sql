-- Public magazine archive: issue pages under the magazine's brand page.
-- Facts and page links only. No scans, covers, photos or article text.
--
-- SAFE: new nullable columns on magazine_issues and one new table, RLS on with
-- no policies (server routes only).
alter table public.magazine_issues
  add column if not exists org_id text,
  add column if not exists public_slug text,
  add column if not exists page_count int,
  add column if not exists position int;
create unique index if not exists magazine_issues_org_slug_idx on public.magazine_issues (org_id, public_slug);

-- One row per article, ad or section. People come from magazine_credits, so a
-- member's "Not me" reaches the issue page too. links holds the brands, places,
-- boards, events and videos on Linestry: [{ "type", "id", "name" }].
create table if not exists public.magazine_items (
  issue_slug text not null references public.magazine_issues(slug) on delete cascade,
  item_id text not null,
  kind text not null,
  title text not null,
  note text not null default '',
  page int not null,
  page_label text not null,
  position int not null,
  links jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  primary key (issue_slug, item_id)
);
alter table public.magazine_items enable row level security;
