// Link names printed in a source (contest results, later video credits) to
// catalog people. The pure half: it decides, scripts/link-event-results.mjs
// writes. Built on the podcast staging resolver, so "exact", "near" and
// "spelling" mean the same thing here as in the podcast archive.

import { SHARED_NAMES } from "@/lib/linker-marker"
import {
  SPELLING_RATIO,
  resolveNode,
  similarity,
  stagingKey,
  type CatalogEntry,
  type NodeCandidate,
} from "@/lib/podcast-staging"

/** One source row that names somebody. */
export type SourceName = { id: number; name: string; sources: string[] | null }

export type HoldReason =
  | "not_one_person"
  | "single_word"
  | "no_latin_letters"
  | "in_run_twin"
  | "ambiguous"
  | "close_match"
  /** Added by the script, which knows the catalog and the divisions. */
  | "archived_member"
  | "maybe_minor"
  /** Two real people share this name and the catalog holds one node. */
  | "shared_name"

export type NamePlan = {
  key: string
  /** Display form, in natural order. */
  name: string
  /** Every spelling the source used. */
  spellings: string[]
  rowIds: number[]
  bucket: "matched" | "new" | "held"
  personId: string | null
  reasons: HoldReason[]
  candidates: NodeCandidate[]
  /** Other names in this run that are a near miss of this one. */
  twins: string[]
  /** True when only a surname-first reorder made this name what it is. */
  reordered: boolean
}

/** "GERMANY 1", "USA 1 (A / B)", "A / B", "STRATEN, VAN Rocco". */
export function isNotOnePerson(name: string): boolean {
  return /[\/&(),;\d]/.test(name)
}

/**
 * FIS result lists print "WESCOTT Seth" and "DE LE RUE Xavier". Returns the
 * given names and the surname, or null when the name is in natural order.
 *
 * A two-letter lead is ambiguous ("SU Yiming" is a surname, "JJ Thomas" is
 * not), so it only counts when the row itself cites fis-ski.com.
 */
export function splitSurnameFirst(name: string, sources: string[] | null): { given: string; surname: string } | null {
  if (isNotOnePerson(name)) return null
  const tokens = name.trim().split(/\s+/)
  const isCaps = (t: string) => /^[\p{Lu}'’-]{2,}$/u.test(t)
  let i = 0
  while (i < tokens.length && isCaps(tokens[i])) i++
  if (i === 0 || i === tokens.length) return null
  const surname = tokens.slice(0, i).join(" ")
  const given = tokens.slice(i).join(" ")
  if (!/\p{Ll}/u.test(given)) return null
  if (surname.length <= 2 && !(sources ?? []).some((s) => /fis-ski\.com/i.test(s))) return null
  return { given, surname }
}

/** "BULLOCK-WOMBLE" to "Bullock-Womble", "MCMORRIS" to "McMorris". */
function titleSurname(surname: string): string {
  return surname
    .toLowerCase()
    .replace(/(^|[\s'’-])(\p{Ll})/gu, (_, sep: string, c: string) => sep + c.toUpperCase())
    .replace(/\bMc(\p{Ll})/gu, (_, c: string) => `Mc${c.toUpperCase()}`)
}

/**
 * Every word of the shorter name appears in the longer one. Not the importer's
 * isNearMiss: that drops place words, so "Kevin Hill" would twin with every
 * other Kevin.
 */
function tokensContained(a: string, b: string): boolean {
  const [small, large] = [new Set(a.split(" ")), new Set(b.split(" "))].sort((x, y) => x.size - y.size)
  return [...small].every((t) => large.has(t))
}

/**
 * Plan every distinct name. Pass ALL rows, linked or not: twin detection has to
 * see the whole run, or a rerun would find fewer twins and link a held name.
 */
export function planNameLinks(
  rows: SourceName[],
  people: CatalogEntry[],
  { reorder = true }: { reorder?: boolean } = {},
): NamePlan[] {
  type Group = { key: string; natural: string | null; fallback: string; spellings: Set<string>; rowIds: number[]; notOne: boolean }
  const groups = new Map<string, Group>()

  for (const row of rows) {
    const raw = row.name.trim().replace(/\s+/g, " ")
    const notOne = isNotOnePerson(raw)
    const split = reorder ? splitSurnameFirst(raw, row.sources) : null
    const name = split ? `${split.given} ${titleSurname(split.surname)}` : raw
    const key = notOne ? `raw:${raw}` : stagingKey(name) || `raw:${raw}`
    const g = groups.get(key) ?? { key, natural: null, fallback: name, spellings: new Set<string>(), rowIds: [], notOne }
    // A spelling the source printed in natural order beats one we recased, and
    // of those, one that kept its accents beats one that dropped them.
    const accents = (s: string) => s.replace(/[\x00-\x7f]/g, "").length
    if (!split && (!g.natural || accents(name) > accents(g.natural))) g.natural = name
    g.spellings.add(row.name)
    g.rowIds.push(row.id)
    groups.set(key, g)
  }

  const list = [...groups.values()]
  const hasKey = (g: Group) => !g.notOne && !g.key.startsWith("raw:")

  const twins = new Map<string, string[]>()
  const nameOf = (g: Group) => g.natural ?? g.fallback
  const comparable = list.filter(hasKey)
  for (let i = 0; i < comparable.length; i++) {
    for (let j = i + 1; j < comparable.length; j++) {
      const a = comparable[i]
      const b = comparable[j]
      if (!tokensContained(a.key, b.key) && similarity(a.key, b.key) < SPELLING_RATIO) continue
      twins.set(a.key, [...(twins.get(a.key) ?? []), nameOf(b)])
      twins.set(b.key, [...(twins.get(b.key) ?? []), nameOf(a)])
    }
  }

  // A catalog name with no Latin letters folds to an empty key and would
  // "exactly match" every other such name.
  const index = people.filter((p) => stagingKey(p.name) !== "")

  return list
    .map((g): NamePlan => {
      const name = nameOf(g)
      const reasons: HoldReason[] = []
      let personId: string | null = null
      let candidates: NodeCandidate[] = []

      if (g.notOne) reasons.push("not_one_person")
      else if (!hasKey(g)) reasons.push("no_latin_letters")
      else {
        const words = g.key.split(" ")
        // "T. Max" says no more than "Max" does.
        if (words.filter((w) => w.length > 1).length < 2 && words.length < 3) reasons.push("single_word")
        if (SHARED_NAMES.has(g.key)) reasons.push("shared_name")
        if (twins.has(g.key)) reasons.push("in_run_twin")
        const r = resolveNode({ subject_type: "person", name, ghost: {} }, index)
        candidates = r.candidates
        if (r.resolution === "ambiguous") reasons.push("ambiguous")
        else if (r.resolution === "matched") personId = r.subject_id
        else if (r.resolution !== "new") reasons.push("close_match")
      }

      return {
        key: g.key,
        name,
        spellings: [...g.spellings].sort(),
        rowIds: g.rowIds,
        bucket: reasons.length ? "held" : personId ? "matched" : "new",
        personId: reasons.length ? null : personId,
        reasons,
        candidates,
        twins: twins.get(g.key) ?? [],
        reordered: g.natural === null && !g.notOne && name !== [...g.spellings][0],
      }
    })
    .sort((a, b) => b.rowIds.length - a.rowIds.length || a.name.localeCompare(b.name))
}
