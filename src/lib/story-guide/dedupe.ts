// Story Guide duplicate control (Jay, Dec 4 2026: "my constellation feels
// crazy. Lots of different spellings of names and multiple versions of the
// same node"). The prompt already says "never add a duplicate", but a guide
// talking at speed skips it, so the rules live here, in code:
//
// - findDuplicate: is this new item already on screen (same catalog match, or
//   a near-identical name in any entity kind)? add_item links to it instead.
// - cleanItemName / splitRelationship: no "(sponsor)" asides in names, and
//   no "Rode with John and Hernan" person nodes (each person on their own).
// - groupKey: the constellation draws one node per thing.
// - planTidy: the one-time clean-up of a draft that already has duplicates.
//
// Similarity is passed in (from similarity.ts) so the node tests can load this
// file directly: no value imports between story-guide modules.

import type { DraftItem } from "./types"

export type Sim = (a: string, b: string) => number

const ENTITY = new Set(["place", "person", "org", "event", "board"])
export const isEntityKind = (k: string) => ENTITY.has(k)

/** Lowercase words only, no asides or years, for comparing names. */
export function bare(name: string): string {
  return name
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(19|20)\d\d\b/g, " ")
    .replace(/'\d\d\b/g, " ")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

/**
 * A name as it should be stored: trailing asides dropped ("Typhoon (sponsor)"
 * to "Typhoon", "Westbeach Classic (1991, Whistler Blackcomb)" to "Westbeach
 * Classic"; the year lives in start_year), doubled spaces closed. A name that
 * is only an aside is left alone.
 */
export function cleanItemName(name: string, kind: string): string {
  const t = name.replace(/\s+/g, " ").trim()
  if (!isEntityKind(kind)) return t
  const out = t.replace(/\s*\([^)]*\)\s*$/g, "").replace(/\s*\([^)]*\)\s*$/g, "").trim()
  return out || t
}

const REL = /^(?:rode|riding|rides|ride|skated|shredded|hung out|went|travell?ed|road)\s+with\s+(.+)$/i

/**
 * "Rode with John Stewart and Hernan Kahs" is a relationship, not a person:
 * the names in it, or null when the name is an ordinary name.
 */
export function splitRelationship(name: string): string[] | null {
  const m = name.trim().match(REL)
  if (!m) return null
  const names = m[1]
    .split(/\s*(?:,|\band\b|&|\+)\s*/i)
    .map((n) => n.replace(/^the\s+/i, "").trim())
    .filter((n) => n.length >= 2)
  return names.length ? names : null
}

type Probe = Pick<DraftItem, "kind" | "name" | "matched_type" | "matched_id" | "start_year">

const yearsClash = (a: number | null, b: number | null) => Boolean(a && b && a !== b)

/**
 * The item already on screen that this one repeats, or null. Same catalog
 * match is the same thing. Otherwise a near-identical name counts across the
 * entity kinds (an event and a brand both called "Alberta Provincial
 * Championships" are one thing), except that two events, or anything with
 * an event, in different years are different editions (Westbeach Classic
 * 1990 and 1991). Stories are never folded by name.
 */
export function findDuplicate(items: DraftItem[], p: Probe, sim: Sim, skipId?: string): DraftItem | null {
  if (!isEntityKind(p.kind)) return null
  const live = items.filter((i) => i.status !== "removed" && i.id !== skipId && isEntityKind(i.kind))
  if (p.matched_id) {
    // Same catalog match is the same thing, unless an event's years disagree:
    // then one of the matches is wrong, and that is for the person to fix.
    const same = live.find((i) => i.matched_id === p.matched_id && i.matched_type === p.matched_type && !(p.kind === "event" && yearsClash(p.start_year, i.start_year)))
    if (same) return same
  }
  const pb = bare(p.name)
  if (!pb) return null
  let best: { item: DraftItem; score: number } | null = null
  for (const i of live) {
    // Two different catalog matches are two different things, whatever the names say.
    if (p.matched_id && i.matched_id && p.matched_id !== i.matched_id) continue
    if ((p.kind === "event" || i.kind === "event") && yearsClash(p.start_year, i.start_year)) continue
    const ib = bare(i.name)
    const score = ib === pb ? 1 : sim(pb, ib)
    // People need the whole name to agree (two Mikes are not one Mike).
    const bar = p.kind === "person" || i.kind === "person" ? 0.92 : 0.9
    if (score >= bar && (!best || score > best.score)) best = { item: i, score }
  }
  return best?.item ?? null
}

/** Rank for which copy of a thing to keep: the timeline first, then saved, matched, older. */
export function keepRank(i: DraftItem): number {
  return (i.status === "live" ? 0 : i.status === "saved" ? 10 : 20) + (i.matched_id ? 0 : 5)
}

/**
 * One key per thing for the constellation: a catalog match, or the kind and
 * bare name (and the year, for events). Items sharing a key are one node.
 */
export function groupKey(i: Pick<DraftItem, "id" | "kind" | "name" | "matched_type" | "matched_id" | "start_year">): string {
  if (i.kind === "story" || i.kind === "now") return `id:${i.id}`
  if (i.matched_id) return `m:${i.matched_type}:${i.matched_id}`
  const b = bare(i.name)
  if (!b) return `id:${i.id}`
  return `n:${i.kind}:${b}${i.kind === "event" ? `:${i.start_year ?? ""}` : ""}`
}

export type TidyAction =
  | { type: "remove"; item: DraftItem; keep: DraftItem }
  | { type: "split"; item: DraftItem; names: string[]; existing: string[] }

/**
 * The clean-up for a draft that already holds duplicates. Only draft items
 * are touched (never the timeline, never a saved item): a draft that repeats
 * something kept (on the timeline, saved, or an earlier draft) is removed,
 * and a "Rode with A and B" person is split into each person not already
 * there. Removal is status "removed", so it can be undone.
 */
export function planTidy(items: DraftItem[], sim: Sim): TidyAction[] {
  const pool = items.filter((i) => i.status !== "removed" && !i.edit_of)
  const order = [...pool].sort((a, b) => keepRank(a) - keepRank(b) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
  const kept: DraftItem[] = []
  const out: TidyAction[] = []
  for (const i of order) {
    if (i.status !== "draft") {
      kept.push(i)
      continue
    }
    if (i.kind === "person") {
      const names = splitRelationship(i.name)
      if (names) {
        const existing = names.filter((n) => findDuplicate(kept, { kind: "person", name: n, matched_type: null, matched_id: null, start_year: null }, sim))
        out.push({ type: "split", item: i, names: names.filter((n) => !existing.includes(n)), existing })
        continue
      }
    }
    const dup = findDuplicate(kept, i, sim)
    if (dup) out.push({ type: "remove", item: i, keep: dup })
    else kept.push(i)
  }
  return out
}
