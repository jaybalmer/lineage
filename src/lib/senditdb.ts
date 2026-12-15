// Send It DB lookup API, server side only. Brief:
// linestry-ops briefs/senditdb-integration-brief-v1.md (Part A, D5 to D9).
//
// SERVER ONLY. The repo has no `server-only` package, so this comment is the
// guard: import this file only from src/app/api/** route handlers. Client code
// imports types and helpers from src/lib/senditdb-shared.ts instead.
//
// The key is read here and nowhere else. It is never logged, never echoed in
// a response, and never sent anywhere but the Send It DB address.
//
// Nothing here throws to the caller: every failure becomes { unavailable: true }.

import type { SupabaseClient } from "@supabase/supabase-js"
import * as Sentry from "@sentry/nextjs"
import type { SenditBoard, SenditLookupResult, SenditVariant } from "@/lib/senditdb-shared"
import { modelYearOfSeason } from "@/lib/senditdb-shared"

const DEFAULT_BASE = "https://senditdb-mcp.sergiykulish-od.workers.dev"
const TIMEOUT_MS = 4000

export function senditConfigured(): boolean {
  return !!process.env.SENDITDB_KEY
}

function baseUrl(): string {
  return (process.env.SENDITDB_BASE_URL || DEFAULT_BASE).replace(/\/+$/, "")
}

let loggedRateLimit = false

type Upstream<T> = { ok: true; data: T } | { ok: false; status: number | null }

async function getJson<T>(path: string, cache: "hour" | "none"): Promise<Upstream<T>> {
  const key = process.env.SENDITDB_KEY
  if (!key) return { ok: false, status: null }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(`${baseUrl()}${path}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: ctrl.signal,
      ...(cache === "hour" ? { next: { revalidate: 3600 } } : { cache: "no-store" as const }),
    })
    if (!res.ok) {
      if (res.status === 429 && !loggedRateLimit) {
        loggedRateLimit = true
        Sentry.captureMessage("senditdb rate limited", {
          level: "warning",
          extra: { retryAfter: res.headers.get("retry-after") },
        })
      }
      return { ok: false, status: res.status }
    }
    return { ok: true, data: (await res.json()) as T }
  } catch {
    return { ok: false, status: null }
  } finally {
    clearTimeout(timer)
  }
}

function cleanVariant(v: unknown): SenditVariant | null {
  const o = v as Record<string, unknown> | null
  if (!o || typeof o.key !== "string" || typeof o.name !== "string") return null
  return {
    key: o.key,
    name: o.name,
    thumbUrl: typeof o.thumbUrl === "string" ? o.thumbUrl : null,
    url: typeof o.url === "string" ? o.url : "",
  }
}

/** Keep only the documented fields (lookup answers pass through to the client). */
export function cleanBoard(b: unknown): SenditBoard | null {
  const o = b as Record<string, unknown> | null
  if (!o || typeof o.id !== "number" || typeof o.brand !== "string" || typeof o.model !== "string") return null
  const out: SenditBoard = {
    id: o.id,
    brand: o.brand,
    model: o.model,
    season: typeof o.season === "string" ? o.season : "",
    target: typeof o.target === "string" ? o.target : null,
    url: typeof o.url === "string" ? o.url : "",
    thumbUrl: typeof o.thumbUrl === "string" ? o.thumbUrl : null,
    variants: Array.isArray(o.variants)
      ? o.variants.map(cleanVariant).filter((v): v is SenditVariant => !!v)
      : [],
  }
  if (o.match === "exact" || o.match === "season-ambiguous" || o.match === "partial") out.match = o.match
  return out
}

export async function lookupBoards(q: {
  brand: string
  model: string
  year?: string | null
}): Promise<SenditLookupResult> {
  const params = new URLSearchParams({ brand: q.brand, model: q.model })
  if (q.year) params.set("year", q.year)
  const r = await getJson<{
    total?: number
    matches?: unknown[]
    otherSeasons?: number
    brandSuggestions?: string[]
  }>(`/v1/lookup?${params.toString()}`, "hour")
  if (!r.ok) return { matches: [], total: 0, unavailable: true }
  // D14: brandSuggestions are not shown in v1; note them for a later pass.
  if (r.data.brandSuggestions?.length) {
    console.info("[senditdb] brand suggestions offered:", r.data.brandSuggestions.slice(0, 5).join(", "))
  }
  const matches = (r.data.matches ?? []).map(cleanBoard).filter((b): b is SenditBoard => !!b)
  const out: SenditLookupResult = { matches, total: typeof r.data.total === "number" ? r.data.total : matches.length }
  if (typeof r.data.otherSeasons === "number" && r.data.otherSeasons > 0) out.otherSeasons = r.data.otherSeasons
  return out
}

export type ReadBoardResult =
  | { ok: true; board: SenditBoard; builtAt: string | null; mergedFrom: number | null }
  | { ok: false; notFound: boolean }

/** GET /v1/boards/<id>, never cached (pick route and refresh want it fresh). */
export async function readBoard(id: number): Promise<ReadBoardResult> {
  const r = await getJson<{ builtAt?: string; board?: unknown; mergedFrom?: number }>(
    `/v1/boards/${encodeURIComponent(String(id))}`,
    "none",
  )
  if (!r.ok) return { ok: false, notFound: r.status === 404 }
  const board = cleanBoard(r.data.board)
  if (!board) return { ok: false, notFound: false }
  return {
    ok: true,
    board,
    builtAt: r.data.builtAt ?? null,
    mergedFrom: typeof r.data.mergedFrom === "number" ? r.data.mergedFrom : null,
  }
}

/** Write one senditdb_boards row (service-role client). */
export async function upsertMirror(db: SupabaseClient, board: SenditBoard, builtAt: string | null) {
  const { error } = await db.from("senditdb_boards").upsert(
    {
      id: board.id,
      brand: board.brand,
      model: board.model,
      season: board.season ?? "",
      target: board.target,
      url: board.url,
      thumb_url: board.thumbUrl,
      variants: board.variants,
      built_at: builtAt,
      fetched_at: new Date().toISOString(),
      gone_at: null,
    },
    { onConflict: "id" },
  )
  if (error) console.error("[senditdb] mirror upsert failed:", error.message)
}

/**
 * D21: one board_sources image row per linked board with a Send It DB thumb.
 * An existing row for the same key in ANY status blocks the insert, so a
 * reported and removed picture never comes back.
 */
export async function ensureSenditImage(
  db: SupabaseClient,
  boardId: string,
  mirror: { id: number; url: string; thumbUrl: string | null; season: string },
): Promise<boolean> {
  if (!mirror.thumbUrl) return false
  const docId = `senditdb:${mirror.id}`
  const { data: existing } = await db
    .from("board_sources")
    .select("id")
    .eq("board_id", boardId)
    .eq("doc_id", docId)
    .eq("kind", "image")
    .limit(1)
  if (existing && existing.length) return false
  const { error } = await db.from("board_sources").insert({
    board_id: boardId,
    kind: "image",
    publisher: "Send It DB",
    doc_title: null,
    doc_id: docId,
    source_url: mirror.url,
    image_url: mirror.thumbUrl,
    hosted_url: null,
    source_tier: 0,
    model_year: modelYearOfSeason(mirror.season),
    status: "active",
  })
  if (error) {
    console.error("[senditdb] board_sources insert failed:", error.message)
    return false
  }
  return true
}

// ── Part B: validating a saved pick (B2) ─────────────────────────────────────

export type SenditPick = { senditdb_id: number | null; senditdb_variant_key: string | null }

/**
 * Clean the picks a client sent, against the mirror. `senditdb_id` must be a
 * positive integer with a mirror row; `variant_key` must be a string of at most
 * 80 characters listed in that row's variants. Anything else saves as null
 * rather than failing the write; a key without an id is dropped.
 * Reads the mirror (service-role client), never the live API, so it works with
 * the key unset too.
 */
export async function validateSenditPicks(
  db: SupabaseClient,
  picks: { senditdb_id?: unknown; senditdb_variant_key?: unknown }[],
): Promise<SenditPick[]> {
  const ids = picks.map((p) => {
    const n = typeof p.senditdb_id === "number" ? p.senditdb_id : Number(p.senditdb_id)
    return Number.isInteger(n) && n > 0 ? n : null
  })
  const wanted = [...new Set(ids.filter((n): n is number => n !== null))]
  const variantsById = new Map<number, Set<string>>()
  if (wanted.length) {
    const { data } = await db.from("senditdb_boards").select("id, variants").in("id", wanted)
    const rows = ((data ?? []) as { id: number; variants: unknown }[]).slice()
    // A record picked straight from a lookup has no mirror row yet: read it
    // once from Send It DB (server side) and mirror it. Capped so one write
    // never fans out; with the key unset this finds nothing and saves null.
    const missing = wanted.filter((id) => !rows.some((r) => r.id === id)).slice(0, 5)
    for (const id of missing) {
      const r = await readBoard(id)
      if (!r.ok) continue
      await upsertMirror(db, r.board, r.builtAt)
      if (r.board.id === id) rows.push({ id, variants: r.board.variants })
    }
    for (const row of rows) {
      const keys = new Set<string>()
      if (Array.isArray(row.variants)) {
        for (const v of row.variants) {
          const k = (v as { key?: unknown })?.key
          if (typeof k === "string") keys.add(k)
        }
      }
      variantsById.set(row.id, keys)
    }
  }
  return picks.map((p, i) => {
    const id = ids[i]
    if (id === null || !variantsById.has(id)) return { senditdb_id: null, senditdb_variant_key: null }
    const k = p.senditdb_variant_key
    const key = typeof k === "string" && k.length > 0 && k.length <= 80 && variantsById.get(id)!.has(k) ? k : null
    return { senditdb_id: id, senditdb_variant_key: key }
  })
}
