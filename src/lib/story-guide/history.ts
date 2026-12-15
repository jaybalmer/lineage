// Story Guide Part B: start every session from what the archive already holds
// on the person (features/story-guide-podcast-feel-brief-v1.md, B1 to B4).
//
// Their live claims, stories and archive mentions become items with status
// "live" that sit in front of the draft on both views. They are never stored
// in story_guide_items and never re-saved as new rows. A change to one (an end
// year, a corrected start year, a story's title) becomes an edit row in the
// draft (edit_of = "claim:<id>" or "story:<id>"); review shows it as a change
// and, on approve, PATCHes the live row.
//
// No path-alias imports, so the node tests can load it directly.

import type { DraftItem, ItemKind, LiveMeta, LiveSource, MatchType } from "./types"

export type RawClaim = {
  id: string
  subject_id: string
  predicate: string
  object_id: string | null
  object_type: string | null
  start_date: string | null
  end_date: string | null
  approximate: boolean | null
  asserted_by: string | null
  visibility: string | null
  tag_event_id: string | null
  /** Status of the paired tag_event, when there is one. */
  tag_status?: string | null
}

export type RawStory = {
  id: string
  title: string | null
  body: string | null
  story_date: string | null
  linked_place_id: string | null
  linked_event_id: string | null
  linked_org_id: string | null
  visibility: string | null
  on_timeline: boolean | null
}

export type RawMention = { id: string; episode: string; story_title: string | null; excerpt: string | null; year: number | null; confirmed?: boolean }

/** The four-digit year at the start of a claim or story date ("1986-03" is 1986). */
export const yearOf = (d: string | null | undefined): number | null => {
  const m = typeof d === "string" ? d.match(/^(\d{4})/) : null
  return m ? Number(m[1]) : null
}

const KIND_OF_TYPE: Record<string, MatchType> = { place: "place", org: "org", event: "event", board: "board", person: "person" }

/** Predicates for things that last, which want a start and an end (brief A4). */
export const LASTING = new Set(["sponsored_by", "part_of_team", "worked_at", "rode_at", "coached_by"])

export const liveId = (ref: string) => `live:${ref}`

type LiveFields = Partial<DraftItem> & Pick<DraftItem, "kind" | "name">

function liveItem(ref: string, source: LiveSource, confirmed: boolean, f: LiveFields, extra: Partial<LiveMeta> = {}): DraftItem {
  const item: DraftItem = {
    id: liveId(ref),
    session_id: "",
    matched_type: null,
    matched_id: null,
    match_confirmed: confirmed,
    predicate: null,
    start_year: null,
    end_year: null,
    approximate: false,
    body: null,
    links: [],
    status: "live",
    created_at: "",
    visibility: "public",
    on_timeline: true,
    photos: [],
    youtube_url: null,
    link_url: null,
    saved_ref: null,
    edit_of: null,
    approved: null,
    senditdb_id: null,
    senditdb_variant_key: null,
    ...f,
  }
  item.live = {
    ref,
    source,
    confirmed,
    tag_event_id: null,
    edit_id: null,
    before: { name: item.name, start_year: item.start_year, end_year: item.end_year, approximate: item.approximate, body: item.body, match_confirmed: item.match_confirmed },
    ...extra,
  }
  return item
}

const vis = (v: string | null | undefined): DraftItem["visibility"] => (v === "private" || v === "shared" ? v : "public")
const byYearThenName = (a: DraftItem, b: DraftItem) => (a.start_year ?? 9999) - (b.start_year ?? 9999) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)

/**
 * The person's history as live items, in a fixed order (claims, then stories,
 * then mentions, each by year then name) so the browser and the server give
 * the same handles to the same items.
 */
export function buildHistory(input: { meId: string; claims: RawClaim[]; stories: RawStory[]; mentions: RawMention[]; names: Record<string, string> }): DraftItem[] {
  const { meId, names } = input
  const claims: DraftItem[] = []
  const seen = new Set<string>()
  for (const c of input.claims) {
    if (seen.has(c.id)) continue
    seen.add(c.id)
    // A claim about them, or a rode_with someone else recorded with them as the object.
    const aboutMe = c.subject_id === meId
    const otherId = aboutMe ? c.object_id : c.subject_id
    const type = aboutMe ? KIND_OF_TYPE[c.object_type ?? ""] : c.predicate === "rode_with" ? "person" : undefined
    if (!type || !otherId || otherId === meId) continue
    const own = c.asserted_by === meId
    const confirmed = own || c.tag_status === "approved"
    const start = yearOf(c.start_date)
    const end = yearOf(c.end_date)
    claims.push(
      liveItem(
        `claim:${c.id}`,
        own ? "self" : "tag",
        confirmed,
        {
          kind: type as ItemKind,
          name: names[otherId] ?? `Unnamed ${type}`,
          matched_type: type,
          matched_id: otherId,
          predicate: c.predicate,
          start_year: start,
          end_year: end && end !== start ? end : null,
          approximate: c.approximate === true,
          visibility: vis(c.visibility),
        },
        { tag_event_id: !confirmed && c.tag_status === "pending" ? c.tag_event_id : null, start_date: c.start_date, end_date: c.end_date },
      ),
    )
  }
  claims.sort(byYearThenName)

  const claimByObject = new Map<string, string>()
  for (const c of claims) if (c.matched_id && !claimByObject.has(c.matched_id)) claimByObject.set(c.matched_id, c.id)

  // Stories they wrote but kept off their timeline (posts about people and
  // places they are not part of) are not their history: left out (Jay, Dec 4).
  const stories = input.stories
    .filter((s) => s.on_timeline !== false)
    .map((s) =>
      liveItem(`story:${s.id}`, "self", true, {
        kind: "story",
        name: s.title?.trim() || (s.body ?? "").trim().slice(0, 60) || "Untitled story",
        start_year: yearOf(s.story_date),
        body: s.body ?? null,
        links: [s.linked_place_id, s.linked_event_id, s.linked_org_id].map((id) => (id ? claimByObject.get(id) : undefined)).filter((x): x is string => !!x),
        visibility: vis(s.visibility),
        on_timeline: s.on_timeline !== false,
      }),
    )
    .sort(byYearThenName)

  const mentions = input.mentions
    .map((m) =>
      liveItem(`mention:${m.id}`, "mention", Boolean(m.confirmed), {
        kind: "story",
        name: m.story_title?.trim() || `Mentioned on ${m.episode}`,
        start_year: m.year,
        approximate: true,
        body: m.excerpt,
      }),
    )
    .sort(byYearThenName)

  return [...claims, ...stories, ...mentions]
}

/** A live item with an edit row's values laid over it. */
export function applyEdit(h: DraftItem, e: DraftItem): DraftItem {
  return {
    ...h,
    name: e.name,
    start_year: e.start_year,
    end_year: e.end_year,
    approximate: e.approximate,
    body: e.body,
    match_confirmed: e.match_confirmed,
    approved: e.approved ?? null,
    live: { ...h.live!, edit_id: e.id },
  }
}

/**
 * History first, then the draft. Edit rows lay over the live item they edit
 * (and are not listed themselves); applied or orphaned edits drop out. A draft
 * item already saved to the timeline drops out when its live row is in the
 * history, so nothing shows twice.
 */
export function mergeHistory(history: DraftItem[], draft: DraftItem[]): DraftItem[] {
  const out = history.map((h) => ({ ...h }))
  const at = new Map(out.map((h, k) => [h.live?.ref ?? "", k]))
  const rest: DraftItem[] = []
  for (const d of draft) {
    if (d.edit_of) {
      const k = at.get(d.edit_of)
      if (k !== undefined && d.status === "draft") out[k] = applyEdit(out[k], d)
      continue
    }
    if (d.status === "saved" && d.saved_ref && (at.has(`claim:${d.saved_ref}`) || at.has(`story:${d.saved_ref}`))) continue
    // A saved story they kept off their timeline is not on the path either.
    if (d.status === "saved" && d.kind === "story" && d.on_timeline === false) continue
    rest.push(d)
  }
  return [...out, ...rest]
}

export type EditKind = "claim" | "story" | "mention"
export const editKindOf = (i: DraftItem): EditKind | null => (i.live ? (i.live.ref.split(":")[0] as EditKind) : null)
const refId = (ref: string) => ref.slice(ref.indexOf(":") + 1)

/** Which fields of a live item the guide or a card may change (B3, B4). */
export function editableFields(i: DraftItem): Set<string> {
  if (!i.live) return new Set()
  if (i.live.source === "mention") return new Set()
  if (i.live.source === "tag") return new Set(["match_confirmed", "approved"])
  if (editKindOf(i) === "story") return new Set(["name", "body", "start_year", "approximate", "approved"])
  return new Set(["start_year", "end_year", "approximate", "approved"])
}

/** Why a change to a live item is refused, or null when it is allowed. */
export function refuseEdit(i: DraftItem, fields: string[]): string | null {
  if (!i.live) return null
  const ok = editableFields(i)
  const bad = fields.filter((f) => !ok.has(f))
  if (!bad.length) return null
  if (i.live.source === "mention") return "That is an archive mention, not something on their timeline. If they tell it, record it as a new story item. If it is wrong, accept that and move on: they can press Not me on the episode page."
  if (i.live.source === "tag") return "Someone else added that one, so only they can change it. If the guest says it is right, call update_item with match_confirmed true. If it is wrong, accept it and move on: they can decline it in their tags inbox."
  return "That is already on their timeline. Only its years (and a story's title and text) can be changed here. If this is a different thing, add a new item."
}

const changed = (a: unknown, b: unknown) => (a ?? null) !== (b ?? null)

/** True when a live item carries an edit that differs from the timeline. */
export function hasChange(i: DraftItem): boolean {
  if (!i.live?.edit_id) return false
  const b = i.live.before
  return (
    changed(i.name, b.name) || changed(i.start_year, b.start_year) || changed(i.end_year, b.end_year) ||
    changed(i.approximate, b.approximate) || changed(i.body, b.body) || changed(i.match_confirmed, b.match_confirmed)
  )
}

const span = (s: number | null, e: number | null) => (s ? (e && e !== s ? `${s} to ${e}` : `${s}`) : "no year")

/** The change in a few words, for review ("1994 to 1994 to 1999"). */
export function describeChange(i: DraftItem): string[] {
  if (!i.live) return []
  const b = i.live.before
  const out: string[] = []
  if (changed(i.name, b.name)) out.push(`Title: "${b.name}" to "${i.name}"`)
  if (changed(i.start_year, b.start_year) || changed(i.end_year, b.end_year)) out.push(`Years: ${span(b.start_year, b.end_year)} to ${span(i.start_year, i.end_year)}`)
  if (changed(i.approximate, b.approximate)) out.push(i.approximate ? "Marked as a best guess" : "Marked as sure")
  if (changed(i.body, b.body)) out.push("Story text changed")
  if (changed(i.match_confirmed, b.match_confirmed) && i.match_confirmed) out.push("Confirmed by you")
  return out
}

export type EditPlan =
  | { kind: "claim"; id: string; body: Record<string, unknown> }
  | { kind: "story"; id: string; changes: StoryChanges }
  | { kind: "confirm"; tag_event_id: string }

export type StoryChanges = { title?: string; body?: string; year?: number }

/** What to send for an approved change to a live item, or null for nothing. */
export function planEdit(i: DraftItem): EditPlan | null {
  if (!i.live || !hasChange(i)) return null
  const b = i.live.before
  const kind = editKindOf(i)
  if (i.live.source === "tag") {
    return i.match_confirmed && !b.match_confirmed && i.live.tag_event_id ? { kind: "confirm", tag_event_id: i.live.tag_event_id } : null
  }
  if (i.live.source !== "self") return null
  if (kind === "claim") {
    const body: Record<string, unknown> = {}
    const startMoved = changed(i.start_year, b.start_year)
    if (startMoved) body.start_date = i.start_year ? String(i.start_year) : null
    if (startMoved || changed(i.end_year, b.end_year)) {
      const end = i.end_year && i.start_year && i.end_year > i.start_year ? i.end_year : null
      // Keep a stored end with a month ("1990-04") when its year is unchanged.
      body.end_date = end ? (end === yearOf(i.live.end_date) ? i.live.end_date : String(end)) : null
    }
    if (changed(i.approximate, b.approximate)) body.approximate = i.approximate
    return Object.keys(body).length ? { kind: "claim", id: refId(i.live.ref), body } : null
  }
  if (kind === "story") {
    const changes: StoryChanges = {}
    if (changed(i.name, b.name) && i.name.trim()) changes.title = i.name.trim()
    if (changed(i.body, b.body) && i.body?.trim()) changes.body = i.body.trim()
    if (changed(i.start_year, b.start_year) && i.start_year) changes.year = i.start_year
    return Object.keys(changes).length ? { kind: "story", id: refId(i.live.ref), changes } : null
  }
  return null
}

/**
 * The full PATCH /api/stories body for a change to one story. That route
 * replaces the story's boards, riders and photos with what it is sent, so
 * everything not being changed is sent back as it is (from GET /api/stories?id=).
 */
export function storyPatchBody(s: Record<string, unknown>, c: StoryChanges): Record<string, unknown> {
  const yearMoved = c.year !== undefined && c.year !== yearOf(s.story_date as string | null)
  return {
    id: s.id,
    title: c.title ?? s.title ?? null,
    body: c.body ?? s.body ?? "",
    story_date: yearMoved ? `${c.year}-01-01` : s.story_date,
    ...(yearMoved ? { date_precision: "year" } : s.date_precision ? { date_precision: s.date_precision } : {}),
    visibility: s.visibility ?? "public",
    on_timeline: s.on_timeline ?? true,
    linked_event_id: s.linked_event_id ?? null,
    linked_place_id: s.linked_place_id ?? null,
    linked_org_id: s.linked_org_id ?? null,
    board_ids: Array.isArray(s.board_ids) ? s.board_ids : [],
    rider_ids: Array.isArray(s.rider_ids) ? s.rider_ids : [],
    keep_photo_ids: Array.isArray(s.photos) ? (s.photos as { id: string }[]).map((p) => p.id) : [],
    new_photos: [],
    youtube_url: s.youtube_url ?? null,
    url: s.url ?? null,
  }
}

/**
 * Gaps in the history the draft gaps do not cover (B2): a lasting thing with
 * a start but no end, and things someone else added that they have not
 * confirmed. Undated live items are covered by findGaps.
 */
export function historyGapQuestions(items: DraftItem[], max = 4): string[] {
  const live = items.filter((i) => i.status === "live" && i.live)
  const out: string[] = []
  const open = live.filter((i) => i.live!.source === "self" && i.predicate && LASTING.has(i.predicate) && i.start_year && !i.end_year && i.kind !== "place")
  for (const i of open.slice(0, 2)) out.push(`when ${i.name} (${i.predicate!.replace(/_/g, " ")}, from ${i.start_year}) ended, or whether it is still going ("${i.name}, from '${String(i.start_year).slice(2)}. To what year?")`)
  const tags = live.filter((i) => i.live!.source === "tag" && !i.match_confirmed)
  for (const i of tags.slice(0, 1)) out.push(`whether ${i.name} (${(i.predicate ?? "").replace(/_/g, " ")}${i.start_year ? `, ${i.start_year}` : ""}) is right: someone else added it to their timeline and they have not confirmed it`)
  const mentions = live.filter((i) => i.live!.source === "mention")
  for (const i of mentions.slice(0, 1)) out.push(`the story behind the archive mention "${i.name}"${i.start_year ? ` (${i.start_year})` : ""}: not on their timeline yet`)
  return out.slice(0, max)
}

/** How a line in the guide's summary describes where an item stands. */
export function liveNote(i: DraftItem): string {
  if (!i.live) return ""
  if (i.live.source === "mention") return i.match_confirmed ? ", archive mention they confirmed is them (not on their timeline yet)" : ", archive mention (not on their timeline, unconfirmed)"
  if (i.live.source === "tag") return i.match_confirmed ? ", added by someone else, confirmed" : ", added by someone else, NOT confirmed yet"
  return hasChange(i) ? ", on their timeline, with a change waiting for their review" : ", on their timeline"
}
