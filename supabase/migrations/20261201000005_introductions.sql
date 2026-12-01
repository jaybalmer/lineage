-- FNRad guest introductions, Phase 3 (brief: fnrad-guest-introductions-brief-v1.md).
--
-- The host's introduction of a guest, shown in its own slot on the guest's
-- page. Never a mention and never a story, so it is not counted anywhere.
-- Default status is 'draft' (the opposite of mentions): nothing goes public by
-- accident. No FK on subject_id, the mentions convention.
--
-- Additive. The FK on podcast_staging_intros.published_intro_id (a column added
-- the same day, all null) clears the pointer when a public row goes away.

create table if not exists public.introductions (
  id uuid primary key default gen_random_uuid(),
  subject_id text not null,
  episode_event_id text not null references public.events(id) on delete cascade,
  subject_kind text not null default 'guest' check (subject_kind in ('guest','dedicated')),
  speaker_person_id text,
  speaker_name text not null,
  timestamp_seconds integer check (timestamp_seconds is null or timestamp_seconds >= 0),
  excerpt text not null,
  status text not null default 'draft' check (status in ('draft','published')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (subject_id, episode_event_id)
);

create index if not exists introductions_episode on public.introductions (episode_event_id);

-- Defense in depth: every read goes through the service client. The policy
-- repeats the public contract (published, on a live episode).
alter table public.introductions enable row level security;
revoke insert, update, delete, truncate on public.introductions from anon, authenticated;
drop policy if exists "introductions_select_published" on public.introductions;
create policy "introductions_select_published" on public.introductions
  for select using (
    status = 'published'
    and exists (
      select 1 from public.events e
       where e.id = episode_event_id
         and e.public_enabled
         and (e.publish_at is null or e.publish_at <= now())
    )
  );

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'podcast_staging_intros_published_fkey') then
    alter table public.podcast_staging_intros
      add constraint podcast_staging_intros_published_fkey
      foreign key (published_intro_id) references public.introductions(id) on delete set null;
  end if;
end $$;
