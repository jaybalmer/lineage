/**
 * people.added_by on every person scripts/link-event-results.mjs creates, by the
 * table it was linking. Rollback keys on these. Alone in this file so the person
 * page can read them without bundling the matcher.
 */
export const LINKER_ADDED_BY = {
  event_results: "script:link-event-results",
  event_credits: "script:link-event-credits",
} as const

/**
 * claims.asserted_by on every competed_at claim scripts/tag-result-competitors.mjs
 * writes. Not a member, so nobody earns tokens for it. The feed leaves these out:
 * a bulk import would otherwise bury what members just added.
 */
export const RESULT_TAG_ASSERTER = "script:tag-result-competitors"

/** Names that belong to more than one real rider. Only a person can tell which. */
export const SHARED_NAMES: ReadonlySet<string> = new Set(["jeremy jones"])
