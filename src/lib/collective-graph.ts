// The Collective's cached reads (linestry-ops briefs/collective-constellation-brief-v1.md,
// T4 and T6). Server only.
//
// One index per selection: everything, or one source. "fnrad" is the archive's
// own cached index, never a second build. The others revalidate hourly and are
// invalidated (STORY_GRAPH_TAG) by every story write, so a story made private or
// deleted is gone from the next load.

import { unstable_cache } from "next/cache"
import { getServiceClient } from "@/lib/auth"
import { DEFAULT_COMMUNITY_SLUG } from "@/lib/community"
import { getArchiveIndex, getArchiveNodeStories, loadFnradSource, readArchiveIndex } from "@/lib/fnrad-archive"
import { ID_CHUNK, buildGraphIndex, chunks, emptyGraphIndex, loadMemberStories, loadVideos, memberSource, videoSource } from "@/lib/story-graph"
import { eventSlug } from "@/lib/mock-data"
import { creditRoleLabel } from "@/lib/videos"
import type { EventCredit } from "@/types"
import { GRAPH_SOURCES, GRAPH_TYPES, ROLL_CALL, STORY_GRAPH_TAG } from "@/lib/story-graph-shared"
import type { GraphContainer, GraphIndex, GraphNodeStories, GraphNodeStory, GraphSelection, GraphSourceKey, GraphType } from "@/lib/story-graph-shared"

/** Characters of a member story shown on its card. Podcast excerpts run about this long. */
const EXCERPT_MAX = 400

const sourceIndex = (key: GraphSourceKey) => GRAPH_SOURCES.findIndex((s) => s.key === key)

// ── indexes ─────────────────────────────────────────────────────────────────

const getAllIndex = unstable_cache(
  async (): Promise<GraphIndex> => {
    const [fnrad, members, videos] = await Promise.all([loadFnradSource(), loadMemberStories(), loadVideos()])
    const index = await buildGraphIndex([fnrad, memberSource(members), videoSource(videos)])
    // Same guard as the archive: no episodes means a read went wrong.
    if (!index.totals.episodes || !index.nodes.length) throw new Error("empty collective index, not caching")
    return index
  },
  ["story-graph-all-v2"],
  { revalidate: 3600, tags: [STORY_GRAPH_TAG] },
)

/** May be legitimately empty: no public story with a link yet. */
const getMembersIndex = unstable_cache(
  async (): Promise<GraphIndex> => buildGraphIndex([memberSource(await loadMemberStories())]),
  ["story-graph-members-v1"],
  { revalidate: 3600, tags: [STORY_GRAPH_TAG] },
)

const getVideosIndex = unstable_cache(
  async (): Promise<GraphIndex> => buildGraphIndex([videoSource(await loadVideos())]),
  ["story-graph-videos-v1"],
  { revalidate: 3600, tags: [STORY_GRAPH_TAG] },
)

export function getStoryGraphIndex(selection: GraphSelection): Promise<GraphIndex> {
  if (selection === "fnrad") return getArchiveIndex()
  if (selection === "members") return getMembersIndex()
  return selection === "videos" ? getVideosIndex() : getAllIndex()
}

/** The index, plus whether the build failed, so a page can tell an empty source
 *  from a read that did not work. */
export async function readStoryGraphIndex(selection: GraphSelection): Promise<{ index: GraphIndex; failed: boolean }> {
  try {
    return { index: await getStoryGraphIndex(selection), failed: false }
  } catch (e) {
    console.error(`[collective] ${selection} index build failed`, e)
    return { index: emptyGraphIndex(), failed: true }
  }
}

/** Archive nodes the Collective holds more stories for ("type:id" keys). A
 *  story belongs to one source, so "more than the archive" is exactly "named in
 *  another source". Empty on failure: the archive page never depends on it. */
export async function readCollectiveExtras(): Promise<string[]> {
  const [archive, ...others] = await Promise.all([readArchiveIndex(), readStoryGraphIndex("members"), readStoryGraphIndex("videos")])
  const inArchive = new Set(archive.nodes.map((n) => `${n[0]}:${n[1]}`))
  const extras = new Set<string>()
  for (const { index } of others) {
    for (const n of index.nodes) if (n[5] > 0 && inArchive.has(`${n[0]}:${n[1]}`)) extras.add(`${n[0]}:${n[1]}`)
  }
  return [...extras]
}

// ── one node's stories ──────────────────────────────────────────────────────

/** A story plus the date it was told, for ordering across sources. */
type Told = { told: string; story: GraphNodeStory }
type SourceStories = { told: Told[]; containers: Record<string, GraphContainer> }

async function podcastNodeStories(type: GraphType, id: string): Promise<SourceStories> {
  const [data, index] = await Promise.all([getArchiveNodeStories(type, id), getArchiveIndex()])
  const src = sourceIndex("fnrad")
  const episodes = new Map(index.episodes.map((e) => [e[0], e]))
  const containers: SourceStories["containers"] = {}
  const told = data.stories.map(([ep, ...rest]): Told => {
    const e = episodes.get(ep)
    if (!containers[ep]) {
      containers[ep] = { kind: "episode", label: e?.[3] ?? "", href: e?.[1] ? `/t/${e[1]}` : null, mediaUrl: data.media[ep] }
    }
    return { told: e?.[4] ?? "", story: [src, ep, ...rest] }
  })
  return { told, containers }
}

const memberNodeStories = unstable_cache(
  async (type: GraphType, id: string): Promise<SourceStories> => {
    const key = `${type}:${id}`
    const stories = (await loadMemberStories()).filter((s) => s.subjects.includes(key))
    if (!stories.length) return { told: [], containers: {} }

    const db = getServiceClient()
    const text = new Map<string, { title: string; excerpt: string }>()
    const authors = new Map<string, string>()
    await Promise.all([
      ...chunks(stories.map((s) => s.id), ID_CHUNK).map(async (ids) => {
        // Public again here: a story can go private between the two reads.
        const { data, error } = await db.from("stories").select("id, title, body").in("id", ids).eq("visibility", "public")
        if (error) throw new Error(`story text: ${error.message}`)
        for (const r of (data ?? []) as { id: string; title: string | null; body: string | null }[]) {
          text.set(r.id, { title: r.title ?? "", excerpt: excerptOf(r.body ?? "") })
        }
      }),
      ...chunks([...new Set(stories.map((s) => s.author_id))], ID_CHUNK).map(async (ids) => {
        const { data, error } = await db.from("profiles").select("id, display_name").in("id", ids)
        if (error) throw new Error(`story authors: ${error.message}`)
        for (const r of (data ?? []) as { id: string; display_name: string | null }[]) if (r.display_name) authors.set(r.id, r.display_name)
      }),
    ])

    const src = sourceIndex("members")
    const containers: SourceStories["containers"] = {}
    const told: Told[] = []
    for (const s of stories) {
      const t = text.get(s.id)
      if (!t) continue
      const year = Number(s.story_date.slice(0, 4)) || null
      const others = s.subjects.filter((k) => k !== key).map(indexedKey)
      containers[s.id] = {
        kind: "story",
        label: authors.get(s.author_id) ?? "a member",
        // Phase: community filter. Snowboarding is the only live community (D4).
        href: `/${DEFAULT_COMMUNITY_SLUG}/stories?focus=${s.id}`,
      }
      told.push({
        told: s.created_at.slice(0, 10),
        // A roll call names too many to mean anything together (same rule as the edges).
        story: [src, s.id, null, t.title, t.excerpt, year, year, s.subjects.length > ROLL_CALL ? [] : others],
      })
    }
    return { told, containers }
  },
  ["story-graph-member-node-v1"],
  { revalidate: 3600, tags: [STORY_GRAPH_TAG] },
)

const videoNodeStories = unstable_cache(
  async (type: GraphType, id: string): Promise<SourceStories> => {
    const out: SourceStories = { told: [], containers: {} }
    if (type !== "person" && type !== "event") return out
    const src = sourceIndex("videos")
    for (const v of await loadVideos()) {
      const roles = type === "person" ? v.credits.get(id) : undefined
      if (type === "event" ? v.id !== id : !roles) continue
      out.containers[v.id] = {
        kind: "video",
        label: v.watchable ? "Watch" : "See the video",
        href: `/${DEFAULT_COMMUNITY_SLUG}/events/${eventSlug({ name: v.name })}`,
      }
      const credit = roles?.map((r) => creditRoleLabel(r as EventCredit["role"])).join(", ")
      const excerpt = [credit, v.company && `Produced by ${v.company}`].filter(Boolean).map((s) => `${s}.`).join(" ")
      // The lines' rule again: a person's story holds the video, not its cast.
      const others = type === "event" ? [...v.credits.keys()].map((p) => indexedKey(`person:${p}`)) : [indexedKey(`event:${v.id}`)]
      out.told.push({ told: v.year ? `${v.year}` : "", story: [src, v.id, null, v.name, excerpt, v.year, v.year, others] })
    }
    return out
  },
  ["story-graph-video-node-v1"],
  { revalidate: 3600, tags: [STORY_GRAPH_TAG] },
)

function indexedKey(key: string): string {
  const at = key.indexOf(":")
  return `${GRAPH_TYPES.indexOf(key.slice(0, at) as GraphType)}:${key.slice(at + 1)}`
}

function excerptOf(body: string): string {
  const flat = body.replace(/\s+/g, " ").trim()
  if (flat.length <= EXCERPT_MAX) return flat
  const cut = flat.slice(0, EXCERPT_MAX)
  const space = cut.lastIndexOf(" ")
  return `${cut.slice(0, space > EXCERPT_MAX / 2 ? space : EXCERPT_MAX)}…`
}

/** Every story about one node in the selection, most recently told first. */
export async function getGraphNodeStories(selection: GraphSelection, type: GraphType, id: string): Promise<GraphNodeStories> {
  const parts = await Promise.all([
    selection === "all" || selection === "fnrad" ? podcastNodeStories(type, id) : null,
    selection === "all" || selection === "members" ? memberNodeStories(type, id) : null,
    selection === "all" || selection === "videos" ? videoNodeStories(type, id) : null,
  ])
  const told = parts.flatMap((p) => p?.told ?? [])
  told.sort((a, b) => b.told.localeCompare(a.told) || (a.story[2] ?? 0) - (b.story[2] ?? 0))
  return { stories: told.map((t) => t.story), containers: Object.assign({}, ...parts.map((p) => p?.containers)) }
}
