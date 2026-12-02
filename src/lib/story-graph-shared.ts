// The story graph: stories, the subjects each one names, and a line when one
// story names two subjects. Client-safe types and pure helpers, shared by the
// FNRad Archive (one source) and the Collective (every source). The server
// build lives in src/lib/story-graph.ts; the Collective's cached reads live in
// src/lib/collective-graph.ts.
// (linestry-ops briefs/collective-constellation-brief-v1.md)

import type { MentionSubjectType } from "@/types"

/** Cache tag for everything built from member stories. Story writes invalidate it. */
export const STORY_GRAPH_TAG = "story-graph"

/** Type index order used in GraphIndex.nodes. */
export const GRAPH_TYPES = ["person", "place", "org", "event", "board"] as const satisfies readonly MentionSubjectType[]
export type GraphType = (typeof GRAPH_TYPES)[number]

/** A story naming more subjects than this is a roll call, not a connection. */
export const ROLL_CALL = 12
/** Edges kept per node (union of each endpoint's heaviest). Mobile shows 12. */
export const EDGES_PER_NODE = 12

/** [type index, subject id, name, href, container count, story count, is host].
 *  A container is an episode, a member story or a video. */
export type GraphNode = [number, string, string, string | null, number, number, boolean]
/** [node index a, node index b, shared story count], a < b */
export type GraphEdge = [number, number, number]
/** [event id, public slug, display label, title, air date (YYYY-MM-DD or ""), story count] */
export type GraphEpisode = [string, string | null, string, string, string, number]

export type GraphIndex = {
  built_at: string
  totals: { episodes: number; stories: number; people: number; places: number; orgs: number; boards: number; events: number }
  nodes: GraphNode[]
  edges: GraphEdge[]
  episodes: GraphEpisode[]
}

// ── sources ─────────────────────────────────────────────────────────────────

/** One row per source of stories. A new podcast is a row here plus its reader in
 *  collective-graph.ts. Array order is the source index in node stories. */
export const GRAPH_SOURCES = [
  { key: "fnrad", kind: "podcast", label: "FNRad" },
  { key: "members", kind: "member", label: "Member stories" },
  { key: "videos", kind: "video", label: "Videos" },
] as const satisfies readonly { key: string; kind: "podcast" | "member" | "video"; label: string }[]
export type GraphSourceKey = (typeof GRAPH_SOURCES)[number]["key"]
/** What the Collective is showing: everything, or one source. */
export type GraphSelection = "all" | GraphSourceKey

export function parseSelection(raw: string | string[] | null | undefined): GraphSelection {
  return GRAPH_SOURCES.find((s) => s.key === raw)?.key ?? "all"
}

// ── one node's stories ──────────────────────────────────────────────────────

/** One story on the Collective: [source index, container id, timestamp seconds
 *  (podcast only), title, excerpt, start year, end year, other subjects as
 *  "typeIndex:id"]. */
export type GraphNodeStory = [number, string, number | null, string, string, number | null, number | null, string[]]
/** Where a story lives. episode: label is the episode title, href its page.
 *  story: label is the author's name, href the story permalink.
 *  video: label is the link text, href the video page. */
export type GraphContainer = { kind: "episode" | "story" | "video"; label: string; href: string | null; mediaUrl?: string }
export type GraphNodeStories = { stories: GraphNodeStory[]; containers: Record<string, GraphContainer> }

// ── claimed years (the Path's structure, Collective only) ───────────────────

/** Claims drawn as a bar of years. */
export const CLAIM_SPANS = ["sponsored_by", "part_of_team", "worked_at", "rode_at", "coached_by"] as const
/** Claims drawn as a hollow dot at one year. */
export const CLAIM_POINTS = ["competed_at", "owned_board"] as const

/** One claim: ["typeIndex:id" of the other node, predicate, first year, last
 *  year, approximate]. */
export type GraphClaimMark = [string, string, number, number, boolean]
/** nodes: names for the marks' keys, since a claimed node need not be in any story. */
export type GraphStructure = { nodes: Record<string, { name: string; href: string | null }>; marks: GraphClaimMark[] }
export const emptyStructure = (): GraphStructure => ({ nodes: {}, marks: [] })

/** A story dated across more than this many years is a span: drawn as a faint
 *  bar on the Path, never a dot per year (the Sketches rule). */
export const SPAN_YEARS = 3

/** Containers a node needs to show in the sky, unless that leaves too few. */
const SKY_MIN_CONTAINERS = 2
const SKY_MIN_NODES = 40

/** A source too small to fill the sky shows every node instead of hiding most. */
export function skyMinimum(index: GraphIndex): number {
  let passing = 0
  for (const n of index.nodes) if (!n[6] && n[4] >= SKY_MIN_CONTAINERS) passing++
  return passing < SKY_MIN_NODES ? 1 : SKY_MIN_CONTAINERS
}

/** Parse ?focus={type}:{id} against the index. Null on anything unknown. */
export function findFocus(index: GraphIndex, focus: string | string[] | undefined): number | null {
  const parsed = parseFocus(focus)
  if (!parsed) return null
  const t = GRAPH_TYPES.indexOf(parsed.type)
  const i = index.nodes.findIndex((n) => n[0] === t && n[1] === parsed.id)
  return i < 0 ? null : i
}

export function parseFocus(focus: string | string[] | null | undefined): { type: GraphType; id: string } | null {
  if (typeof focus !== "string") return null
  const at = focus.indexOf(":")
  const type = focus.slice(0, at) as GraphType
  const id = focus.slice(at + 1)
  return at < 1 || !id || !GRAPH_TYPES.includes(type) ? null : { type, id }
}

/** Section and chip labels, in GRAPH_TYPES order. */
export const TYPE_LABELS = ["People", "Places", "Brands and shops", "Events", "Boards"]

/** "{stories} stories · {riders} riders · ...": the Collective's scale line. */
export function collectiveScaleLine(t: GraphIndex["totals"]): string {
  const f = (n: number) => n.toLocaleString("en-US")
  return ([[t.stories, "stories"], [t.people, "riders"], [t.places, "places"], [t.orgs, "brands and shops"]] as const)
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${f(n)} ${label}`)
    .join(" · ")
}
