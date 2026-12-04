// Draft items to a GraphIndex the ArchiveConstellation can draw (brief T6).
// Pure and dependency-free (type imports only) so graph.test.mjs can run it
// under plain node.

import type { GraphEdge, GraphIndex, GraphNode } from "../story-graph-shared"
import type { DraftItem, ItemKind } from "./types"

/** Type index per item kind, in GRAPH_TYPES order. Stories and "now" items take
 *  index 5, which the constellation colours as a story. */
/** The node label: a check for what is on their timeline (saved, or live and
 *  unchanged), a pencil for a live item with a change waiting for review, a
 *  question mark for what someone else added and they have not confirmed. */
export function nodeLabel(it: DraftItem): string {
  if (it.status === "saved") return `✓ ${it.name}`
  if (it.status !== "live" || !it.live) return it.name
  if (it.live.source !== "self" && !it.match_confirmed) return `? ${it.name}`
  if (it.live.edit_id && editedFromTimeline(it)) return `✎ ${it.name}`
  return `✓ ${it.name}`
}

const editedFromTimeline = (it: DraftItem) => {
  const b = it.live!.before
  return b.name !== it.name || b.start_year !== it.start_year || b.end_year !== it.end_year || b.body !== it.body || b.approximate !== it.approximate || b.match_confirmed !== it.match_confirmed
}

const KIND_INDEX: Record<ItemKind, number> = { person: 0, place: 1, org: 2, event: 3, board: 4, story: 5, now: 5 }

export type DraftGraph = {
  index: GraphIndex
  /** Every node, the person first. */
  nodeSet: number[]
  neighbours: (i: number) => [number, number][]
  /** Node index of a draft item id, or undefined. */
  nodeOf: Map<string, number>
  /** Draft item id at a node index (null for the person). */
  itemAt: (string | null)[]
}

/**
 * keyOf folds items into one node (Jay, Dec 4: "multiple versions of the same
 * node"): items with the same key share a node, drawn from the one rank puts
 * first (the timeline copy before a draft). The session passes groupKey and
 * keepRank from dedupe.ts; the default keeps one node per item.
 */
export function draftToGraphIndex(
  items: DraftItem[],
  me: { id: string; name: string },
  keyOf: (i: DraftItem) => string = (i) => i.id,
  rank: (i: DraftItem) => number = () => 0,
): DraftGraph {
  const groups = new Map<string, DraftItem[]>()
  for (const it of items) {
    if (it.status === "removed") continue
    const k = keyOf(it)
    groups.set(k, [...(groups.get(k) ?? []), it])
  }
  // Stable sort: on a tie the first item in draft order stands for the group.
  const reps = [...groups.values()].map((g) => ({ rep: [...g].sort((a, b) => rank(a) - rank(b))[0], members: g }))
  const live = reps.map((r) => r.rep)
  const nodeOf = new Map<string, number>()
  reps.forEach((r, k) => r.members.forEach((m) => nodeOf.set(m.id, k + 1)))

  const weights = new Map<string, number>()
  const addEdge = (x: number, y: number, w: number) => {
    if (x === y) return
    const [a, b] = x < y ? [x, y] : [y, x]
    const key = `${a}:${b}`
    weights.set(key, Math.max(weights.get(key) ?? 0, w))
  }
  reps.forEach((r, k) => {
    const n = k + 1
    addEdge(0, n, 1)
    for (const it of r.members) {
      for (const l of it.links) {
        const m = nodeOf.get(l)
        if (m !== undefined) addEdge(n, m, 2)
      }
    }
  })

  const edges: GraphEdge[] = [...weights.entries()]
    .map(([key, w]) => {
      const [a, b] = key.split(":").map(Number)
      return [a, b, w] as GraphEdge
    })
    .sort((p, q) => p[0] - q[0] || p[1] - q[1])

  const degree = new Array(live.length + 1).fill(0)
  for (const [a, b] of edges) {
    degree[a]++
    degree[b]++
  }

  const nodes: GraphNode[] = [
    [0, me.id, me.name, null, Math.max(4, degree[0]), 0, true],
    ...live.map((it, k): GraphNode => [KIND_INDEX[it.kind] ?? 5, it.matched_id ?? it.id, nodeLabel(it), null, degree[k + 1], 0, false]),
  ]

  const adj: [number, number][][] = nodes.map(() => [])
  for (const [a, b, w] of edges) {
    adj[a].push([b, w])
    adj[b].push([a, w])
  }
  for (const list of adj) list.sort((p, q) => q[1] - p[1])

  const count = (t: number) => nodes.filter((n) => n[0] === t).length
  const index: GraphIndex = {
    built_at: "",
    totals: { episodes: 0, stories: count(5), people: count(0), places: count(1), orgs: count(2), boards: count(4), events: count(3) },
    nodes,
    edges,
    episodes: [],
  }

  return {
    index,
    nodeSet: nodes.map((_, i) => i),
    neighbours: (i: number) => adj[i] ?? [],
    nodeOf,
    itemAt: [null, ...live.map((it) => it.id)],
  }
}
