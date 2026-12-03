// Client-side fuzzy match of a spoken name against the loaded catalog
// (brief T4 find_entity, decision D12). Proposes candidates only: the guide
// asks when more than one fits, and nothing is ever merged or created here.

import type { Board, Event, Org, Person, Place } from "@/types"
import { boardSeason, type MatchType } from "./types"

export type Candidate = { id: string; type: MatchType; name: string; detail: string; score: number }

type CatalogSlice = { people: Person[]; places: Place[]; orgs: Org[]; events: Event[]; boards: Board[] }

export const normalise = (s: string) =>
  s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

function lev(a: string, b: string): number {
  if (a === b) return 0
  const m = a.length, n = b.length
  if (!m) return n
  if (!n) return m
  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    const cur = [i]
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[n]
}

/** 0..1 similarity of a spoken query to a catalog name. */
export function similarity(query: string, name: string): number {
  const q = normalise(query), c = normalise(name)
  if (!q || !c) return 0
  if (q === c) return 1
  if (c.startsWith(q) || q.startsWith(c)) return 0.9
  const qt = q.split(" "), ct = new Set(c.split(" "))
  const hit = qt.filter((t) => ct.has(t)).length
  const tokenScore = hit / Math.max(qt.length, ct.size)
  if (hit === qt.length) return Math.max(0.8, tokenScore)
  const editScore = 1 - lev(q, c) / Math.max(q.length, c.length)
  return Math.max(tokenScore * 0.85, editScore)
}

const join = (...parts: (string | number | null | undefined)[]) => parts.filter((p) => p !== null && p !== undefined && p !== "").join(", ")

export function findCandidates(catalog: CatalogSlice, type: MatchType, query: string, limit = 5): Candidate[] {
  const placeName = new Map(catalog.places.map((p) => [p.id, p.name]))
  const rows: { id: string; name: string; detail: string }[] =
    type === "person"
      ? catalog.people.map((p) => ({ id: p.id, name: p.display_name, detail: join(p.city, p.region, p.country, p.riding_since ? `riding since ${p.riding_since}` : null) || "rider" }))
      : type === "place"
        ? catalog.places.map((p) => ({ id: p.id, name: p.name, detail: join(p.place_type, p.region, p.country) }))
        : type === "org"
          ? catalog.orgs.map((o) => ({ id: o.id, name: o.name, detail: join(o.org_type, o.region, o.country) }))
          : type === "event"
            ? catalog.events.map((e) => ({ id: e.id, name: e.name, detail: join(e.event_type, e.year, e.place_id ? placeName.get(e.place_id) : null) }))
            : catalog.boards.map((b) => ({ id: b.id, name: `${b.brand} ${b.model}`, detail: `${boardSeason(b.model_year)} season (model year ${b.model_year})` }))

  // A spoken year in a board query ("Burton Air '96") narrows by model year.
  const yearMatch = type === "board" ? query.match(/\b(19|20)?(\d{2})\b/) : null
  const year = yearMatch ? Number(yearMatch[1] ? `${yearMatch[1]}${yearMatch[2]}` : (Number(yearMatch[2]) > 50 ? `19${yearMatch[2]}` : `20${yearMatch[2]}`)) : null
  const q = year ? query.replace(yearMatch![0], "").replace(/'/g, "") : query

  const scored: Candidate[] = []
  for (const r of rows) {
    let score = similarity(q, r.name)
    if (score < 0.55) continue
    if (year && type === "board") {
      const b = catalog.boards.find((x) => x.id === r.id)
      if (b) score += b.model_year === year ? 0.05 : -0.05
    }
    scored.push({ ...r, type, score: Math.round(score * 100) / 100 })
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit)
}

/** Display name of a matched catalog node, for the card. */
export function matchedName(catalog: CatalogSlice, type: MatchType | null, id: string | null): string | null {
  if (!type || !id) return null
  if (type === "person") return catalog.people.find((p) => p.id === id)?.display_name ?? null
  if (type === "place") return catalog.places.find((p) => p.id === id)?.name ?? null
  if (type === "org") return catalog.orgs.find((p) => p.id === id)?.name ?? null
  if (type === "event") return catalog.events.find((p) => p.id === id)?.name ?? null
  const b = catalog.boards.find((p) => p.id === id)
  return b ? `${b.brand} ${b.model} ${boardSeason(b.model_year)}` : null
}
