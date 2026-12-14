-- Send It DB integration, Part A (brief: linestry-ops briefs/senditdb-integration-brief-v1.md).
-- Additive only. SAFE.

-- Mirror of the Send It DB boards Linestry has linked. Server writes only
-- (service role); public read so pages can show credit and colourways.
create table if not exists senditdb_boards (
  id           integer primary key,                 -- Send It DB board id (permanent)
  brand        text not null,
  model        text not null,
  season       text not null default '',            -- 'YYYY/YYYY' or ''
  target       text,                                -- MEN | WOMEN | YOUTH | UNISEX
  url          text not null,
  thumb_url    text,
  variants     jsonb not null default '[]'::jsonb,  -- [{ key, name, thumbUrl, url }]
  merged_into  integer,                             -- set when Send It DB merged this id away
  gone_at      timestamptz,                         -- set when /v1/boards/<id> answers 404
  built_at     timestamptz,                         -- builtAt from the answer
  fetched_at   timestamptz not null default now()
);

alter table senditdb_boards enable row level security;

drop policy if exists senditdb_boards_public_read on senditdb_boards;
create policy senditdb_boards_public_read
  on senditdb_boards for select using (true);

-- The Linestry board points at its one Send It DB record (D1). Not unique (D20).
alter table boards add column if not exists senditdb_id integer;

create index if not exists idx_boards_senditdb_id
  on boards (senditdb_id) where senditdb_id is not null;
