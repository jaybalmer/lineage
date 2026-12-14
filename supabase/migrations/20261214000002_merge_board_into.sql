-- ============================================================================
-- merge_board_into: fold a duplicate board into its survivor
-- ============================================================================
--
-- Modelled on merge_person_into (20260906000001). One logged, service-role-only
-- function that repoints every reference to the loser board onto the survivor,
-- carries a few catalog fields the survivor lacks, writes a board_merge_log
-- snapshot,
-- and hard-deletes the loser. p_dry_run = true (the default) runs the real write
-- path and rolls it back through a DRYRN savepoint, returning accurate counts.
--
-- Reference list verified against prod 2026-12-14 (Supabase MCP: pg_constraint
-- on boards, information_schema columns, and a scan of every text id column for
-- live board ids):
--   FK -> boards(id) ON DELETE CASCADE (repoint BEFORE the delete):
--     story_boards       PK (story_id, board_id)            dedup then repoint
--     board_sources      unique (board_id, coalesce(doc_id,''), coalesce(page,0), kind)
--                                                           dedup then repoint
--     board_links        unique (board_id, url)              dedup then repoint
--     board_image_votes  unique (board_id, user_id)          dedup then repoint
--     board_stories      no unique                           plain repoint
--   Text references, no FK:
--     claims.object_id (object_type='board', owned_board)    plain repoint. Write
--       to claims, never claims_public (Gotcha 9). tag_events.subject_id is the
--       tagged PERSON, and moment_ref holds claim/story/rider ids only, so no
--       tag_event row names a board.
--     community_boards   PK (community_id, board_id)         dedup then repoint
--     event_boards       PK (event_id, board_id)             dedup then repoint
--     mentions (subject_type='board') unique mentions_dedupe dedup then repoint
--     podcast_staging_nodes.subject_id (subject_type='board') plain repoint
--     story_guide_items.matched_id (matched_type='board')    plain repoint
--     story_guide_items.links (jsonb, quoted id)             text repoint
--   Deliberately NOT touched:
--     token_events.source_ref 'entity:<board id>': the contribution award for
--       adding the loser stays with the member who earned it. Repointing would
--       make a later survivor delete claw back two awards.
--     boards.model_id is a derived text key, nothing references a board by it.
--     public_stack_entries has no board entry_type.
--   Owned_board claims are repointed, never deleted: if one rider owns both
--   boards (claims_owned_board_uniq would collide) the merge raises
--   owned_board_conflict listing both claim ids, for an editor to resolve first.

-- Audit table. merge_log is person-shaped and its path CHECK only allows
-- 'claim_in_place' | 'merge', so board merges get their own log rather than a
-- change to a pre-existing constraint. Service-role only (RLS on, no policies).
CREATE TABLE IF NOT EXISTS public.board_merge_log (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loser_id                 text NOT NULL,
  loser_snapshot           jsonb NOT NULL,
  survivor_id              text NOT NULL,
  references_repointed     jsonb NOT NULL DEFAULT '{}'::jsonb,
  references_deduplicated  jsonb NOT NULL DEFAULT '{}'::jsonb,
  carried                  jsonb NOT NULL DEFAULT '{}'::jsonb,
  merged_by                uuid,
  merged_at                timestamptz NOT NULL DEFAULT now(),
  note                     text
);
CREATE INDEX IF NOT EXISTS board_merge_log_loser_idx ON public.board_merge_log (loser_id);
CREATE INDEX IF NOT EXISTS board_merge_log_survivor_idx ON public.board_merge_log (survivor_id);
ALTER TABLE public.board_merge_log ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.merge_board_into(
  p_loser    text,
  p_survivor text,
  p_admin_id uuid    DEFAULT NULL,
  p_dry_run  boolean DEFAULT true,
  p_note     text    DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_loser       boards%ROWTYPE;
  v_survivor    boards%ROWTYPE;
  v_snapshot    jsonb;
  v_repointed   jsonb := '{}'::jsonb;
  v_deduped     jsonb := '{}'::jsonb;
  v_carried     jsonb := '{}'::jsonb;
  v_dup_claims  jsonb;
  v_n           int;
  v_m           int;
BEGIN
  IF p_loser IS NULL OR p_survivor IS NULL OR p_loser = p_survivor THEN
    RAISE EXCEPTION 'bad_args: loser=% survivor=%', p_loser, p_survivor USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_loser FROM boards WHERE id = p_loser FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'loser_missing: boards.id=%', p_loser USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_survivor FROM boards WHERE id = p_survivor FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'survivor_missing: boards.id=%', p_survivor USING ERRCODE = 'P0002';
  END IF;

  -- Two different Send It DB records means these are not the same board.
  IF v_loser.senditdb_id IS NOT NULL AND v_survivor.senditdb_id IS NOT NULL
     AND v_loser.senditdb_id <> v_survivor.senditdb_id THEN
    RAISE EXCEPTION 'senditdb_conflict: loser=% survivor=%', v_loser.senditdb_id, v_survivor.senditdb_id
      USING ERRCODE = 'P0001';
  END IF;

  v_snapshot := to_jsonb(v_loser);

  BEGIN
    -- ── story_boards ────────────────────────────────────────────────────────
    DELETE FROM story_boards l WHERE l.board_id = p_loser
      AND EXISTS (SELECT 1 FROM story_boards s WHERE s.board_id = p_survivor AND s.story_id = l.story_id);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    UPDATE story_boards SET board_id = p_survivor WHERE board_id = p_loser;
    GET DIAGNOSTICS v_m = ROW_COUNT;
    v_deduped := v_deduped || jsonb_build_object('story_boards', v_n);
    v_repointed := v_repointed || jsonb_build_object('story_boards', v_m);

    -- ── board_sources ───────────────────────────────────────────────────────
    DELETE FROM board_sources l WHERE l.board_id = p_loser
      AND EXISTS (SELECT 1 FROM board_sources s WHERE s.board_id = p_survivor
        AND coalesce(s.doc_id, '') = coalesce(l.doc_id, '')
        AND coalesce(s.page, 0) = coalesce(l.page, 0)
        AND s.kind = l.kind);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    UPDATE board_sources SET board_id = p_survivor WHERE board_id = p_loser;
    GET DIAGNOSTICS v_m = ROW_COUNT;
    v_deduped := v_deduped || jsonb_build_object('board_sources', v_n);
    v_repointed := v_repointed || jsonb_build_object('board_sources', v_m);

    -- ── board_links ─────────────────────────────────────────────────────────
    DELETE FROM board_links l WHERE l.board_id = p_loser
      AND EXISTS (SELECT 1 FROM board_links s WHERE s.board_id = p_survivor AND s.url = l.url);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    UPDATE board_links SET board_id = p_survivor WHERE board_id = p_loser;
    GET DIAGNOSTICS v_m = ROW_COUNT;
    v_deduped := v_deduped || jsonb_build_object('board_links', v_n);
    v_repointed := v_repointed || jsonb_build_object('board_links', v_m);

    -- ── board_image_votes (survivor's vote wins) ────────────────────────────
    DELETE FROM board_image_votes l WHERE l.board_id = p_loser
      AND EXISTS (SELECT 1 FROM board_image_votes s WHERE s.board_id = p_survivor AND s.user_id = l.user_id);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    UPDATE board_image_votes SET board_id = p_survivor WHERE board_id = p_loser;
    GET DIAGNOSTICS v_m = ROW_COUNT;
    v_deduped := v_deduped || jsonb_build_object('board_image_votes', v_n);
    v_repointed := v_repointed || jsonb_build_object('board_image_votes', v_m);

    -- ── board_stories (legacy per-board stories) ────────────────────────────
    UPDATE board_stories SET board_id = p_survivor WHERE board_id = p_loser;
    GET DIAGNOSTICS v_m = ROW_COUNT;
    v_repointed := v_repointed || jsonb_build_object('board_stories', v_m);

    -- ── claims.object_id (owned_board) ──────────────────────────────────────
    -- claims_owned_board_uniq is unique on (subject_id, object_id) for top-level
    -- owned_board claims. If one rider owns both boards, refuse: the two claims
    -- carry their own dates, notes and tag_events, and choosing which to keep is
    -- an editor's call, not something to delete silently.
    SELECT coalesce(jsonb_agg(jsonb_build_object('subject_id', l.subject_id, 'loser_claim', l.id, 'survivor_claim', s.id)), '[]'::jsonb)
      INTO v_dup_claims
      FROM claims l JOIN claims s
        ON s.subject_id = l.subject_id AND s.object_id = p_survivor
       AND s.predicate = 'owned_board' AND s.parent_claim_id IS NULL
     WHERE l.object_id = p_loser AND l.predicate = 'owned_board' AND l.parent_claim_id IS NULL;
    IF v_dup_claims <> '[]'::jsonb THEN
      RAISE EXCEPTION 'owned_board_conflict: %', v_dup_claims::text USING ERRCODE = 'P0001';
    END IF;

    UPDATE claims SET object_id = p_survivor WHERE object_id = p_loser AND object_type = 'board';
    GET DIAGNOSTICS v_m = ROW_COUNT;
    v_repointed := v_repointed || jsonb_build_object('claims_object_id', v_m);

    -- ── community_boards ────────────────────────────────────────────────────
    DELETE FROM community_boards l WHERE l.board_id = p_loser
      AND EXISTS (SELECT 1 FROM community_boards s WHERE s.board_id = p_survivor AND s.community_id = l.community_id);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    UPDATE community_boards SET board_id = p_survivor WHERE board_id = p_loser;
    GET DIAGNOSTICS v_m = ROW_COUNT;
    v_deduped := v_deduped || jsonb_build_object('community_boards', v_n);
    v_repointed := v_repointed || jsonb_build_object('community_boards', v_m);

    -- ── event_boards ────────────────────────────────────────────────────────
    DELETE FROM event_boards l WHERE l.board_id = p_loser
      AND EXISTS (SELECT 1 FROM event_boards s WHERE s.board_id = p_survivor AND s.event_id = l.event_id);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    UPDATE event_boards SET board_id = p_survivor WHERE board_id = p_loser;
    GET DIAGNOSTICS v_m = ROW_COUNT;
    v_deduped := v_deduped || jsonb_build_object('event_boards', v_n);
    v_repointed := v_repointed || jsonb_build_object('event_boards', v_m);

    -- ── mentions (subject_type='board') ─────────────────────────────────────
    DELETE FROM mentions l WHERE l.subject_type = 'board' AND l.subject_id = p_loser
      AND EXISTS (SELECT 1 FROM mentions s WHERE s.subject_type = 'board' AND s.subject_id = p_survivor
        AND s.episode_event_id = l.episode_event_id
        AND coalesce(s.timestamp_seconds, -1) = coalesce(l.timestamp_seconds, -1));
    GET DIAGNOSTICS v_n = ROW_COUNT;
    UPDATE mentions SET subject_id = p_survivor WHERE subject_type = 'board' AND subject_id = p_loser;
    GET DIAGNOSTICS v_m = ROW_COUNT;
    v_deduped := v_deduped || jsonb_build_object('mentions', v_n);
    v_repointed := v_repointed || jsonb_build_object('mentions', v_m);

    -- ── podcast_staging_nodes ───────────────────────────────────────────────
    UPDATE podcast_staging_nodes SET subject_id = p_survivor WHERE subject_type = 'board' AND subject_id = p_loser;
    GET DIAGNOSTICS v_m = ROW_COUNT;
    v_repointed := v_repointed || jsonb_build_object('podcast_staging_nodes', v_m);

    -- ── story_guide_items (private drafts) ──────────────────────────────────
    UPDATE story_guide_items SET matched_id = p_survivor WHERE matched_type = 'board' AND matched_id = p_loser;
    GET DIAGNOSTICS v_m = ROW_COUNT;
    v_repointed := v_repointed || jsonb_build_object('story_guide_items_matched_id', v_m);

    UPDATE story_guide_items
       SET links = replace(links::text, to_jsonb(p_loser)::text, to_jsonb(p_survivor)::text)::jsonb
     WHERE links::text LIKE '%' || to_jsonb(p_loser)::text || '%';
    GET DIAGNOSTICS v_m = ROW_COUNT;
    v_repointed := v_repointed || jsonb_build_object('story_guide_items_links', v_m);

    -- ── Carry fields the survivor lacks ─────────────────────────────────────
    IF v_survivor.senditdb_id IS NULL AND v_loser.senditdb_id IS NOT NULL THEN
      UPDATE boards SET senditdb_id = v_loser.senditdb_id WHERE id = p_survivor;
      v_carried := v_carried || jsonb_build_object('senditdb_id', v_loser.senditdb_id);
    END IF;
    IF v_survivor.image_url IS NULL AND v_loser.image_url IS NOT NULL THEN
      UPDATE boards SET image_url = v_loser.image_url WHERE id = p_survivor;
      v_carried := v_carried || jsonb_build_object('image_url', v_loser.image_url);
    END IF;
    IF v_survivor.external_ref IS NULL AND v_loser.external_ref IS NOT NULL THEN
      UPDATE boards SET external_ref = v_loser.external_ref WHERE id = p_survivor;
      v_carried := v_carried || jsonb_build_object('external_ref', v_loser.external_ref);
    END IF;

    -- ── Log, then delete the loser ──────────────────────────────────────────
    INSERT INTO board_merge_log (
      loser_id, loser_snapshot, survivor_id,
      references_repointed, references_deduplicated, carried,
      merged_by, note
    ) VALUES (
      p_loser, v_snapshot, p_survivor,
      v_repointed, v_deduped, v_carried,
      p_admin_id, p_note
    );

    DELETE FROM boards WHERE id = p_loser;

    IF p_dry_run THEN
      RAISE EXCEPTION 'dry_run_rollback' USING ERRCODE = 'DRYRN';
    END IF;
  EXCEPTION
    WHEN SQLSTATE 'DRYRN' THEN
      NULL;
  END;

  RETURN jsonb_build_object(
    'path', 'board_merge',
    'dry_run', p_dry_run,
    'loser', p_loser,
    'survivor', p_survivor,
    'references_repointed', v_repointed,
    'references_deduplicated', v_deduped,
    'carried', v_carried
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.merge_board_into(text, text, uuid, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.merge_board_into(text, text, uuid, boolean, text) FROM anon, authenticated;

COMMENT ON FUNCTION public.merge_board_into IS
  'Folds a duplicate board into its survivor: repoints story_boards, board_sources, board_links, board_image_votes, board_stories, claims.object_id, community_boards, event_boards, mentions, podcast_staging_nodes and story_guide_items (deduping unique keys first), carries senditdb_id/image_url/external_ref when the survivor has none, logs to board_merge_log and hard-deletes the loser. p_dry_run=true (default) rolls everything back and returns the counts. Service-role only.';
