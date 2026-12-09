// The FNRad Archive index shape (briefs/fnrad-archive-surface-brief-v1.md, A1).
// Client-safe: types and pure helpers only. The server build lives in
// src/lib/fnrad-archive.ts, which re-exports everything here.

import { GRAPH_TYPES } from "@/lib/story-graph-shared"
import type { GraphIndex, GraphType } from "@/lib/story-graph-shared"
import { LEGAL_CONTACT } from "@/components/legal/legal-shell"

/** Cache tag for the shared index build. Writers that change what is live invalidate it. */
export const FNRAD_ARCHIVE_TAG = "fnrad-archive"

// The generic graph shape lives in story-graph-shared; the archive keeps its names.
export { GRAPH_TYPES as ARCHIVE_TYPES, SPAN_YEARS, TYPE_LABELS, findFocus } from "@/lib/story-graph-shared"
export type {
  GraphEdge as ArchiveEdge,
  GraphEpisode as ArchiveEpisode,
  GraphIndex as ArchiveIndex,
  GraphNode as ArchiveNode,
  GraphType as ArchiveType,
} from "@/lib/story-graph-shared"

/** The archive card's data (briefs/fnrad-archive-front-doors-brief-v1.md, A1).
 *  The sky is laid out on the server into a 1000 x 600 viewBox, so the card
 *  draws inline SVG and never loads d3. */
export type ArchiveCardData = {
  totals: GraphIndex["totals"]
  scaleLine: string
  sky: {
    /** [x, y, r, type index, label or null] */
    nodes: [number, number, number, number, string | null][]
    /** [node a, node b] into sky.nodes */
    edges: [number, number][]
  }
  /** Top person, place and brand by story count (D5), up to 3. */
  featured: { type: number; name: string; stories: number; focus: string; href: string }[]
}

/** Every story about one node (GET /api/fnrad/archive/node). Each story:
 *  [episode event id, timestamp seconds, title, excerpt, start year, end year,
 *   other subjects as "typeIndex:id"]. Newest episode first. */
export type ArchiveNodeStory = [string, number, string, string, number | null, number | null, string[]]
/** media: episode event id to its media URL, for "Listen at" links. */
export type ArchiveNodeStories = { stories: ArchiveNodeStory[]; media: Record<string, string> }

/** A story told more than once (Retold): [entry id, title, years as written,
 *  kind, tellings, subjects named across them as "typeIndex:id"]. Each telling:
 *  [episode event id, timestamp seconds, role, story title, excerpt]. Roles:
 *  did_it, was_there, heard_about, other. */
export type ArchiveRetelling = [
  string,
  string,
  string | null,
  "same_event" | "same_teller",
  [string, number, string | null, string, string][],
  string[],
]
export type ArchiveRetold = { entries: ArchiveRetelling[]; media: Record<string, string> }

/** The archive URL for a node, opening on its Path. Used by the browse lists
 *  and by entity pages linking into the archive. Path-only constant so this
 *  module stays free of app imports. */
export function archivePathHref(type: number | GraphType, id: string): string {
  const t = typeof type === "number" ? GRAPH_TYPES[type] : type
  return `/fnrad/archive?focus=${t}:${encodeURIComponent(id)}&view=path`
}

/** "Report a problem" (A6): no feedback widget reaches a chromeless page, so a
 *  mailto to the same contact /privacy uses. */
export function REPORT_HREF(name?: string): string {
  const subject = name ? `FNRad Archive: problem with ${name}` : "FNRad Archive: problem with a story"
  return `mailto:${LEGAL_CONTACT}?subject=${encodeURIComponent(subject)}`
}

/** "{episodes} episodes · {stories} stories · ..." from the index totals (Appendix A). */
export function archiveScaleLine(t: GraphIndex["totals"]): string {
  const f = (n: number) => n.toLocaleString("en-US")
  return [
    `${f(t.episodes)} episodes`,
    `${f(t.stories)} stories`,
    `${f(t.people)} riders`,
    `${f(t.places)} places`,
    `${f(t.orgs)} brands and shops`,
  ].join(" · ")
}

/** Places, events and boards named alongside a node in its archive stories
 *  (GET /api/fnrad/archive/summary). Catalog ids. */
export type ArchiveNamed = { places: string[]; events: string[]; boards: string[] }

/** The summary route's answer. */
export type ArchiveSummary =
  | { inArchive: true; episodes: number; stories: number; named?: ArchiveNamed }
  | { inArchive: false }
