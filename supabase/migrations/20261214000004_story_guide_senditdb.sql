-- Send It DB Part C (C1): the exact Send It DB record and colourway picked in
-- the Story Guide board tray, carried on the draft item until review saves it
-- onto the owned_board claim. Additive and nullable: existing rows and code are
-- unaffected. story_guide_items has no per-item extras column to reuse.
alter table story_guide_items
  add column if not exists senditdb_id integer,
  add column if not exists senditdb_variant_key text;
