// Story Guide Phase 2: turn approved draft items into request bodies for the
// existing live write routes. Claims go through POST /api/claims and stories
// through POST /api/stories, so tag_event pairing, token awards and the
// constellation invalidation run exactly as they do for a hand-entered item
// (brief, Phase 2 "Review and save"). Nothing here writes; it only plans.
//
// No path-alias imports, so the node tests can load it directly.

import type { DraftItem, MatchType } from "./types"

export type ExistingClaim = { object_id: string; predicate: string }

/** Default predicate per kind, used when the guide did not set one. */
export const DEFAULT_PREDICATE: Record<string, string> = {
  place: "rode_at",
  board: "owned_board",
  person: "rode_with",
  event: "competed_at",
  org: "sponsored_by",
}

export const PREDICATE_CHOICES: Record<string, string[]> = {
  place: ["rode_at", "worked_at"],
  board: ["owned_board"],
  person: ["rode_with", "coached_by", "shot_by"],
  event: ["competed_at", "spectated_at", "organized_at"],
  org: ["sponsored_by", "worked_at", "part_of_team", "fan_of"],
}

export type ItemState =
  | "ready" // will save
  | "saved" // already saved from the draft
  | "on_timeline" // the same thing is already on their timeline
  | "needs_match" // a place, person, brand, event or board with no catalog match
  | "needs_year" // a story with no year (D7: stories stay in the draft until dated)
  | "note" // nothing to save on its own

export const isStoryKind = (k: string) => k === "story" || k === "now"

export function itemState(i: DraftItem, existing: ExistingClaim[]): ItemState {
  if (i.status === "saved") return "saved"
  if (isStoryKind(i.kind)) return i.start_year ? "ready" : "needs_year"
  if (!i.matched_id || !i.matched_type) return "needs_match"
  const predicate = i.predicate ?? DEFAULT_PREDICATE[i.kind]
  if (existing.some((c) => c.object_id === i.matched_id && c.predicate === predicate)) return "on_timeline"
  return "ready"
}

export type ClaimPlan = { items: DraftItem[]; body: Record<string, unknown> }
export type StoryPlan = { item: DraftItem; body: Record<string, unknown>; dropped: string[] }

const yr = (y: number | null) => (y ? String(y) : null)

/** Send It DB Part C (C5): the tray pick of the first item in the group that has one. */
function senditPickOf(its: DraftItem[]): Record<string, unknown> {
  const p = its.find((i) => i.senditdb_id)
  return p ? { senditdb_id: p.senditdb_id, senditdb_variant_key: p.senditdb_variant_key } : {}
}

/**
 * Claims for the chosen matched items. Two items matched to the same catalog
 * thing with the same predicate become one claim spanning both (the Westbeach
 * Classic per year is a different event each year, so those stay separate).
 */
export function planClaims(items: DraftItem[], meId: string, newId: () => string): ClaimPlan[] {
  const groups = new Map<string, DraftItem[]>()
  for (const i of items) {
    if (isStoryKind(i.kind) || !i.matched_id || !i.matched_type) continue
    const key = `${i.matched_type}:${i.matched_id}:${i.predicate ?? DEFAULT_PREDICATE[i.kind]}`
    groups.set(key, [...(groups.get(key) ?? []), i])
  }
  return [...groups.values()].map((its) => {
    const first = its[0]
    const predicate = first.predicate ?? DEFAULT_PREDICATE[first.kind]
    const starts = its.map((i) => i.start_year).filter((y): y is number => !!y)
    const ends = its.map((i) => i.end_year ?? i.start_year).filter((y): y is number => !!y)
    const start = starts.length ? Math.min(...starts) : null
    const end = ends.length ? Math.max(...ends) : null
    const visibility = its.some((i) => i.visibility === "private") ? "private" : its.some((i) => i.visibility === "shared") ? "shared" : "public"
    return {
      items: its,
      body: {
        id: newId(),
        subject_id: meId,
        subject_type: "person",
        predicate,
        object_id: first.matched_id,
        object_type: first.matched_type as MatchType,
        start_date: yr(start),
        end_date: end && end !== start ? yr(end) : null,
        approximate: its.some((i) => i.approximate),
        visibility,
        confidence: "self-reported",
        ...(predicate === "owned_board" ? { board_relationship: "rode", ...senditPickOf(its) } : {}),
        note: "Added with the Story Guide",
      },
    }
  })
}

/**
 * A story body for POST /api/stories. Links to matched draft items become the
 * story's place, event, brand, boards and riders; links to unmatched items are
 * reported in `dropped` so the screen can say so.
 */
export function planStory(story: DraftItem, all: DraftItem[], meId: string): StoryPlan {
  const byId = new Map(all.map((i) => [i.id, i]))
  const linked = story.links.map((l) => byId.get(l)).filter((i): i is DraftItem => !!i && i.status !== "removed")
  // Items that link to the story count too (a place recorded "with" the story).
  for (const i of all) if (i.status !== "removed" && i.links.includes(story.id) && !linked.includes(i)) linked.push(i)
  const matched = linked.filter((i) => i.matched_id && i.matched_type)
  const firstOf = (t: MatchType) => matched.find((i) => i.matched_type === t)?.matched_id ?? null
  const ids = (t: MatchType) => [...new Set(matched.filter((i) => i.matched_type === t).map((i) => i.matched_id!))]
  return {
    item: story,
    dropped: linked.filter((i) => !(i.matched_id && i.matched_type) && !isStoryKind(i.kind)).map((i) => i.name),
    body: {
      title: story.name,
      body: story.body?.trim() || story.name,
      story_date: `${story.start_year}-01-01`,
      date_precision: "year",
      visibility: story.visibility,
      on_timeline: story.on_timeline,
      linked_place_id: firstOf("place"),
      linked_event_id: firstOf("event"),
      linked_org_id: firstOf("org"),
      board_ids: ids("board"),
      rider_ids: ids("person").filter((id) => id !== meId),
      photos: story.photos.map((url, k) => ({ url, sort_order: k })),
      youtube_url: story.youtube_url || null,
      url: story.link_url || null,
    },
  }
}
