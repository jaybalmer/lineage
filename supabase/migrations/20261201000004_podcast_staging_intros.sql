-- FNRad guest introductions, Phase 2 (brief: fnrad-guest-introductions-brief-v1.md).
--
-- One new staging table and one list view. Introductions are their own item:
-- never stories or mentions, so no existing stats view counts them. Nothing
-- here is public. Service-role only, like the four staging tables before it:
-- RLS on with no policies, every anon and authenticated grant revoked.
--
-- Additive only. Deviations from the brief's column list (noted in the PR):
--   * guest_name is nullable: a "none found" row for an event or crew episode
--     names nobody. unique ... nulls not distinct keeps one such row per episode.
--   * reason, alternates, outside_window: carried by the seed files.
--   * seed: the seed content last loaded, so a re-run can tell new seed content
--     from an editor's change and never overwrites the second.
--   * guest_picked: the guest node was chosen by hand; re-runs leave it alone.

create table if not exists public.podcast_staging_intros (
  id uuid primary key default gen_random_uuid(),
  episode_id uuid not null references public.podcast_staging_episodes(id) on delete cascade,
  guest_node_id uuid references public.podcast_staging_nodes(id) on delete set null,
  guest_picked boolean not null default false,
  guest_name text,                       -- as in the seed, kept even when unresolved
  subject_kind text not null default 'guest' check (subject_kind in ('guest','dedicated')),
  speaker_name text not null default 'Erik Traulsen',
  status text not null default 'found' check (status in ('found','none_found')),
  timestamp_seconds integer check (timestamp_seconds is null or timestamp_seconds >= 0),
  end_seconds integer check (end_seconds is null or end_seconds >= 0),
  excerpt text,
  confidence text check (confidence is null or confidence in ('high','low')),
  notes text,
  reason text,                           -- why none was found
  alternates jsonb not null default '[]',
  outside_window boolean not null default false,
  seed jsonb not null default '{}',
  decision text not null default 'pending'
    check (decision in ('pending','approved','trimmed')),
  revision_pending jsonb,                -- new seed content for a row a person has acted on
  published_intro_id uuid,               -- set by Phase 3
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (episode_id, guest_name),
  check (status = 'none_found' or (guest_name is not null and excerpt is not null and timestamp_seconds is not null and end_seconds is not null))
);

create index if not exists podcast_staging_intros_node on public.podcast_staging_intros (guest_node_id);

alter table public.podcast_staging_intros enable row level security;
revoke all on public.podcast_staging_intros from anon, authenticated;

-- The Intros tab filters, sorts and pages in one query. overlap_count is D12:
-- staged stories that start inside the intro's window, or up to ten seconds
-- before it (an introduction story is often stamped a line or two early).
create or replace view public.podcast_staging_intro_list
with (security_invoker = true) as
select i.id, i.episode_id, i.guest_node_id, i.guest_picked, i.guest_name, i.subject_kind,
       i.speaker_name, i.status, i.timestamp_seconds, i.end_seconds, i.excerpt, i.confidence,
       i.notes, i.reason, i.alternates, i.outside_window, i.decision, i.revision_pending,
       i.published_intro_id, i.decided_by, i.decided_at,
       e.archive_label, e.guest as episode_guest, e.episode_name, e.air_date, e.video_id, e.episode_event_id,
       n.name as node_name, n.decision as node_decision, n.subject_id as node_subject_id,
       (select count(*) from public.podcast_staging_stories s
         where s.episode_id = i.episode_id
           and s.timestamp_seconds >= i.timestamp_seconds - 10
           and s.timestamp_seconds < i.end_seconds) as overlap_count
from public.podcast_staging_intros i
join public.podcast_staging_episodes e on e.id = i.episode_id
left join public.podcast_staging_nodes n on n.id = i.guest_node_id;

revoke all on public.podcast_staging_intro_list from anon, authenticated;
