-- Story Guide test mode: an episode about any subject, disconnected from the
-- snowboard archive. Null = a normal Story Guide session. Items written in a
-- session with a subject are left out of the person's draft and review.
alter table story_guide_sessions add column if not exists subject text;
