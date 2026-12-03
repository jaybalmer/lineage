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
  "id, session_id, kind, name, matched_type, matched_id, match_confirmed, predicate, start_year, end_year, approximate, body, links, status, created_at"

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null)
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
  if ("status" in body && (body.status === "draft" || body.status === "removed")) p.status = body.status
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

/** The caller's draft: every draft item across their sessions, oldest first. */
export async function loadDraft(db: SupabaseClient, userId: string): Promise<DraftItem[]> {
  const { data } = await db
    .from("story_guide_items")
    .select(ITEM_COLUMNS)
    .eq("user_id", userId)
    .eq("status", "draft")
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
  return ((data ?? []) as DraftItem[]).map((i) => ({ ...i, links: Array.isArray(i.links) ? i.links : [] }))
}
