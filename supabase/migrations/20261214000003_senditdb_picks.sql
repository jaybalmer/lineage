-- Send It DB Part B: the exact Send It DB record and colourway a rider picked,
-- saved on each story board link and each My Boards (owned_board) claim.
-- Brief: ~/linestry-ops/briefs/senditdb-integration-brief-v1.md, B1 (D4).
--
-- GATED: the column adds are additive, but claims_public is a pre-existing view that
-- every public claims read goes through. It is rebuilt from the LIVE definition
-- (pg_get_viewdef on 2026-12-14) with the two new columns appended at the end, which
-- CREATE OR REPLACE VIEW allows. Nothing else in the body changes. Existing grants and
-- security_invoker are kept (CREATE OR REPLACE keeps grants; the option is restated).
--
-- HARD PRE-MERGE GATE: GET /api/stories selects story_boards.senditdb_id after this PR.
-- Apply and verify before merging.

alter table story_boards
  add column if not exists senditdb_id integer,
  add column if not exists senditdb_variant_key text;

alter table claims
  add column if not exists senditdb_id integer,
  add column if not exists senditdb_variant_key text;

create or replace view public.claims_public with (security_invoker = true) as
 select id,
    subject_id,
    subject_type,
    predicate,
    object_id,
    object_type,
    start_date,
    end_date,
    confidence,
    visibility,
    asserted_by,
    created_at,
    note,
    approximate,
    sources,
    division,
    result,
    community_id,
    tag_event_id,
    board_relationship,
    parent_claim_id,
    senditdb_id,
    senditdb_variant_key
   from claims c
  where tag_event_publicly_visible(tag_event_id);

-- Assertions after apply:
--   select column_name from information_schema.columns
--    where table_schema = 'public' and table_name = 'claims_public'
--      and column_name in ('senditdb_id', 'senditdb_variant_key');   -- expect 2 rows
--   select count(*) from claims_public;                               -- expect 3815 (count on 2026-12-14)
