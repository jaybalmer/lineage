-- Magazine mentions on profiles: who is in which magazine issue, on what page.
-- Facts and page links only. No scans, covers or photos are stored.
--
-- SAFE: two new tables, RLS on with no policies (server routes only).
--
-- person_id and with_person_id carry no FK. merge_person_into does not know
-- these tables; reads follow merge_log instead (src/lib/magazine-credits-server.ts).
create table if not exists public.magazine_issues (
  slug text primary key,
  magazine text not null,
  issue_label text not null,
  year int not null,
  date_label text not null,
  page_url_template text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.magazine_credits (
  id uuid primary key default gen_random_uuid(),
  issue_slug text not null references public.magazine_issues(slug) on delete cascade,
  person_id text not null,
  name_as_printed text not null,
  role text not null check (role in ('in_photo', 'took_photo', 'wrote', 'illustrated', 'mentioned')),
  item_id text not null,
  item_title text not null,
  item_kind text not null,
  about boolean not null default false,
  page int not null,
  page_label text not null,
  with_name text not null default '',
  with_person_id text,
  taken_year int,
  confirmed_by uuid,
  confirmed_at timestamptz,
  refuted_by uuid,
  refuted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (issue_slug, item_id, page, person_id, role, with_name)
);
create index if not exists magazine_credits_person_id_idx on public.magazine_credits (person_id);

alter table public.magazine_issues enable row level security;
alter table public.magazine_credits enable row level security;
