// The FNRad Archive (briefs/fnrad-archive-surface-brief-v1.md, Part A1).
//
// Server only. Builds the small index the /fnrad/archive page ships with: every
// subject named on a LIVE FNRad episode, how many live episodes and stories name
// it, and who it shares stories with. No excerpts: stories load on demand per
// node from GET /api/mentions?shape=capped (D3).
//
// Public tables only (D1). podcast_staging_* is never read here: "published
// mention on a live episode" is the single switch for what the world sees.
//
// One build is shared by every visitor through unstable_cache (revalidated
// hourly, tag FNRAD_ARCHIVE_TAG). The staging publish and unpublish routes and
// the event public-link route invalidate the tag, so a newly live episode shows
// up without waiting for the hour.

import { unstable_cache } from "next/cache"
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from "d3-force"
import type { SimulationLinkDatum, SimulationNodeDatum } from "d3-force"
import { getServiceClient } from "@/lib/auth"
import { FNRAD_ARCHIVE_HREF, FNRAD_HOST_NAMES, FNRAD_SHOW_SLUG } from "@/lib/fnrad"
import { ID_CHUNK, PAGE, buildGraphIndex, chunks, emptyGraphIndex as emptyIndex, loadPodcastSource } from "@/lib/story-graph"
import type { GraphSourceData } from "@/lib/story-graph"
import { ROLL_CALL } from "@/lib/story-graph-shared"
import type { MentionSubjectType } from "@/types"
import { ARCHIVE_TYPES, FNRAD_ARCHIVE_TAG, archiveScaleLine } from "@/lib/fnrad-archive-shared"
import type { ArchiveCardData, ArchiveIndex, ArchiveNode, ArchiveNodeStories, ArchiveRetelling, ArchiveRetold, ArchiveType } from "@/lib/fnrad-archive-shared"

export { ARCHIVE_TYPES, FNRAD_ARCHIVE_TAG, REPORT_HREF, TYPE_LABELS, archiveScaleLine, findFocus } from "@/lib/fnrad-archive-shared"
export type { ArchiveCardData, ArchiveEdge, ArchiveEpisode, ArchiveIndex, ArchiveNode, ArchiveNodeStories, ArchiveRetelling, ArchiveRetold, ArchiveType } from "@/lib/fnrad-archive-shared"

type MentionRow = { episode_event_id: string; subject_type: MentionSubjectType; subject_id: string; timestamp_seconds: number | null }

/** The archive is the story graph built from one source: the show's episodes. */
export async function buildArchiveIndex(): Promise<ArchiveIndex> {
  return buildGraphIndex([await loadFnradSource()])
}

/** The FNRad source, shared with the Collective's "All". */
export function loadFnradSource(): Promise<GraphSourceData> {
  return loadPodcastSource({ showSlug: FNRAD_SHOW_SLUG, hostNames: FNRAD_HOST_NAMES })
}

/** Never cache an empty index. The live archive always has episodes, so an
 *  empty build means a read went wrong; throwing keeps it out of the cache and
 *  the next request rebuilds, instead of serving an empty archive for an hour. */
async function buildNonEmptyArchiveIndex(): Promise<ArchiveIndex> {
  const index = await buildArchiveIndex()
  if (!index.totals.episodes || !index.nodes.length) throw new Error("empty archive index, not caching")
  return index
}

/** The shared, cached index. One build per hour, or per invalidation. A failed
 *  or empty build throws (and is not cached); callers fall back to emptyIndex(). */
export const getArchiveIndex = unstable_cache(buildNonEmptyArchiveIndex, ["fnrad-archive-index-v4"], {
  revalidate: 3600,
  tags: [FNRAD_ARCHIVE_TAG],
})

export async function readArchiveIndex(): Promise<ArchiveIndex> {
  try {
    return await getArchiveIndex()
  } catch (e) {
    console.error("[fnrad-archive] index build failed", e)
    return emptyIndex()
  }
}

// ── The archive card (briefs/fnrad-archive-front-doors-brief-v1.md, A1) ──────

const SKY_NODES = 70
const SKY_LABELS = 8
const SKY_W = 1000
const SKY_H = 600

type SkyNode = SimulationNodeDatum & { i: number; r: number }
type SkyLink = SimulationLinkDatum<SkyNode> & { w: number }

/** Same population rule as the live sky (two or more episodes, host left out),
 *  laid out once with d3-force. d3-force seeds its own random source and the
 *  starting spiral is fixed, so one index always gives the same picture. */
export function buildArchiveCardData(index: ArchiveIndex): ArchiveCardData | null {
  if (!index.totals.episodes) return null

  // index.nodes is already sorted by episodes, then stories.
  const picks: number[] = []
  for (let i = 0; i < index.nodes.length && picks.length < SKY_NODES; i++) {
    const n = index.nodes[i]
    if (!n[6] && n[4] >= 2) picks.push(i)
  }
  const pos = new Map(picks.map((i, k) => [i, k]))
  // Radius is in final viewBox units; the layout is scaled, the stars are not.
  const radiusOf = (eps: number) => 2 + Math.sqrt(eps) * 1.8
  const nodes: SkyNode[] = picks.map((i, k) => {
    const a = k * 2.399963 // golden angle
    const d = 14 * Math.sqrt(k + 1)
    return { i, r: radiusOf(index.nodes[i][4]), x: Math.cos(a) * d * 1.6, y: Math.sin(a) * d }
  })
  const links: SkyLink[] = []
  for (const [a, b, w] of index.edges) {
    const ka = pos.get(a)
    const kb = pos.get(b)
    if (ka != null && kb != null) links.push({ source: nodes[ka], target: nodes[kb], w })
  }
  const sim = forceSimulation(nodes)
    .force("link", forceLink<SkyNode, SkyLink>(links).distance((l) => 90 - Math.min(40, l.w)).strength((l) => Math.min(0.7, 0.05 + l.w / 50)))
    .force("charge", forceManyBody().strength(-260))
    .force("x", forceX(0).strength(0.02))
    .force("y", forceY(0).strength(0.07))
    .force("collide", forceCollide<SkyNode>((d) => d.r * 1.8 + 12))
    .force("center", forceCenter(0, 0))
    .stop()
  for (let t = 0; t < 300; t++) sim.tick()

  // Fit into the right of the viewBox so the left stays quiet for the text.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const n of nodes) {
    minX = Math.min(minX, n.x!); maxX = Math.max(maxX, n.x!)
    minY = Math.min(minY, n.y!); maxY = Math.max(maxY, n.y!)
  }
  const box = { x0: 480, x1: SKY_W - 45, y0: 95, y1: SKY_H - 55 }
  const kx = (box.x1 - box.x0) / (maxX - minX || 1)
  const ky = (box.y1 - box.y0) / (maxY - minY || 1)
  const round = (v: number) => Math.round(v * 10) / 10
  const placed = nodes.map((n) => ({
    x: round(box.x0 + (n.x! - minX) * kx),
    y: round(box.y0 + (n.y! - minY) * ky),
    r: round(n.r),
  }))

  // Labels on the largest stars whose label box clears every label already placed.
  const labelled = new Set<number>()
  const boxes: [number, number, number, number][] = []
  for (let j = 0; j < placed.length && labelled.size < SKY_LABELS; j++) {
    const { x, y, r } = placed[j]
    const w = index.nodes[nodes[j].i][2].length * 9.5
    const bx: [number, number, number, number] = [x - w / 2, y - r - 26, x + w / 2, y - r - 4]
    if (bx[0] < 20 || bx[2] > SKY_W - 10 || bx[1] < 10) continue
    if (boxes.some((o) => bx[0] < o[2] + 8 && bx[2] > o[0] - 8 && bx[1] < o[3] + 4 && bx[3] > o[1] - 4)) continue
    boxes.push(bx)
    labelled.add(j)
  }

  const sky: ArchiveCardData["sky"] = {
    nodes: placed.map(({ x, y, r }, j) => [x, y, r, index.nodes[nodes[j].i][0], labelled.has(j) ? index.nodes[nodes[j].i][2] : null]),
    edges: links.map((l) => [pos.get((l.source as SkyNode).i)!, pos.get((l.target as SkyNode).i)!]),
  }

  // D5: the top person, place and brand by story count. Never hardcoded.
  const featured: ArchiveCardData["featured"] = []
  for (const type of ["person", "place", "org"] as const) {
    const t = ARCHIVE_TYPES.indexOf(type)
    let best: ArchiveNode | null = null
    for (const n of index.nodes) {
      if (n[0] !== t || n[6]) continue
      if (!best || n[5] > best[5]) best = n
    }
    if (best && best[5] > 0) {
      const focus = `${type}:${best[1]}`
      featured.push({ type: t, name: best[2], stories: best[5], focus, href: `${FNRAD_ARCHIVE_HREF}?focus=${encodeURIComponent(focus)}` })
    }
  }

  return { totals: index.totals, scaleLine: archiveScaleLine(index.totals), sky, featured }
}

const getArchiveCardDataCached = unstable_cache(
  async () => buildArchiveCardData(await getArchiveIndex()),
  ["fnrad-archive-card-v4"],
  { revalidate: 3600, tags: [FNRAD_ARCHIVE_TAG] },
)

/** The card data, or null when the archive is empty or the build failed. Every
 *  placement renders nothing on null. */
export async function getArchiveCardData(): Promise<ArchiveCardData | null> {
  try {
    return await getArchiveCardDataCached()
  } catch (e) {
    console.error("[fnrad-archive] card build failed", e)
    return null
  }
}

// ── One node's stories (Path view, pair panel, story list) ───────────────────

const nodeStoriesCached = unstable_cache(
  async (type: ArchiveType, id: string): Promise<ArchiveNodeStories> => {
    const index = await getArchiveIndex()
    const live = new Set(index.episodes.map((e) => e[0]))
    const date = new Map(index.episodes.map((e) => [e[0], e[4]]))
    const db = getServiceClient()

    type Own = { episode_event_id: string; timestamp_seconds: number | null; story_title: string | null; excerpt: string | null; story_start_year: number | null; story_end_year: number | null }
    const own: Own[] = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db
        .from("mentions")
        .select("episode_event_id, timestamp_seconds, story_title, excerpt, story_start_year, story_end_year")
        .eq("subject_type", type)
        .eq("subject_id", id)
        .eq("status", "published")
        .order("id")
        .range(from, from + PAGE - 1)
      if (error) throw new Error(`node mentions: ${error.message}`)
      const page = (data ?? []) as Own[]
      own.push(...page)
      if (page.length < PAGE) break
    }

    // One row per story (episode, timestamp) on a live episode.
    const stories = new Map<string, Own>()
    for (const m of own) {
      if (!live.has(m.episode_event_id) || m.timestamp_seconds == null) continue
      const k = `${m.episode_event_id}|${m.timestamp_seconds}`
      if (!stories.has(k)) stories.set(k, m)
    }

    // Everyone else named in those stories.
    const withByStory = new Map<string, Set<string>>()
    const episodes = [...new Set([...stories.values()].map((s) => s.episode_event_id))]
    const self = `${ARCHIVE_TYPES.indexOf(type)}:${id}`
    await Promise.all(
      chunks(episodes, 40).map(async (ids) => {
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await db
            .from("mentions")
            .select("episode_event_id, timestamp_seconds, subject_type, subject_id")
            .in("episode_event_id", ids)
            .eq("status", "published")
            .order("id")
            .range(from, from + PAGE - 1)
          if (error) throw new Error(`co-mentions: ${error.message}`)
          const page = (data ?? []) as MentionRow[]
          for (const m of page) {
            const k = `${m.episode_event_id}|${m.timestamp_seconds}`
            if (!stories.has(k)) continue
            const t = ARCHIVE_TYPES.indexOf(m.subject_type as ArchiveType)
            if (t < 0) continue
            const key = `${t}:${m.subject_id}`
            if (key === self) continue
            const set = withByStory.get(k) ?? new Set<string>()
            set.add(key)
            withByStory.set(k, set)
          }
          if (page.length < PAGE) break
        }
      }),
    )

    const out: ArchiveNodeStories["stories"] = [...stories.entries()].map(([k, s]) => {
      const others = [...(withByStory.get(k) ?? [])]
      return [
        s.episode_event_id,
        s.timestamp_seconds!,
        s.story_title ?? "",
        s.excerpt ?? "",
        s.story_start_year,
        s.story_end_year,
        // A roll call names too many to mean anything together (same rule as the edges).
        others.length + 1 > ROLL_CALL ? [] : others,
      ]
    })
    out.sort((a, b) => (date.get(b[0]) ?? "").localeCompare(date.get(a[0]) ?? "") || a[1] - b[1])

    // Media links for the "Listen at" links on each story.
    const media: Record<string, string> = {}
    await Promise.all(
      chunks(episodes, ID_CHUNK).map(async (ids) => {
        const { data, error } = await db.from("events").select("id, media_url").in("id", ids)
        if (error) throw new Error(`episode media: ${error.message}`)
        for (const r of (data ?? []) as { id: string; media_url: string | null }[]) if (r.media_url) media[r.id] = r.media_url
      }),
    )
    return { stories: out, media }
  },
  ["fnrad-archive-node-v1"],
  { revalidate: 3600, tags: [FNRAD_ARCHIVE_TAG] },
)

/** Every story about one node, with its years and the other subjects in it. */
export async function getArchiveNodeStories(type: ArchiveType, id: string): Promise<ArchiveNodeStories> {
  return nodeStoriesCached(type, id)
}

// ── Retold: stories told more than once (Pass B groupings) ───────────────────

type RetellingRow = { id: string; title: string; years: string | null; start_year: number | null; kind: "same_event" | "same_teller" }
type TellingRow = { retelling_id: string; episode_event_id: string; timestamp_seconds: number; role: string | null; position: number }

const retoldCached = unstable_cache(
  async (): Promise<ArchiveRetold> => {
    const index = await getArchiveIndex()
    const live = new Set(index.episodes.map((e) => e[0]))
    const db = getServiceClient()

    const { data: rData, error: rErr } = await db.from("fnrad_retellings").select("id, title, years, start_year, kind")
    if (rErr) throw new Error(`retellings: ${rErr.message}`)
    const tRows: TellingRow[] = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db
        .from("fnrad_retelling_tellings")
        .select("retelling_id, episode_event_id, timestamp_seconds, role, position")
        .order("retelling_id")
        .order("position")
        .range(from, from + PAGE - 1)
      if (error) throw new Error(`tellings: ${error.message}`)
      const page = (data ?? []) as TellingRow[]
      tRows.push(...page)
      if (page.length < PAGE) break
    }
    const tellings = tRows.filter((t) => live.has(t.episode_event_id))

    // Each telling's published story: title, excerpt and who is named in it.
    const want = new Set(tellings.map((t) => `${t.episode_event_id}|${t.timestamp_seconds}`))
    const story = new Map<string, { title: string; excerpt: string; subjects: Set<string> }>()
    const episodes = [...new Set(tellings.map((t) => t.episode_event_id))]
    await Promise.all(
      chunks(episodes, 40).map(async (ids) => {
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await db
            .from("mentions")
            .select("episode_event_id, timestamp_seconds, subject_type, subject_id, story_title, excerpt")
            .in("episode_event_id", ids)
            .eq("status", "published")
            .order("id")
            .range(from, from + PAGE - 1)
          if (error) throw new Error(`retold mentions: ${error.message}`)
          const page = (data ?? []) as (MentionRow & { story_title: string | null; excerpt: string | null })[]
          for (const m of page) {
            const k = `${m.episode_event_id}|${m.timestamp_seconds}`
            if (!want.has(k)) continue
            const s = story.get(k) ?? { title: m.story_title ?? "", excerpt: m.excerpt ?? "", subjects: new Set<string>() }
            const t = ARCHIVE_TYPES.indexOf(m.subject_type as ArchiveType)
            if (t >= 0) s.subjects.add(`${t}:${m.subject_id}`)
            story.set(k, s)
          }
          if (page.length < PAGE) break
        }
      }),
    )

    const byEntry = new Map<string, TellingRow[]>()
    for (const t of tellings) {
      if (!story.has(`${t.episode_event_id}|${t.timestamp_seconds}`)) continue
      byEntry.set(t.retelling_id, [...(byEntry.get(t.retelling_id) ?? []), t])
    }
    const entries: ArchiveRetold["entries"] = []
    for (const r of (rData ?? []) as RetellingRow[]) {
      const ts = byEntry.get(r.id) ?? []
      if (ts.length < 2) continue // a retelling needs two public tellings
      const subjects = new Set<string>()
      const out = ts.map((t): ArchiveRetelling[4][number] => {
        const s = story.get(`${t.episode_event_id}|${t.timestamp_seconds}`)!
        s.subjects.forEach((k) => subjects.add(k))
        return [t.episode_event_id, t.timestamp_seconds, t.role, s.title, s.excerpt]
      })
      entries.push([r.id, r.title, r.years, r.kind, out, [...subjects]])
    }
    const startOf = new Map(((rData ?? []) as RetellingRow[]).map((r) => [r.id, r.start_year ?? 9999]))
    entries.sort((a, b) => b[4].length - a[4].length || (startOf.get(a[0]) ?? 9999) - (startOf.get(b[0]) ?? 9999))

    const media: Record<string, string> = {}
    await Promise.all(
      chunks(episodes, ID_CHUNK).map(async (ids) => {
        const { data, error } = await db.from("events").select("id, media_url").in("id", ids)
        if (error) throw new Error(`retold media: ${error.message}`)
        for (const r of (data ?? []) as { id: string; media_url: string | null }[]) if (r.media_url) media[r.id] = r.media_url
      }),
    )
    return { entries, media }
  },
  ["fnrad-archive-retold-v1"],
  { revalidate: 3600, tags: [FNRAD_ARCHIVE_TAG] },
)

/** Every public retelling: entries with two or more tellings on live episodes. */
export async function getArchiveRetold(): Promise<ArchiveRetold> {
  return retoldCached()
}
