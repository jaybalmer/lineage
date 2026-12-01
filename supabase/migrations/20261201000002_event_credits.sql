-- Video pages (source intake PR 2, T1). Additive only.
-- A video is an events row with event_type='video'. Its credits are shaped like
-- event_results: the name exactly as the source spells it, person_id once linked.

create table if not exists public.event_credits (
  id          bigserial primary key,
  event_id    text not null references public.events(id) on delete cascade,
  role        text not null check (role in
                ('rider','filmer','director','editor','photographer','producer','other')),
  credited_as text not null,
  person_id   text,
  position    int,
  sources     text[] not null default '{}',
  -- 'verified' is reserved for names read off the film's own credits or sleeve.
  confidence  text not null default 'likely' check (confidence in ('verified','likely')),
  created_at  timestamptz not null default now(),
  constraint event_credits_uniq unique (event_id, role, credited_as)
);
create index if not exists event_credits_person_id_idx
  on public.event_credits (person_id) where person_id is not null;

alter table public.event_credits enable row level security;
create policy event_credits_read on public.event_credits for select using (true);

-- The Event type has carried image_url for a while, but the column never existed.
alter table public.events add column if not exists image_url text;
-- The company as the source prints it, for companies with no org to link.
alter table public.events add column if not exists production_company text;
