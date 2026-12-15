"use client"
// Send It DB Part B, client helpers: lookups, picks, and a batched mirror read
// for saved picks. Every failure is quiet (D9): callers get "nothing found".

import { useEffect, useState } from "react"
import type { Board } from "@/types"
import type { SenditBoard, SenditLookupResult, SenditMirror } from "@/lib/senditdb-shared"

export async function senditLookup(brand: string, model: string, year?: string | null): Promise<SenditLookupResult> {
  const empty: SenditLookupResult = { matches: [], total: 0, unavailable: true }
  if (!brand.trim() || !model.trim()) return empty
  const q = new URLSearchParams({ brand: brand.trim(), model: model.trim() })
  if (year) q.set("year", year)
  try {
    const r = await fetch(`/api/senditdb/lookup?${q.toString()}`)
    if (!r.ok) return empty
    return (await r.json()) as SenditLookupResult
  } catch {
    return empty
  }
}

export type SenditPickResult =
  | { ok: true; board: Board; created: boolean; tokens_awarded: number }
  | { ok: false; reason?: string }

/** POST /api/senditdb/pick: the server finds or creates the Linestry board. */
export async function senditPick(senditdbId: number): Promise<SenditPickResult> {
  try {
    const r = await fetch("/api/senditdb/pick", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ senditdb_id: senditdbId }),
    })
    const d = await r.json().catch(() => null)
    if (d?.ok && d.board) return { ok: true, board: d.board as Board, created: !!d.created, tokens_awarded: d.tokens_awarded ?? 0 }
    return { ok: false, reason: d?.reason }
  } catch {
    return { ok: false }
  }
}

// ── Batched mirror read ──────────────────────────────────────────────────────
// Ids asked for in the same tick (every card on a list, every shelf row) go out
// as ONE GET /api/senditdb/mirrors call; answers are cached for the page's life.
const mirrorCache = new Map<number, SenditMirror | null>()
let configuredFlag: boolean | null = null
let queued = new Set<number>()
let flush: Promise<void> | null = null

function loadMirrors(ids: number[]): Promise<void> {
  for (const id of ids) if (!mirrorCache.has(id)) queued.add(id)
  if (!queued.size && configuredFlag !== null) return Promise.resolve()
  if (flush) return flush
  flush = Promise.resolve().then(async () => {
    const batch = [...queued].slice(0, 100)
    queued = new Set([...queued].slice(100))
    try {
      const r = await fetch(`/api/senditdb/mirrors?ids=${batch.join(",")}`)
      const d = (await r.json()) as { configured: boolean; mirrors: SenditMirror[] }
      configuredFlag = !!d.configured
      for (const id of batch) mirrorCache.set(id, null)
      for (const m of d.mirrors ?? []) mirrorCache.set(m.id, m)
    } catch {
      /* quiet: nothing shows */
    } finally {
      flush = null
      if (queued.size) await loadMirrors([])
    }
  })
  return flush
}

/**
 * Seed the cache with a record read from a lookup (Story Guide tray, Part C),
 * so its colourway names show before any mirror row exists. The server mirrors
 * it when the claim saves.
 */
export function rememberSenditRecord(b: SenditBoard): void {
  if (mirrorCache.get(b.id)) return
  mirrorCache.set(b.id, {
    id: b.id, brand: b.brand, model: b.model, season: b.season, target: b.target ?? null, url: b.url,
    thumb_url: b.thumbUrl, variants: b.variants, merged_into: null, gone_at: null,
  })
}

/** Mirror rows for saved picks, plus whether Send It DB pictures may show. */
export function useSenditMirrors(ids: (number | null | undefined)[]): {
  mirrors: Map<number, SenditMirror>
  configured: boolean
} {
  const clean = [...new Set(ids.filter((n): n is number => typeof n === "number" && n > 0))]
  const sig = clean.sort((a, b) => a - b).join(",")
  const [, bump] = useState(0)
  useEffect(() => {
    if (!sig) return
    let live = true
    loadMirrors(sig.split(",").map(Number)).then(() => { if (live) bump((n) => n + 1) })
    return () => { live = false }
  }, [sig])
  const mirrors = new Map<number, SenditMirror>()
  for (const id of clean) {
    const m = mirrorCache.get(id)
    if (m) mirrors.set(id, m)
  }
  return { mirrors, configured: configuredFlag === true }
}

/** The variant a saved pick names, if the mirror lists it. */
export function pickVariant(m: SenditMirror | undefined, key: string | null | undefined) {
  if (!m || !key) return null
  return (m.variants ?? []).find((v) => v.key === key) ?? null
}
