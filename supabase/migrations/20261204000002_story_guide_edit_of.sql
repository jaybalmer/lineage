-- Story Guide Part B (features/story-guide-podcast-feel-brief-v1.md, B4):
-- a draft item can be an edit to a live row instead of a new one. edit_of
-- holds "claim:<claims.id>" or "story:<stories.id>"; on approve, review
-- PATCHes that row instead of inserting a second one. Additive, nullable.
alter table story_guide_items add column if not exists edit_of text;
