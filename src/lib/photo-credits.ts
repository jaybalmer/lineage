// Photographer credits on stories. A tagged person is in the story, took its
// photos, or both (story_riders.credit). `story.rider_ids` still lists everyone
// tagged; `story.photo_credits` marks the ones who took photos, so an absent
// entry means a plain rider tag. Safe to import from client components.
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Story, StoryCredit, StoryPhotoCredits } from "@/types"

type Credited = Pick<Story, "photo_credits">

export function creditOf(story: Credited, personId: string): StoryCredit {
  return story.photo_credits?.[personId] ?? "rider"
}

export const tookPhotos = (credit: StoryCredit) => credit !== "rider"
export const isInStory = (credit: StoryCredit) => credit !== "photographer"

export function isStoryCredit(value: unknown): value is StoryCredit {
  return value === "rider" || value === "photographer" || value === "both"
}

/** A new credits map with one person's credit set. */
export function withCredit(
  credits: StoryPhotoCredits | undefined,
  personId: string,
  credit: StoryCredit,
): StoryPhotoCredits {
  const next = { ...(credits ?? {}) }
  if (credit === "rider") delete next[personId]
  else next[personId] = credit
  return next
}

/** The credit for one person in a request body's photo_credits map. */
export function creditFromBody(raw: unknown, personId: string): StoryCredit {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>)[personId] : undefined
  return isStoryCredit(value) ? value : "rider"
}

/**
 * Credits for tags the caller already read through story_riders_public. This
 * reads the base table (the view has no credit column), so it is limited to
 * the pairs passed in: a hidden or declined tag's credit never leaves here.
 * An error degrades to no credits, never to a failed story list.
 */
export async function loadPhotoCredits(
  db: SupabaseClient,
  visible: { story_id: string; rider_id: string }[],
): Promise<Map<string, StoryPhotoCredits>> {
  const out = new Map<string, StoryPhotoCredits>()
  if (visible.length === 0) return out
  const shown = new Set(visible.map((r) => `${r.story_id}:${r.rider_id}`))
  const { data, error } = await db
    .from("story_riders")
    .select("story_id, rider_id, credit")
    .in("story_id", [...new Set(visible.map((r) => r.story_id))])
    .neq("credit", "rider")
  if (error) {
    console.error("[photo-credits] read failed:", error.message)
    return out
  }
  for (const r of (data ?? []) as { story_id: string; rider_id: string; credit: "photographer" | "both" }[]) {
    if (!shown.has(`${r.story_id}:${r.rider_id}`)) continue
    out.set(r.story_id, { ...(out.get(r.story_id) ?? {}), [r.rider_id]: r.credit })
  }
  return out
}
