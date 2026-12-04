-- Story Guide path editing: the approve check column on the path.
-- null = not decided yet, true or false = set by the person in the guide.
-- Review starts its selection from it. Additive; ITEM_COLUMNS selects it, so
-- apply before the code merges.
alter table story_guide_items add column if not exists approved boolean;
