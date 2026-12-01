-- merge_person_into: repoint event_credits.person_id (source intake PR 2).
--
-- event_credits.person_id has no FK, so a merge that forgets it leaves credits
-- pointing at a deleted ghost. Patches the LIVE definition rather than
-- restating 200 lines, and asserts the result.

do $patch$
declare
  v_fn     regprocedure := 'public.merge_person_into(text,text,text,uuid,boolean,text,uuid)'::regprocedure;
  v_def    text := pg_get_functiondef(v_fn);
  v_anchor text := E'    WITH d AS (DELETE FROM mentions m WHERE m.subject_id = p_ghost_id';
  v_block  text :=
    E'    WITH r AS (UPDATE event_credits SET person_id = p_canonical_id WHERE person_id = p_ghost_id RETURNING id)\n' ||
    E'    SELECT coalesce(jsonb_agg(id), ''[]''::jsonb) INTO v_ids_a FROM r;\n' ||
    E'    v_refs_repointed := v_refs_repointed || jsonb_build_object(''event_credits_person_id'', v_ids_a);\n\n';
begin
  if position('UPDATE event_credits SET person_id' in v_def) > 0 then
    return;
  end if;
  if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then
    raise exception 'merge_person_into: expected exactly one anchor, the function has drifted';
  end if;

  execute replace(v_def, v_anchor, v_block || v_anchor);

  v_def := pg_get_functiondef(v_fn);
  if position('UPDATE event_credits SET person_id = p_canonical_id WHERE person_id = p_ghost_id' in v_def) = 0
     or position(v_anchor in v_def) = 0 then
    raise exception 'merge_person_into: event_credits repoint missing after patch';
  end if;
end
$patch$;

