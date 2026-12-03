// Name similarity for Story Guide matching (decision D12). Dependency-free so
// similarity.test.mjs can run it under plain node.
//
// After Jay's first session matched "Westbeach Classic" to Sprout Mountain and
// "Mount Baker" to Mount McKay, two names must share a distinctive word (or a
// near spelling of one) before spelling similarity counts. Generic words like
// "mount", "ski area" or "snowboards" never make a match on their own.

export const normalise = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .map((t) => (t === "mt" ? "mount" : t === "mtn" ? "mountain" : t))
    .join(" ")

const GENERIC = new Set([
  "the", "of", "at", "and", "a", "in", "on",
  "mount", "mountain", "mountains", "ski", "area", "resort", "village", "hill", "peak", "valley", "park", "lake",
  "snowboard", "snowboards", "snowboarding", "board", "boards", "shop", "co", "inc", "ltd",
])

export function lev(a: string, b: string): number {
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

const ratio = (a: string, b: string) => 1 - lev(a, b) / Math.max(a.length, b.length)
/** Same word, a near spelling (Klassen, Classen) or a stem (bank, banked). */
const near = (t: string, u: string) =>
  t === u || (t.length >= 4 && u.length >= 4 && (ratio(t, u) >= 0.8 || t.startsWith(u) || u.startsWith(t)))
/** Tokens that can identify a thing: not generic, not a year. */
const distinctive = (s: string) => s.split(" ").filter((t) => t && !GENERIC.has(t) && !/^(19|20)\d\d$/.test(t))

/** 0..1 similarity of a spoken query to a catalog name. */
export function similarity(query: string, name: string): number {
  const q = normalise(query), c = normalise(name)
  if (!q || !c) return 0
  if (q === c) return 1
  const qd = distinctive(q), cd = distinctive(c)
  // Gate: some distinctive word in common, allowing a slip in spelling (Klassen, Classen).
  // A query of only generic words ("mountain") cannot identify anything.
  if (!qd.length) return 0
  if (cd.length && !qd.some((t) => cd.some((u) => near(t, u)))) return 0
  if (c.startsWith(q) || q.startsWith(c)) return 0.9
  const qt = q.split(" "), ct = new Set(c.split(" "))
  const hit = qt.filter((t) => ct.has(t)).length
  const tokenScore = hit / Math.max(qt.length, ct.size)
  if (hit === qt.length) return Math.max(0.8, tokenScore)
  // Distinctive words carry the match: all of the query's found is a strong hit.
  const dHit = qd.filter((t) => cd.some((u) => near(t, u))).length
  if (dHit === qd.length) return Math.max(0.75, tokenScore)
  return Math.max(tokenScore * 0.85, ratio(q, c) * 0.9)
}
