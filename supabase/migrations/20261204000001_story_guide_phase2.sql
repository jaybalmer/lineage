-- Story Guide prototype, Phase 2 (features/story-guide-prototype-brief-v1.md):
-- review and save, wrap-up media. Additive columns on story_guide_items only
-- (a Phase 1 table); every column has a default or is nullable, so existing
-- rows and the Phase 1 code are unaffected.

alter table story_guide_items
  add column saved_ref text,                                  -- claim id or story id once saved
  add column saved_at timestamptz,
  add column visibility text not null default 'public',       -- public | shared | private, chosen at review
  add column on_timeline boolean not null default true,       -- stories: show on the author's timeline
  add column photos jsonb not null default '[]'::jsonb,       -- story photo URLs (story-images bucket)
  add column youtube_url text,
  add column link_url text;
