-- merge_person_into: repoint introductions.subject_id.
--
-- introductions.subject_id has no FK, so a merge or a claim that forgets it
-- leaves a guest's card on a deleted person. Where both people already have an
-- introduction on the same episode, the canonical one stays. Patches the LIVE
-- definition rather than restating it, and asserts the result.

do $patch$
declare
  v_fn     regprocedure := 'public.merge_person_into(text,text,text,uuid,boolean,text,uuid)'::regprocedure;
  v_def    text := pg_get_functiondef(v_fn);
  v_anchor text := E'    WITH d AS (DELETE FROM mentions m WHERE m.subject_id = p_ghost_id';
  v_block  text :=
    E'    WITH d AS (DELETE FROM introductions i WHERE i.subject_id = p_ghost_id\n' ||
    E'       AND EXISTS (SELECT 1 FROM introductions c WHERE c.subject_id = p_canonical_id AND c.episode_event_id = i.episode_event_id) RETURNING id)\n' ||
    E'    SELECT coalesce(jsonb_agg(id), ''[]''::jsonb) INTO v_ids_b FROM d;\n' ||
    E'    v_refs_deduplicated := v_refs_deduplicated || jsonb_build_object(''introductions_subject_id'', v_ids_b);\n' ||
    E'    WITH r AS (UPDATE introductions SET subject_id = p_canonical_id WHERE subject_id = p_ghost_id RETURNING id)\n' ||
    E'    SELECT coalesce(jsonb_agg(id), ''[]''::jsonb) INTO v_ids_a FROM r;\n' ||
    E'    v_refs_repointed := v_refs_repointed || jsonb_build_object(''introductions_subject_id'', v_ids_a);\n\n';
begin
  if position('UPDATE introductions SET subject_id' in v_def) > 0 then
    return;
  end if;
  if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then
    raise exception 'merge_person_into: expected exactly one anchor, the function has drifted';
  end if;

  execute replace(v_def, v_anchor, v_block || v_anchor);

  v_def := pg_get_functiondef(v_fn);
  if position('UPDATE introductions SET subject_id = p_canonical_id WHERE subject_id = p_ghost_id' in v_def) = 0
     or position(v_anchor in v_def) = 0 then
    raise exception 'merge_person_into: introductions repoint missing after patch';
  end if;
end
$patch$;
