// Shared by the member "Name who it is" (POST /api/me/mentions/[id]) and the
// editor Reassign on /admin/mentions/refuted: hand a refuted archive mention
// on to the rider it really is, as a published copy that points back at the
// refuted row (reassigned_from, cascade delete).

import type { SupabaseClient } from "@supabase/supabase-js"
import { revalidateTag } from "next/cache"
import { FNRAD_ARCHIVE_TAG } from "@/lib/fnrad-archive-shared"
import { invalidateStoryGraph } from "@/lib/story-graph-invalidate"

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type HandOffSource = {
  id: string
  episode_event_id: string
  timestamp_seconds: number | null
  excerpt: string | null
  story_title: string | null
  story_start_year: number | null
  story_end_year: number | null
}

export const HANDOFF_COLS = "id, episode_event_id, timestamp_seconds, excerpt, story_title, story_start_year, story_end_year"

/** Drop the caches that hold published mentions. Never throws. */
export function dropMentionCaches() {
  try {
    revalidateTag(FNRAD_ARCHIVE_TAG, { expire: 0 })
  } catch (e) {
    console.error("[mentions] archive invalidation failed", e)
  }
  invalidateStoryGraph()
}

/** A rider by id from people or profiles. Ids are text and mixed-shape, so
 *  profiles is only asked for uuid-shaped ids (never cast). */
export async function findRider(db: SupabaseClient, personId: string): Promise<{ id: string; display_name: string | null } | null> {
  const { data: person } = await db.from("people").select("id, display_name").eq("id", personId).maybeSingle()
  if (person) return person as { id: string; display_name: string | null }
  if (!UUID_RE.test(personId)) return null
  const { data: profile } = await db.from("profiles").select("id, display_name").eq("id", personId).maybeSingle()
  return (profile as { id: string; display_name: string | null } | null) ?? null
}

export type HandOffResult =
  | { ok: true; handed_on: "sent" | "already_there"; handed_to: string }
  | { ok: false; status: number; error: string }

/**
 * Insert the published copy for personId. Refuses a second copy of the same
 * refuted row and a rider that does not exist. A person already on that
 * moment (23505 on mentions_dedupe) inserts nothing and reports it.
 * The caller checks who may do this and that the source is refuted.
 */
export async function handOnMention(db: SupabaseClient, src: HandOffSource, personId: string, byUserId: string): Promise<HandOffResult> {
  const { count } = await db.from("mentions").select("id", { count: "exact", head: true }).eq("reassigned_from", src.id)
  if (count) return { ok: false, status: 409, error: "This one has already been sent on." }
  const named = await findRider(db, personId)
  if (!named) return { ok: false, status: 400, error: "That rider is not in Linestry." }
  const { error } = await db.from("mentions").insert({
    episode_event_id: src.episode_event_id,
    subject_type: "person",
    subject_id: personId,
    timestamp_seconds: src.timestamp_seconds,
    excerpt: src.excerpt,
    story_title: src.story_title,
    story_start_year: src.story_start_year,
    story_end_year: src.story_end_year,
    status: "published",
    created_by: byUserId,
    reassigned_from: src.id,
  })
  const name = named.display_name ?? "them"
  if (error) {
    if (error.code === "23505") return { ok: true, handed_on: "already_there", handed_to: name }
    return { ok: false, status: 500, error: error.message }
  }
  dropMentionCaches()
  return { ok: true, handed_on: "sent", handed_to: name }
}
