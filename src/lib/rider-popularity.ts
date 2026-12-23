// Rider popularity for the /people directory. Server only.
//
// Public data only: published mentions on live episodes, public stories and
// claims, video credits, and magazine issues with a public page.

import { unstable_cache } from "next/cache"
import { getServiceClient } from "@/lib/auth"
import { POPULARITY_WEIGHTS } from "@/lib/rider-popularity-shared"
import type { PopularitySignal, RiderPopularityMap } from "@/lib/rider-popularity-shared"

const PAGE = 1000 // PostgREST row cap per request

type PageResult = PromiseLike<{ data: unknown; error: { message: string } | null }>

/** Every row of a paged read. Callers must order by a unique key. */
async function readAll<T>(label: string, page: (from: number, to: number) => PageResult): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) throw new Error(`${label}: ${error.message}`)
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

async function buildRiderPopularity(): Promise<RiderPopularityMap> {
  const db = getServiceClient()
  const now = new Date().toISOString()

  const [episodes, mentions, stories, storyRiders, credits, issues, magazine, claims] = await Promise.all([
    // Same rule as isEpisodeLive in public-timeline-read.ts.
    readAll<{ id: string }>("episodes", (a, b) =>
      db.from("events").select("id").eq("public_enabled", true)
        .or(`publish_at.is.null,publish_at.lte.${now}`).order("id").range(a, b)),
    readAll<{ subject_id: string; episode_event_id: string }>("mentions", (a, b) =>
      db.from("mentions").select("subject_id, episode_event_id")
        .eq("subject_type", "person").eq("status", "published").order("id").range(a, b)),
    readAll<{ id: string }>("stories", (a, b) =>
      db.from("stories").select("id").eq("visibility", "public").order("id").range(a, b)),
    readAll<{ story_id: string; rider_id: string }>("story riders", (a, b) =>
      db.from("story_riders_public").select("story_id, rider_id").order("story_id").order("rider_id").range(a, b)),
    readAll<{ event_id: string; person_id: string }>("video credits", (a, b) =>
      db.from("event_credits").select("event_id, person_id").not("person_id", "is", null).order("id").range(a, b)),
    readAll<{ slug: string }>("magazine issues", (a, b) =>
      db.from("magazine_issues").select("slug").not("public_slug", "is", null).order("slug").range(a, b)),
    // Riders in the magazine, not the photographers and writers who made it.
    readAll<{ issue_slug: string; person_id: string }>("magazine credits", (a, b) =>
      db.from("magazine_credits").select("issue_slug, person_id").not("person_id", "is", null)
        .is("refuted_at", null).in("role", ["in_photo", "mentioned"]).order("id").range(a, b)),
    readAll<{ subject_id: string; object_id: string; predicate: string }>("claims", (a, b) =>
      db.from("claims_public").select("subject_id, object_id, predicate")
        .in("predicate", ["competed_at", "rode_with"]).eq("visibility", "public").order("id").range(a, b)),
  ])

  // person id -> signal -> the distinct things counted
  const seen = new Map<string, Partial<Record<PopularitySignal, Set<string>>>>()
  const add = (personId: string, signal: PopularitySignal, thing: string) => {
    let person = seen.get(personId)
    if (!person) seen.set(personId, (person = {}))
    ;(person[signal] ??= new Set()).add(thing)
  }

  const live = new Set(episodes.map((e) => e.id))
  for (const m of mentions) if (live.has(m.episode_event_id)) add(m.subject_id, "episodes", m.episode_event_id)
  const publicStories = new Set(stories.map((s) => s.id))
  for (const r of storyRiders) if (publicStories.has(r.story_id)) add(r.rider_id, "stories", r.story_id)
  for (const c of credits) add(c.person_id, "videos", c.event_id)
  const publicIssues = new Set(issues.map((i) => i.slug))
  for (const c of magazine) if (publicIssues.has(c.issue_slug)) add(c.person_id, "magazines", c.issue_slug)
  for (const c of claims) {
    if (c.predicate === "competed_at") add(c.subject_id, "contests", c.object_id)
    else {
      // Riding together connects both people, whoever logged it.
      add(c.subject_id, "rodeWith", c.object_id)
      add(c.object_id, "rodeWith", c.subject_id)
    }
  }

  const out: RiderPopularityMap = {}
  for (const [id, signals] of seen) {
    let score = 0
    for (const [signal, things] of Object.entries(signals) as [PopularitySignal, Set<string>][]) {
      score += POPULARITY_WEIGHTS[signal] * things.size
    }
    out[id] = { score, episodes: signals.episodes?.size, magazines: signals.magazines?.size }
  }
  return out
}

export const getRiderPopularity = unstable_cache(buildRiderPopularity, ["rider-popularity-v1"], { revalidate: 3600 })
