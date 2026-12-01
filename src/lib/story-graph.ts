// The story graph build (linestry-ops briefs/collective-constellation-brief-v1.md,
// T1 to T3). Server only.
//
// Each source adapter reads its own tables and returns the same flat shape: one
// ref per (subject, container, story). buildGraphIndex() turns any set of
// sources into one index. Nothing here caches; fnrad-archive.ts and
// collective-graph.ts own the caches.
//
// Public data only: published mentions on live episodes, and public member
// stories. podcast_staging_* and private stories are never read here.

import { getServiceClient } from "@/lib/auth"
import { episodeDisplayLabel } from "@/lib/fnrad"
import { mentionHref } from "@/lib/mention-links"
import type { PublicTimelineEntities } from "@/lib/public-timeline-read"
import type { MentionSubjectType } from "@/types"
import { EDGES_PER_NODE, GRAPH_TYPES, ROLL_CALL } from "@/lib/story-graph-shared"
import type { GraphEdge, GraphEpisode, GraphIndex, GraphNode, GraphType } from "@/lib/story-graph-shared"

export const PAGE = 1000 // PostgREST row cap per request
export const ID_CHUNK = 150 // keeps .in() URLs well under the gateway limit

export function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n))
  return out
}

function isLive(row: { public_enabled: boolean | null; publish_at: string | null }, now: number): boolean {
  if (row.public_enabled !== true) return false
  if (!row.publish_at) return true
  const at = Date.parse(row.publish_at)
  return Number.isFinite(at) && at <= now
}

/** The show's own label and the year, never the internal episode_number (Part C). */
function episodeLabel(e: { episode_label: string | null; year: number | null; start_date: string | null }): string {
  const year = e.year ?? (e.start_date ? Number(e.start_date.slice(0, 4)) : null)
  return [episodeDisplayLabel(e), year ? String(year) : null].filter(Boolean).join(" · ")
}

type EpisodeRow = {
  id: string
  name: string
  public_slug: string | null
  start_date: string | null
  year: number | null
  episode_label: string | null
  public_enabled: boolean | null
  publish_at: string | null
}
type MentionRow = { episode_event_id: string; subject_type: MentionSubjectType; subject_id: string; timestamp_seconds: number | null }

export const emptyGraphIndex = (): GraphIndex => ({
  built_at: new Date().toISOString(),
  totals: { episodes: 0, stories: 0, people: 0, places: 0, orgs: 0, boards: 0, events: 0 },
  nodes: [],
  edges: [],
  episodes: [],
})

/** Names for every subject, by type, chunked. Profiles first, catalog people win. */
export async function resolveNames(db: ReturnType<typeof getServiceClient>, ids: Record<GraphType, string[]>) {
  const entities: PublicTimelineEntities = { people: {}, places: {}, events: {}, orgs: {}, boards: {} }
  const read = async <T>(table: string, cols: string, list: string[]): Promise<T[]> => {
    const out: T[] = []
    await Promise.all(
      chunks(list, ID_CHUNK).map(async (part) => {
        const { data, error } = await db.from(table).select(cols).in("id", part)
        if (error) throw new Error(`${table}: ${error.message}`)
        out.push(...((data ?? []) as T[]))
      }),
    )
    return out
  }
  type Named = { id: string; name: string }
  type Person = { id: string; display_name: string | null }
  type Board = { id: string; brand: string; model: string; model_year: number | null }
  const [profiles, people, places, orgs, events, boards] = await Promise.all([
    read<Person>("profiles", "id, display_name", ids.person),
    read<Person>("people", "id, display_name", ids.person),
    read<Named>("places", "id, name", ids.place),
    read<Named>("orgs", "id, name", ids.org),
    read<Named>("events", "id, name", ids.event),
    read<Board>("boards", "id, brand, model, model_year", ids.board),
  ])
  // mentionHref only reads the name fields; the rest of each Lite shape is unused here.
  for (const r of [...profiles, ...people]) {
    if (r.display_name) entities.people[r.id] = { id: r.id, display_name: r.display_name } as never
  }
  for (const r of places) entities.places[r.id] = { id: r.id, name: r.name } as never
  for (const r of orgs) entities.orgs[r.id] = { id: r.id, name: r.name } as never
  for (const r of events) entities.events[r.id] = { id: r.id, name: r.name } as never
  for (const r of boards) entities.boards[r.id] = r as never
  return entities
}

export function nameOf(type: GraphType, id: string, e: PublicTimelineEntities): string | null {
  if (type === "person") return e.people[id]?.display_name ?? null
  if (type === "place") return e.places[id]?.name ?? null
  if (type === "org") return e.orgs[id]?.name ?? null
  if (type === "event") return e.events[id]?.name ?? null
  const b = e.boards[id]
  return b ? [b.brand, b.model].filter(Boolean).join(" ") || null : null
}

// ── sources ─────────────────────────────────────────────────────────────────

/** One subject named in one container. story is null when the mention has no
 *  moment: it counts the container, and is in no story. */
export type GraphRef = { subject: string; type: GraphType; id: string; container: string; story: string | null }
export type GraphSourceData = {
  refs: GraphRef[]
  /** Names left out of the drawing (a show's host is in every episode). */
  hostNames: readonly string[]
  /** Live episodes, for podcast sources. Story counts are filled by the build. */
  episodes: GraphEpisode[]
}

/** A podcast: every published mention on the show's live episodes. A story is
 *  one (episode, timestamp). */
export async function loadPodcastSource({ showSlug, hostNames }: { showSlug: string; hostNames: readonly string[] }): Promise<GraphSourceData> {
  const empty: GraphSourceData = { refs: [], hostNames, episodes: [] }
  const db = getServiceClient()
  const now = Date.now()

  // A failed lookup must throw, not read as "no show": an empty index returned
  // here used to be cached for the hour and blanked /fnrad/archive.
  const { data: show, error: showError } = await db.from("orgs").select("id").eq("public_slug", showSlug).maybeSingle()
  if (showError) throw new Error(`show: ${showError.message}`)
  const showId = (show as { id: string } | null)?.id
  if (!showId) return empty

  const episodeRows: EpisodeRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("events")
      .select("id, name, public_slug, start_date, year, episode_label, public_enabled, publish_at")
      .eq("event_type", "episode")
      .eq("show_org_id", showId)
      .order("id")
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`episodes: ${error.message}`)
    const page = (data ?? []) as EpisodeRow[]
    episodeRows.push(...page)
    if (page.length < PAGE) break
  }
  const live = episodeRows.filter((e) => isLive(e, now))
  if (!live.length) return empty

  // Every published mention on a live episode, paged per episode chunk.
  const mentions: MentionRow[] = []
  await Promise.all(
    chunks(live.map((e) => e.id), 40).map(async (ids) => {
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db
          .from("mentions")
          .select("episode_event_id, subject_type, subject_id, timestamp_seconds")
          .in("episode_event_id", ids)
          .eq("status", "published")
          .order("id")
          .range(from, from + PAGE - 1)
        if (error) throw new Error(`mentions: ${error.message}`)
        const page = (data ?? []) as MentionRow[]
        mentions.push(...page)
        if (page.length < PAGE) break
      }
    }),
  )

  const refs: GraphRef[] = []
  for (const m of mentions) {
    if (!(GRAPH_TYPES as readonly string[]).includes(m.subject_type)) continue
    refs.push({
      subject: `${m.subject_type}:${m.subject_id}`,
      type: m.subject_type as GraphType,
      id: m.subject_id,
      container: m.episode_event_id,
      story: m.timestamp_seconds == null ? null : `${m.episode_event_id}|${m.timestamp_seconds}`,
    })
  }
  return {
    refs,
    hostNames,
    episodes: live.map((e): GraphEpisode => [e.id, e.public_slug, episodeLabel(e), e.name, e.start_date ?? "", 0]),
  }
}

/** One public member story and the subjects it connects. */
export type MemberStory = {
  id: string
  author_id: string
  /** YYYY-MM-DD */
  story_date: string
  created_at: string
  /** "type:id" keys, no repeats. */
  subjects: string[]
}

/** Every public story, by the same rule GET /api/stories applies: visibility
 *  public, author not archived. Riders come from story_riders_public (PB-009).
 *  Phase: community filter. Stories carry no community_id yet, so none is
 *  applied (D4). */
export async function loadMemberStories(): Promise<MemberStory[]> {
  const db = getServiceClient()
  const pages = async <T>(label: string, page: (from: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> => {
    const out: T[] = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await page(from)
      if (error) throw new Error(`${label}: ${error.message}`)
      const rows = (data ?? []) as T[]
      out.push(...rows)
      if (rows.length < PAGE) return out
    }
  }

  type StoryRow = {
    id: string
    author_id: string
    story_date: string
    created_at: string
    on_timeline: boolean | null
    linked_place_id: string | null
    linked_event_id: string | null
    linked_org_id: string | null
  }
  const [rows, archived] = await Promise.all([
    pages<StoryRow>("stories", (from) =>
      db
        .from("stories")
        .select("id, author_id, story_date, created_at, on_timeline, linked_place_id, linked_event_id, linked_org_id")
        .eq("visibility", "public")
        .order("id")
        .range(from, from + PAGE - 1),
    ),
    pages<{ id: string }>("archived authors", (from) =>
      db.from("profiles").select("id").eq("is_archived", true).order("id").range(from, from + PAGE - 1),
    ),
  ])
  const gone = new Set(archived.map((r) => r.id))
  const stories = rows.filter((s) => !gone.has(s.author_id))

  const links = new Map<string, Set<string>>(stories.map((s) => [s.id, new Set<string>()]))
  const add = (storyId: string, type: GraphType, id: string | null) => {
    if (id) links.get(storyId)?.add(`${type}:${id}`)
  }
  for (const s of stories) {
    add(s.id, "person", s.author_id)
    add(s.id, "place", s.linked_place_id)
    add(s.id, "event", s.linked_event_id)
    add(s.id, "org", s.linked_org_id)
  }

  const junctions = [
    ["story_riders_public", "rider_id", "person"],
    ["story_places", "place_id", "place"],
    ["story_events", "event_id", "event"],
    ["story_orgs", "org_id", "org"],
    ["story_boards", "board_id", "board"],
  ] as const
  await Promise.all(
    junctions.map(async ([table, col, type]) => {
      await Promise.all(
        chunks(stories.map((s) => s.id), ID_CHUNK).map(async (ids) => {
          const found = await pages<Record<string, string>>(table, (from) =>
            db.from(table).select(`story_id, ${col}`).in("story_id", ids).order("story_id").order(col).range(from, from + PAGE - 1),
          )
          for (const r of found) add(r.story_id, type, r[col])
        }),
      )
    }),
  )

  // S4: the author is in the story only when it is on their own timeline. Last,
  // so an off-timeline story that also tags its author as a rider leaves them out.
  for (const s of stories) if (s.on_timeline === false) links.get(s.id)!.delete(`person:${s.author_id}`)

  return stories.map((s) => ({
    id: s.id,
    author_id: s.author_id,
    story_date: s.story_date,
    created_at: s.created_at,
    subjects: [...links.get(s.id)!].sort(),
  }))
}

export function memberSource(stories: MemberStory[]): GraphSourceData {
  return {
    hostNames: [],
    episodes: [],
    refs: stories.flatMap((s) =>
      s.subjects.map((subject): GraphRef => {
        const at = subject.indexOf(":")
        return { subject, type: subject.slice(0, at) as GraphType, id: subject.slice(at + 1), container: s.id, story: `s:${s.id}` }
      }),
    ),
  }
}

// ── the build ───────────────────────────────────────────────────────────────

/** One index from any set of sources. */
export async function buildGraphIndex(sources: GraphSourceData[]): Promise<GraphIndex> {
  const db = getServiceClient()

  // Per subject: containers and stories.
  type Stat = { type: GraphType; id: string; containers: Set<string>; stories: Set<string> }
  const stats = new Map<string, Stat>()
  const storySubjects = new Map<string, Set<string>>()
  const storyContainer = new Map<string, string>()
  for (const { refs } of sources) {
    for (const r of refs) {
      let s = stats.get(r.subject)
      if (!s) {
        s = { type: r.type, id: r.id, containers: new Set(), stories: new Set() }
        stats.set(r.subject, s)
      }
      s.containers.add(r.container)
      if (r.story == null) continue
      s.stories.add(r.story)
      const set = storySubjects.get(r.story) ?? new Set<string>()
      set.add(r.subject)
      storySubjects.set(r.story, set)
      storyContainer.set(r.story, r.container)
    }
  }
  if (!stats.size && !sources.some((s) => s.episodes.length)) return emptyGraphIndex()

  const idsByType = Object.fromEntries(GRAPH_TYPES.map((t) => [t, [] as string[]])) as Record<GraphType, string[]>
  for (const s of stats.values()) idsByType[s.type].push(s.id)
  const entities = await resolveNames(db, idsByType)

  // Drop anything whose catalog row cannot be read: never render a bare id.
  const hosts = sources.flatMap((s) => s.hostNames).map((n) => n.toLowerCase())
  type Draft = { key: string; type: GraphType; id: string; name: string; href: string | null; eps: number; stories: number; host: boolean }
  const drafts: Draft[] = []
  let dropped = 0
  for (const [key, s] of stats) {
    const name = nameOf(s.type, s.id, entities)
    if (!name) {
      dropped++
      continue
    }
    drafts.push({
      key,
      type: s.type,
      id: s.id,
      name,
      href: mentionHref(s.type, s.id, entities),
      eps: s.containers.size,
      stories: s.stories.size,
      host: s.type === "person" && hosts.includes(name.trim().toLowerCase()),
    })
  }
  if (dropped) console.warn(`[story-graph] dropped ${dropped} subjects with no readable catalog row`)
  drafts.sort((a, b) => b.eps - a.eps || b.stories - a.stories || a.name.localeCompare(b.name))
  const indexOf = new Map(drafts.map((d, i) => [d.key, i]))

  // Edges: subjects named in the same story, weight = shared stories.
  const weights = new Map<string, number>()
  for (const subjects of storySubjects.values()) {
    if (subjects.size < 2 || subjects.size > ROLL_CALL) continue
    const idx = [...subjects].map((k) => indexOf.get(k)).filter((i): i is number => i != null).sort((a, b) => a - b)
    for (let i = 0; i < idx.length; i++) {
      for (let j = i + 1; j < idx.length; j++) {
        const k = `${idx[i]},${idx[j]}`
        weights.set(k, (weights.get(k) ?? 0) + 1)
      }
    }
  }
  const all: GraphEdge[] = [...weights].map(([k, w]) => {
    const [a, b] = k.split(",").map(Number)
    return [a, b, w]
  })
  const byNode = new Map<number, GraphEdge[]>()
  for (const e of all) {
    for (const n of [e[0], e[1]]) {
      const list = byNode.get(n) ?? []
      list.push(e)
      byNode.set(n, list)
    }
  }
  const keep = new Set<GraphEdge>()
  for (const list of byNode.values()) {
    list.sort((x, y) => y[2] - x[2])
    for (const e of list.slice(0, EDGES_PER_NODE)) keep.add(e)
  }
  const edges = [...keep].sort((x, y) => x[0] - y[0] || x[1] - y[1])

  // Stories per episode: distinct (episode, timestamp), the same definition as totals.stories.
  const storiesByContainer = new Map<string, number>()
  for (const c of storyContainer.values()) storiesByContainer.set(c, (storiesByContainer.get(c) ?? 0) + 1)
  const episodes = sources
    .flatMap((s) => s.episodes)
    .map((e): GraphEpisode => [e[0], e[1], e[2], e[3], e[4], storiesByContainer.get(e[0]) ?? 0])
    .sort((a, b) => b[4].localeCompare(a[4]) || a[3].localeCompare(b[3]))

  const count = (t: GraphType) => drafts.filter((d) => d.type === t).length
  return {
    built_at: new Date().toISOString(),
    totals: {
      episodes: episodes.length,
      stories: storySubjects.size,
      people: count("person"),
      places: count("place"),
      orgs: count("org"),
      boards: count("board"),
      events: count("event"),
    },
    nodes: drafts.map((d): GraphNode => [GRAPH_TYPES.indexOf(d.type), d.id, d.name, d.href, d.eps, d.stories, d.host]),
    edges,
    episodes,
  }
}
