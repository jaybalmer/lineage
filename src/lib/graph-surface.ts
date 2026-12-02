// What differs between the two pages that draw the story graph: the FNRad
// Archive and the Collective. Client-safe. Server pages pass the plain
// SurfaceRef (serialisable); client components turn it into a GraphSurface.
// (linestry-ops briefs/collective-constellation-brief-v1.md, T5)

import { FNRAD_ARCHIVE_HREF } from "@/lib/fnrad"
import { REPORT_HREF, archivePathHref } from "@/lib/fnrad-archive-shared"
import type { ArchiveNodeStories } from "@/lib/fnrad-archive-shared"
import { LEGAL_CONTACT } from "@/components/legal/legal-shell"
import { GRAPH_SOURCES, GRAPH_TYPES } from "@/lib/story-graph-shared"
import type { GraphContainer, GraphIndex, GraphNodeStories, GraphSelection, GraphStructure } from "@/lib/story-graph-shared"

export type SurfaceRef = { kind: "fnrad" } | { kind: "collective"; basePath: string; source: GraphSelection }

/** A story as the explorer draws it, whichever endpoint it came from. */
export type ExplorerStory = {
  /** GRAPH_SOURCES index. */
  source: number
  container: string
  seconds: number | null
  title: string
  excerpt: string
  start: number | null
  end: number | null
  /** Other subjects as "typeIndex:id". */
  others: string[]
}
/** structure: claimed years for the Path. Absent on the FNRad surface. */
export type ExplorerStories = { stories: ExplorerStory[]; containers: Record<string, GraphContainer>; structure?: GraphStructure }

export type GraphSurface = {
  /** Distinguishes cached node stories between surfaces. */
  key: string
  /** Event names are `${analytics}_viewed` and so on. */
  analytics: string
  analyticsProps: Record<string, unknown>
  docTitle: (name: string | null) => string
  baseHref: string
  /** This page, focused on a node and open on its Path. */
  nodeHref: (type: number, id: string) => string
  /** Count shown against a node in the panel and search: [singular, plural]. */
  containerNoun: [string, string]
  /** Right-hand counts on a browse-list row. */
  listCounts: (containers: number, stories: number) => string
  retold: boolean
  /** Scroll offset for in-page jumps: the app nav is sticky, the archive has none. */
  scrollMargin: string
  /** Label each story with its source. */
  mixesSources: boolean
  reportHref: (name: string) => string
  fetchStories: (focus: string, index: GraphIndex) => Promise<ExplorerStories | null>
  text: {
    empty: string
    searchLabel: string
    viewsLabel: string
    panelLabel: (name: string) => string
    browseHeading: string
    browseAll: string
    constellationAlt: string
    pathLabel: (name: string) => string
  }
}

const f = (n: number) => n.toLocaleString("en-US")
const storiesWord = (n: number) => (n === 1 ? "story" : "stories")

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url)
    return r.ok ? ((await r.json()) as T) : null
  } catch {
    return null
  }
}

/** The Collective focused on a node. `source` is left out for "all". */
export function collectiveHref(basePath: string, opts: { source?: GraphSelection; type?: number; id?: string; view?: "path" } = {}): string {
  const q: string[] = []
  if (opts.source && opts.source !== "all") q.push(`source=${opts.source}`)
  if (opts.type != null && opts.id) q.push(`focus=${GRAPH_TYPES[opts.type]}:${encodeURIComponent(opts.id)}`)
  if (opts.view) q.push(`view=${opts.view}`)
  return q.length ? `${basePath}?${q.join("&")}` : basePath
}

const FNRAD_SURFACE: GraphSurface = {
  key: "fnrad",
  analytics: "fnrad_archive",
  analyticsProps: {},
  docTitle: (name) => (name ? `${name} in the FNRad Archive` : "The FNRad Archive on Linestry"),
  baseHref: FNRAD_ARCHIVE_HREF,
  nodeHref: archivePathHref,
  containerNoun: ["episode", "episodes"],
  listCounts: (eps, stories) => `${f(eps)} ep · ${f(stories)} ${storiesWord(stories)}`,
  retold: true,
  scrollMargin: "scroll-mt-6",
  mixesSources: false,
  reportHref: REPORT_HREF,
  async fetchStories(focus, index) {
    const data = await getJson<ArchiveNodeStories>(`/api/fnrad/archive/node?focus=${encodeURIComponent(focus)}`)
    if (!data) return null
    const episodes = new Map(index.episodes.map((e) => [e[0], e]))
    const source = GRAPH_SOURCES.findIndex((s) => s.key === "fnrad")
    const containers: ExplorerStories["containers"] = {}
    const stories = data.stories.map(([container, seconds, title, excerpt, start, end, others]) => {
      const e = episodes.get(container)
      containers[container] = { kind: "episode", label: e?.[3] ?? "", href: e?.[1] ? `/t/${e[1]}` : null, mediaUrl: data.media[container] }
      return { source, container, seconds, title, excerpt, start, end, others }
    })
    return { stories, containers }
  },
  text: {
    empty: "The archive map is being built. The lists below have everything.",
    searchLabel: "Search the archive",
    viewsLabel: "View the archive as",
    panelLabel: (name) => `${name} in the archive`,
    browseHeading: "Browse the archive",
    browseAll: "Browse the whole archive",
    constellationAlt: "A map of the people, places and brands named across the FNRad archive. Everything on it is also in the lists below.",
    pathLabel: (name) => `${name}'s path through the archive, year by year, with the riders, places and brands told in the same stories`,
  },
}

function collectiveSurface(basePath: string, source: GraphSelection): GraphSurface {
  return {
    key: `collective:${source}`,
    analytics: "collective",
    analyticsProps: { selection: source },
    docTitle: (name) => (name ? `${name} in the Collective on Linestry` : "The Collective on Linestry"),
    baseHref: collectiveHref(basePath, { source }),
    nodeHref: (type, id) => collectiveHref(basePath, { source, type, id, view: "path" }),
    containerNoun: ["source", "sources"],
    listCounts: (_, stories) => `${f(stories)} ${storiesWord(stories)}`,
    // Retellings are FNRad's own groupings (D8).
    retold: source === "all" || source === "fnrad",
    scrollMargin: "scroll-mt-36",
    mixesSources: source === "all",
    reportHref: (name) => `mailto:${LEGAL_CONTACT}?subject=${encodeURIComponent(`Collective: problem with ${name}`)}`,
    async fetchStories(focus) {
      const data = await getJson<GraphNodeStories & { structure: GraphStructure }>(`/api/collective/node?focus=${encodeURIComponent(focus)}&source=${source}`)
      if (!data) return null
      return {
        containers: data.containers,
        structure: data.structure,
        stories: data.stories.map(([s, container, seconds, title, excerpt, start, end, others]) => ({
          source: s,
          container,
          seconds,
          title,
          excerpt,
          start,
          end,
          others,
        })),
      }
    },
    text: {
      empty:
        source === "members"
          ? "No member stories are connected yet. Add yours and it shows up here."
          : source === "videos"
            ? "No videos are connected yet."
            : "The Collective did not load. Try again in a moment.",
      searchLabel: "Search the Collective",
      viewsLabel: "View the Collective as",
      panelLabel: (name) => `${name} in the Collective`,
      browseHeading: "Browse the Collective",
      browseAll: "Browse the whole Collective",
      constellationAlt:
        "A map of the people, places and brands named across the Collective's stories. Everything on it is also in the lists below.",
      pathLabel: (name) => `${name}'s path through the Collective, year by year, with the riders, places and brands told in the same stories`,
    },
  }
}

export function graphSurface(ref: SurfaceRef): GraphSurface {
  return ref.kind === "fnrad" ? FNRAD_SURFACE : collectiveSurface(ref.basePath, ref.source)
}
