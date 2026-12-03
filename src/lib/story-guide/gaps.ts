// What is missing from a Story Guide draft. The guide's questions come from
// this list, so it asks about gaps instead of re-asking what is captured
// (Jay, Dec 3 2026: "questions need to be based on gaps, not general").
//
// No path-alias imports, so the node tests can load it directly.

export type GapItem = {
  id: string
  kind: string
  name: string
  start_year: number | null
  end_year: number | null
  links: string[]
  status: string
}

export type Gaps = {
  /** Places, boards, people, brands and events with no year. */
  undated: { id: string; kind: string; name: string; suggested: number | null }[]
  /** Runs of two or more years between the first and latest year with nothing recorded. */
  quietYears: { from: number; to: number }[]
  /** Nothing recorded after this year (when it is more than a year ago). */
  after: number | null
  /** Kinds with nothing recorded yet. */
  missingKinds: string[]
  /** True when no story has been told yet. */
  noStories: boolean
  firstYear: number | null
  latestYear: number | null
}

const ENTITY_KINDS = new Set(["place", "board", "event", "person", "org"])
const KIND_ASK: Record<string, string> = {
  place: "where they rode (home mountain, trips)",
  board: "what boards they rode",
  person: "who they rode with",
  event: "contests, films or trips they were part of",
  org: "sponsors, shops or teams they were with",
}

export function findGaps(items: GapItem[], thisYear: number): Gaps {
  const live = items.filter((i) => i.status !== "removed")
  const covered = new Set<number>()
  for (const i of live) {
    // People and "now" items often span decades (a brother you still ride
    // with), which would hide every quiet stretch, so they do not count.
    if (!i.start_year || i.kind === "person" || i.kind === "now") continue
    const end = i.end_year && i.end_year >= i.start_year ? Math.min(i.end_year, i.start_year + 60) : i.start_year
    for (let y = i.start_year; y <= end; y++) covered.add(y)
  }
  const years = [...covered].sort((a, b) => a - b)
  const firstYear = years[0] ?? null
  const latestYear = years[years.length - 1] ?? null
  const quietYears: Gaps["quietYears"] = []
  if (firstYear && latestYear) {
    let start: number | null = null
    for (let y = firstYear; y <= latestYear + 1; y++) {
      if (y <= latestYear && !covered.has(y)) start ??= y
      else if (start !== null) {
        if (y - start >= 2) quietYears.push({ from: start, to: y - 1 })
        start = null
      }
    }
  }
  const kinds = new Set(live.map((i) => i.kind))
  return {
    undated: undatedByPriority(live, suggestYears(live)),
    quietYears,
    after: latestYear && latestYear < thisYear - 1 ? latestYear : null,
    missingKinds: live.length ? ["place", "board", "person", "event", "org"].filter((k) => !kinds.has(k)) : [],
    noStories: live.length > 0 && !kinds.has("story"),
    firstYear,
    latestYear,
  }
}

const PRIORITY: Record<string, number> = { place: 0, board: 1, event: 2, org: 3, person: 4 }
const nameKey = (n: string) => n.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9]+/g, " ").trim()

/** Undated items, one per name, places and boards first (they anchor the timeline). */
function undatedByPriority(live: GapItem[], suggested: Map<string, number>): Gaps["undated"] {
  const seen = new Set<string>()
  const dated = new Set(live.filter((i) => i.start_year).map((i) => `${i.kind}:${nameKey(i.name)}`))
  return live
    // Saved items are on the timeline already; their years are fixed there.
    .filter((i) => ENTITY_KINDS.has(i.kind) && !i.start_year && i.status !== "saved")
    .filter((i) => {
      const k = `${i.kind}:${nameKey(i.name)}`
      if (seen.has(k) || dated.has(k)) return false
      seen.add(k)
      return true
    })
    .sort((a, b) => (PRIORITY[a.kind] ?? 9) - (PRIORITY[b.kind] ?? 9))
    .map((i) => ({ id: i.id, kind: i.kind, name: i.name, suggested: suggested.get(i.id) ?? null }))
}

/**
 * A best-guess year for each undated item, from the dated items it is linked
 * to in either direction (a story about the 1987 North Americans that links
 * Sunshine suggests Sunshine around 1987). The earliest linked year wins,
 * since a link usually marks when something first came into the story. Two
 * passes, so a guess can carry through one undated hop (story to place).
 */
export function suggestYears(items: GapItem[]): Map<string, number> {
  const live = items.filter((i) => i.status !== "removed")
  const byId = new Map(live.map((i) => [i.id, i]))
  const near = new Map<string, Set<string>>()
  const join = (a: string, b: string) => {
    if (a === b || !byId.has(a) || !byId.has(b)) return
    if (!near.has(a)) near.set(a, new Set())
    if (!near.has(b)) near.set(b, new Set())
    near.get(a)!.add(b)
    near.get(b)!.add(a)
  }
  for (const i of live) for (const l of i.links) join(i.id, l)
  const year = new Map<string, number>()
  for (const i of live) if (i.start_year) year.set(i.id, i.start_year)
  const out = new Map<string, number>()
  for (let pass = 0; pass < 2; pass++) {
    const found: [string, number][] = []
    for (const i of live) {
      if (year.has(i.id) || i.status === "saved") continue
      const ys = [...(near.get(i.id) ?? [])].map((n) => year.get(n)).filter((y): y is number => typeof y === "number")
      if (ys.length) found.push([i.id, Math.min(...ys)])
    }
    for (const [id, y] of found) {
      year.set(id, y)
      out.set(id, y)
    }
  }
  return out
}

const span = (g: { from: number; to: number }) => (g.from === g.to ? `${g.from}` : `${g.from} to ${g.to}`)

/** The gaps as short questions for the guide to pick from, most useful first. */
export function gapQuestions(g: Gaps, max = 6): string[] {
  const out: string[] = []
  const verb: Record<string, string> = { place: "rode at", board: "rode the", person: "rode with", org: "were with", event: "went to" }
  for (const i of g.undated.slice(0, 3)) {
    out.push(
      i.suggested
        ? `confirm when they ${verb[i.kind] ?? "had"} ${i.name}: its links suggest around ${i.suggested} ("Was that around '${String(i.suggested).slice(2)}?")`
        : `roughly when they ${verb[i.kind] ?? "had"} ${i.name} (it has no year yet; offer an anchor from their timeline)`
    )
  }
  for (const q of [...g.quietYears].sort((a, b) => b.to - b.from - (a.to - a.from)).slice(0, 2)) {
    out.push(`what they were doing ${span(q)}, a stretch with nothing on their timeline`)
  }
  if (g.after) out.push(`what came after ${g.after}: nothing is recorded since then`)
  for (const k of g.missingKinds.slice(0, 2)) out.push(`${KIND_ASK[k]}: none recorded yet`)
  if (g.noStories) out.push("one full story: their favourite day on a board, in their own words")
  return out.slice(0, max)
}

/** The gaps as a block of text for the guide's instructions or a tool result. */
export function describeGaps(g: Gaps): string {
  const qs = gapQuestions(g, 10)
  return qs.length ? qs.map((q) => `- ${q}`).join("\n") : "- No obvious gaps. Ask what they would most like to add to their snowboard timeline next."
}
