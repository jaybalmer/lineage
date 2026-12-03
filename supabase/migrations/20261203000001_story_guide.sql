-- Story Guide prototype, Phase 1 (features/story-guide-prototype-brief-v1.md, T1).
-- New tables only. RLS on with no policies: every read and write goes through
-- server routes using the service client after requireAuth() + the access check.

create table story_guide_access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_by uuid,
  granted_at timestamptz not null default now()
);

create table story_guide_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  seconds integer not null default 0,
  model text,
  usage jsonb not null default '{}'::jsonb,
  transcript jsonb not null default '[]'::jsonb,
  status text not null default 'active'
);

create table story_guide_items (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references story_guide_sessions(id) on delete cascade,
  user_id uuid not null,
  kind text not null,            -- place | person | org | event | board | story | now
  name text not null,            -- as spoken, cleaned
  matched_type text,             -- catalog entity type when matched
  matched_id text,               -- catalog id when matched (text: ids are not all uuids)
  match_confirmed boolean not null default false,
  predicate text,                -- for claims, from PREDICATES in validation.ts
  start_year integer,
  end_year integer,
  approximate boolean not null default true,
  body text,                     -- story text, their words
  links jsonb not null default '[]'::jsonb,  -- ids of other items this one connects to
  status text not null default 'draft',      -- draft | removed | saved
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table story_guide_access enable row level security;
alter table story_guide_sessions enable row level security;
alter table story_guide_items enable row level security;

create index on story_guide_items (session_id);
create index on story_guide_sessions (user_id, started_at desc);
