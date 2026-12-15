// Server-only helpers for the Story Guide routes: field validation, the daily
// cap, and draft reads. All writes go to the story_guide_* tables only (D4).

import type { SupabaseClient } from "@supabase/supabase-js"
import { buildHistory, type RawClaim, type RawStory } from "./history"
import { DAILY_CAP_SECONDS, ITEM_KINDS, MATCH_TYPES, SESSION_CAP_SECONDS, emptyUsage, type DraftItem, type GuideUsage, type ItemPatch, type TranscriptLine } from "./types"

const PREDICATES = new Set([
  "rode_at", "worked_at", "sponsored_by", "part_of_team", "fan_of", "rode_with", "shot_by",
  "competed_at", "spectated_at", "organized_at", "owned_board", "coached_by", "organized", "located_at",
])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v)
const isLiveRef = (v: unknown): v is string => typeof v === "string" && /^live:(claim|story|mention):[^\s]{1,80}$/.test(v)

export const ITEM_COLUMNS =
  "id, session_id, kind, name, matched_type, matched_id, match_confirmed, predicate, start_year, end_year, approximate, body, links, status, created_at, visibility, on_timeline, photos, youtube_url, link_url, saved_ref, edit_of, approved, senditdb_id, senditdb_variant_key"

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null)
const webUrl = (v: unknown) => {
  const t = text(v, 500)
  return t && /^https?:\/\//i.test(t) ? t : null
}
const year = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 1900 && v <= 2100 ? v : null)

/** Whitelist the editable fields of an item. Unknown or invalid fields are dropped. */
export function cleanPatch(body: Record<string, unknown>): ItemPatch {
  const p: ItemPatch = {}
  if ("kind" in body && (ITEM_KINDS as readonly string[]).includes(body.kind as string)) p.kind = body.kind as DraftItem["kind"]
  if ("name" in body) {
    const n = text(body.name, 200)
    if (n) p.name = n
  }
  if ("matched_type" in body) p.matched_type = (MATCH_TYPES as readonly string[]).includes(body.matched_type as string) ? (body.matched_type as DraftItem["matched_type"]) : null
  if ("matched_id" in body) p.matched_id = text(body.matched_id, 80)
  if (!p.matched_id && "matched_id" in body) p.matched_type = null
  if ("match_confirmed" in body) p.match_confirmed = body.match_confirmed === true
  if ("predicate" in body) p.predicate = PREDICATES.has(body.predicate as string) ? (body.predicate as string) : null
  if ("start_year" in body) p.start_year = year(body.start_year)
  if ("end_year" in body) p.end_year = year(body.end_year)
  if ("approximate" in body) p.approximate = body.approximate !== false
  if ("body" in body) p.body = text(body.body, 8000)
  // Links point at draft items (uuid) or at live items (live:claim:<id>, Part B).
  if ("links" in body) p.links = Array.isArray(body.links) ? body.links.filter((l) => isUuid(l) || isLiveRef(l)).slice(0, 40) : []
  if ("status" in body && (body.status === "draft" || body.status === "removed" || body.status === "saved")) p.status = body.status
  if ("saved_ref" in body) p.saved_ref = text(body.saved_ref, 80)
  if ("visibility" in body && (body.visibility === "public" || body.visibility === "shared" || body.visibility === "private")) p.visibility = body.visibility
  if ("on_timeline" in body) p.on_timeline = body.on_timeline !== false
  if ("photos" in body) p.photos = Array.isArray(body.photos) ? body.photos.filter((u): u is string => typeof u === "string" && /^https:\/\//.test(u)).slice(0, 6) : []
  if ("youtube_url" in body) p.youtube_url = webUrl(body.youtube_url)
  if ("link_url" in body) p.link_url = webUrl(body.link_url)
  if ("edit_of" in body) p.edit_of = typeof body.edit_of === "string" && /^(claim|story):[^\s]{1,80}$/.test(body.edit_of) ? body.edit_of : null
  if ("approved" in body) p.approved = typeof body.approved === "boolean" ? body.approved : null
  // Send It DB Part C: shape only here; POST /api/claims checks both against the mirror on save.
  if ("senditdb_id" in body) p.senditdb_id = Number.isInteger(body.senditdb_id) && (body.senditdb_id as number) > 0 ? (body.senditdb_id as number) : null
  if ("senditdb_variant_key" in body) p.senditdb_variant_key = text(body.senditdb_variant_key, 80)
  return p
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0)

export function cleanUsage(v: unknown): GuideUsage {
  const u = emptyUsage()
  if (v && typeof v === "object") for (const k of Object.keys(u) as (keyof GuideUsage)[]) u[k] = num((v as Record<string, unknown>)[k])
  return u
}

export function cleanTranscript(v: unknown): TranscriptLine[] {
  if (!Array.isArray(v)) return []
  return v
    .slice(0, 2000)
    .map((l) => ({
      role: (l?.role === "guide" ? "guide" : "user") as TranscriptLine["role"],
      text: typeof l?.text === "string" ? l.text.slice(0, 4000) : "",
      at: typeof l?.at === "string" ? l.at.slice(0, 40) : "",
    }))
    .filter((l) => l.text)
}

/** Seconds a session row counts against the daily cap. An unfinished session
 *  counts its wall-clock time, capped at the session cap. */
export function countedSeconds(row: { status: string; seconds: number; started_at: string }, now = Date.now()): number {
  if (row.status !== "active") return Math.min(SESSION_CAP_SECONDS, row.seconds)
  return Math.min(SESSION_CAP_SECONDS, Math.max(0, Math.round((now - Date.parse(row.started_at)) / 1000)))
}

/** Seconds of voice time left for this user in the trailing 24 hours (D11). */
export async function remainingToday(db: SupabaseClient, userId: string): Promise<number> {
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
  const { data } = await db.from("story_guide_sessions").select("status, seconds, started_at").eq("user_id", userId).gte("started_at", since)
  const used = (data ?? []).reduce((s, r) => s + countedSeconds(r as { status: string; seconds: number; started_at: string }), 0)
  return Math.max(0, DAILY_CAP_SECONDS - used)
}

/** The caller's draft: every draft and saved item across their sessions, oldest
 *  first. Saved items stay so the person sees them checked off, and the guide
 *  knows they are captured. */
export async function loadDraft(db: SupabaseClient, userId: string): Promise<DraftItem[]> {
  // Test-mode sessions (a subject set) never feed the draft or review.
  const { data: tests } = await db.from("story_guide_sessions").select("id").eq("user_id", userId).not("subject", "is", null)
  const testIds = (tests ?? []).map((t) => t.id as string)
  let q = db
    .from("story_guide_items")
    .select(ITEM_COLUMNS)
    .eq("user_id", userId)
    .in("status", ["draft", "saved"])
  if (testIds.length) q = q.not("session_id", "in", `(${testIds.join(",")})`)
  const { data } = await q.order("created_at", { ascending: true }).order("id", { ascending: true })
  return ((data ?? []) as DraftItem[]).map((i) => ({ ...i, links: Array.isArray(i.links) ? i.links : [], photos: Array.isArray(i.photos) ? i.photos : [] }))
}

export type ArchiveMention = { id: string; episode: string; excerpt: string | null; story_title: string | null; year: number | null; seconds: number | null; confirmed: boolean }

/**
 * Published podcast mentions of this person (brief Phase 2 "Existing
 * mentions"). The person confirms or refutes them on the episode page
 * (POST /api/me/mentions/[id]); a refuted row is draft, so it drops out here.
 */
export async function loadMentions(db: SupabaseClient, userId: string): Promise<ArchiveMention[]> {
  const { data } = await db
    .from("mentions")
    .select("id, excerpt, story_title, story_start_year, timestamp_seconds, episode_event_id, confirmed_at")
    .eq("subject_type", "person")
    .eq("subject_id", userId)
    .eq("status", "published")
    .order("story_start_year", { ascending: true, nullsFirst: false })
    .limit(40)
  const rows = data ?? []
  if (!rows.length) return []
  const { data: eps } = await db.from("events").select("id, name").in("id", [...new Set(rows.map((r) => r.episode_event_id as string))])
  const epName = new Map((eps ?? []).map((e) => [e.id as string, e.name as string]))
  return rows.map((r) => ({
    id: r.id as string,
    episode: epName.get(r.episode_event_id as string) ?? "Podcast episode",
    excerpt: (r.excerpt as string | null) ?? null,
    story_title: (r.story_title as string | null) ?? null,
    year: (r.story_start_year as number | null) ?? null,
    seconds: (r.timestamp_seconds as number | null) ?? null,
    confirmed: Boolean(r.confirmed_at),
  }))
}

/** Exact count of the person's published archive mentions (the Sources count
 *  on the episode page). loadMentions is capped at 40 rows; this is not. */
export async function countMentions(db: SupabaseClient, userId: string): Promise<number> {
  const { count } = await db
    .from("mentions")
    .select("id", { count: "exact", head: true })
    .eq("subject_type", "person")
    .eq("subject_id", userId)
    .eq("status", "published")
  return count ?? 0
}

/**
 * The person's live history as items (Part B, brief B1): their claims, the
 * rode_with claims others recorded with them, their stories and their archive
 * mentions. Claims are read through claims_public (PB-009 view discipline), so
 * declined tags stay out. Names are resolved here so the guide's instructions
 * can use them.
 */
export async function loadHistory(db: SupabaseClient, userId: string, mentions: ArchiveMention[]): Promise<DraftItem[]> {
  const [claimsRes, storiesRes] = await Promise.all([
    db
      .from("claims_public")
      .select("id, subject_id, predicate, object_id, object_type, start_date, end_date, approximate, asserted_by, visibility, tag_event_id")
      .or(`subject_id.eq.${userId},and(object_id.eq.${userId},predicate.eq.rode_with)`)
      .limit(1000),
    db
      .from("stories")
      .select("id, title, body, story_date, linked_place_id, linked_event_id, linked_org_id, visibility, on_timeline")
      .eq("author_id", userId)
      .order("story_date", { ascending: true })
      .limit(300),
  ])
  if (claimsRes.error) console.warn("[story-guide] history claims:", claimsRes.error.message)
  if (storiesRes.error) console.warn("[story-guide] history stories:", storiesRes.error.message)
  const claims = (claimsRes.data ?? []) as RawClaim[]

  // Tag status for claims someone else added (confirmed once approved, B3).
  const tagIds = [...new Set(claims.filter((c) => c.asserted_by !== userId && c.tag_event_id).map((c) => c.tag_event_id as string))]
  if (tagIds.length) {
    const { data } = await db.from("tag_events").select("id, status").in("id", tagIds)
    const status = new Map((data ?? []).map((t) => [t.id as string, t.status as string]))
    for (const c of claims) if (c.tag_event_id) c.tag_status = status.get(c.tag_event_id) ?? null
  }

  // Names for every object (and for the other person on a rode_with tag).
  const ids: Record<string, Set<string>> = { place: new Set(), org: new Set(), event: new Set(), board: new Set(), person: new Set() }
  for (const c of claims) {
    if (c.subject_id === userId) {
      if (c.object_id && c.object_type && ids[c.object_type]) ids[c.object_type].add(c.object_id)
    } else ids.person.add(c.subject_id)
  }
  const names: Record<string, string> = {}
  const list = (s: Set<string>) => [...s]
  const [places, orgs, events, boards, people, profiles] = await Promise.all([
    ids.place.size ? db.from("places").select("id, name").in("id", list(ids.place)) : null,
    ids.org.size ? db.from("orgs").select("id, name").in("id", list(ids.org)) : null,
    ids.event.size ? db.from("events").select("id, name").in("id", list(ids.event)) : null,
    ids.board.size ? db.from("boards").select("id, brand, model, model_year").in("id", list(ids.board)) : null,
    ids.person.size ? db.from("people").select("id, display_name").in("id", list(ids.person)) : null,
    ids.person.size ? db.from("profiles").select("id, display_name").in("id", list(ids.person).filter(isUuid)) : null,
  ])
  for (const r of [places, orgs, events]) for (const row of r?.data ?? []) names[row.id as string] = row.name as string
  for (const row of boards?.data ?? []) names[row.id as string] = [row.brand, row.model].filter(Boolean).join(" ") + (row.model_year ? ` (${row.model_year})` : "")
  for (const r of [people, profiles]) for (const row of r?.data ?? []) if (row.display_name) names[row.id as string] = row.display_name as string

  return buildHistory({ meId: userId, claims, stories: (storiesRes.data ?? []) as RawStory[], mentions, names })
}
