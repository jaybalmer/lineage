// Server-only helpers for the Story Guide routes: field validation, the daily
// cap, and draft reads. All writes go to the story_guide_* tables only (D4).

import type { SupabaseClient } from "@supabase/supabase-js"
import { DAILY_CAP_SECONDS, ITEM_KINDS, MATCH_TYPES, SESSION_CAP_SECONDS, emptyUsage, type DraftItem, type GuideUsage, type ItemPatch, type TranscriptLine } from "./types"

const PREDICATES = new Set([
  "rode_at", "worked_at", "sponsored_by", "part_of_team", "fan_of", "rode_with", "shot_by",
  "competed_at", "spectated_at", "organized_at", "owned_board", "coached_by", "organized", "located_at",
])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v)

export const ITEM_COLUMNS =
  "id, session_id, kind, name, matched_type, matched_id, match_confirmed, predicate, start_year, end_year, approximate, body, links, status, created_at, visibility, on_timeline, photos, youtube_url, link_url, saved_ref"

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
  if ("links" in body) p.links = Array.isArray(body.links) ? body.links.filter(isUuid).slice(0, 40) : []
  if ("status" in body && (body.status === "draft" || body.status === "removed" || body.status === "saved")) p.status = body.status
  if ("saved_ref" in body) p.saved_ref = text(body.saved_ref, 80)
  if ("visibility" in body && (body.visibility === "public" || body.visibility === "shared" || body.visibility === "private")) p.visibility = body.visibility
  if ("on_timeline" in body) p.on_timeline = body.on_timeline !== false
  if ("photos" in body) p.photos = Array.isArray(body.photos) ? body.photos.filter((u): u is string => typeof u === "string" && /^https:\/\//.test(u)).slice(0, 6) : []
  if ("youtube_url" in body) p.youtube_url = webUrl(body.youtube_url)
  if ("link_url" in body) p.link_url = webUrl(body.link_url)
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
  const { data } = await db
    .from("story_guide_items")
    .select(ITEM_COLUMNS)
    .eq("user_id", userId)
    .in("status", ["draft", "saved"])
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
  return ((data ?? []) as DraftItem[]).map((i) => ({ ...i, links: Array.isArray(i.links) ? i.links : [], photos: Array.isArray(i.photos) ? i.photos : [] }))
}

export type ArchiveMention = { id: string; episode: string; excerpt: string | null; story_title: string | null; year: number | null; seconds: number | null }

/**
 * Published podcast mentions of this person (brief Phase 2 "Existing
 * mentions"). Read-only: mention self-management has not shipped, so the
 * person can see them but not confirm, fix or refute them yet.
 */
export async function loadMentions(db: SupabaseClient, userId: string): Promise<ArchiveMention[]> {
  const { data } = await db
    .from("mentions")
    .select("id, excerpt, story_title, story_start_year, timestamp_seconds, episode_event_id")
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
  }))
}
