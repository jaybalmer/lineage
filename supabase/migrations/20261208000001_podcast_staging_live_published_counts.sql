-- Podcast archive staging: "published" counts mean live.
--
-- A story trimmed, held or restored after publish now sets its catalog
-- mentions to draft (PR #372) but keeps its staging pointer, so a count of
-- "published_mention_id is not null" kept counting it. published_story_count
-- now counts stories with at least one mention whose catalog row is published
-- right now.
--
-- CREATE OR REPLACE VIEW: every column keeps its name, order and type. The
-- added join is on mentions' primary key (at most one row per staged mention),
-- so every other count is unchanged. ready_count still keys off the pointer:
-- a drafted mention is not "ready to publish" again. Bodies copied from
-- 20261115000001 and 20261115000003 (matching the live definitions).

create or replace view public.podcast_staging_episode_stats
with (security_invoker = true) as
select e.id,
       count(distinct s.id)                                          as story_count,
       count(distinct s.id) filter (where s.decision = 'trimmed')   as trimmed_count,
       count(m.id)                                                   as mention_count,
       count(m.id) filter (where m.inferred)                         as inferred_count,
       e.archive_label,
       e.guest,
       e.episode_name,
       e.proposed_episode_number,
       e.air_date,
       e.video_id,
       e.status,
       e.episode_event_id,
       e.series_note,
       e.wave,
       count(distinct s.id) filter (where s.decision = 'pending')        as pending_count,
       count(distinct s.id) filter (where s.decision = 'approved')       as approved_count,
       count(distinct s.id) filter (where s.decision = 'hold_sensitive') as held_count,
       count(distinct s.id) filter (
         where s.decision = 'approved'
           and m.decision = 'inherit'
           and m.published_mention_id is null
           and n.decision = 'approved'
           and n.merged_into is null
       )                                                                  as ready_count,
       count(distinct s.id) filter (where pm.status = 'published')       as published_story_count
from public.podcast_staging_episodes e
left join public.podcast_staging_stories  s  on s.episode_id = e.id
left join public.podcast_staging_mentions m  on m.story_id = s.id
left join public.podcast_staging_nodes    n  on n.id = m.node_id
left join public.mentions                 pm on pm.id = m.published_mention_id
group by e.id;

revoke all on public.podcast_staging_episode_stats from anon, authenticated;

create or replace view public.podcast_staging_node_stats
with (security_invoker = true) as
select n.id,
       count(distinct s.episode_id)                                  as episode_count,
       count(distinct s.id)                                          as story_count,
       count(distinct s.id) filter (where s.decision <> 'trimmed')  as kept_story_count,
       count(m.id) filter (where m.inferred)                         as inferred_count,
       count(m.id)                                                   as mention_count,
       n.subject_type,
       n.name,
       n.normalized_name,
       n.resolution,
       n.subject_id,
       n.candidates,
       n.flags,
       n.decision,
       n.heard_as,
       n.merged_into,
       count(distinct s.id) filter (where s.decision = 'pending')        as pending_count,
       count(distinct s.id) filter (where s.decision = 'approved')       as approved_count,
       count(distinct s.id) filter (where s.decision = 'hold_sensitive') as held_count,
       count(distinct s.id) filter (where s.decision = 'trimmed')        as trimmed_count,
       count(distinct s.id) filter (
         where s.decision = 'approved'
           and m.decision = 'inherit'
           and m.published_mention_id is null
           and n.decision = 'approved'
           and n.merged_into is null
       )                                                                  as ready_count,
       count(distinct s.id) filter (where pm.status = 'published')       as published_story_count,
       count(distinct s.episode_id) filter (where s.decision <> 'trimmed')     as kept_episode_count
from public.podcast_staging_nodes n
left join public.podcast_staging_mentions m  on m.node_id = n.id
left join public.podcast_staging_stories  s  on s.id = m.story_id
left join public.mentions                 pm on pm.id = m.published_mention_id
group by n.id;

revoke all on public.podcast_staging_node_stats from anon, authenticated;
