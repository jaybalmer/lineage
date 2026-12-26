import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { requireAuth } from "@/lib/auth"
import { createServerSupabaseClient } from "@/lib/supabase-server"
import { captureServerEvent } from "@/lib/analytics-server"
import { fireTagEvents } from "@/lib/invite-tracking-server"
import { pairStoryRiderTagEvents, isAsserterGloballyBlocked, setStoryRiderCredit } from "@/lib/tag-events"
import { creditFromBody, loadPhotoCredits } from "@/lib/photo-credits"
import { logTagActions } from "@/lib/tag-action-log"
import { awardContributionTokens, reverseContributionTokens } from "@/lib/tokens"
import { maybeMarkActivated } from "@/lib/activation"
import { invalidateStoryGraph } from "@/lib/story-graph-invalidate"
import { normalizeStoryAnchor, type StoryDatePrecision } from "@/lib/utils"
import type { StoryPhotoCredits, StoryReactionType } from "@/types"
import { validateSenditPicks } from "@/lib/senditdb"
import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * Send It DB Part B (B2): the story_boards rows for a story. `board_ids` is the
 * list of linked boards; a pick only decorates a board in it. When the body
 * carries no `board_picks`, `carry` (the rows being replaced) supplies each
 * surviving board's saved pick, so a client that sends board_ids alone never
 * strips a colourway.
 */
async function storyBoardRows(
  db: SupabaseClient,
  storyId: string,
  boardIds: string[],
  boardPicks: unknown,
  carry: Map<string, { senditdb_id: number | null; senditdb_variant_key: string | null }> | null,
) {
  const sent = new Map<string, { senditdb_id?: unknown; senditdb_variant_key?: unknown }>()
  if (Array.isArray(boardPicks)) {
    for (const p of boardPicks as Record<string, unknown>[]) {
      if (p && typeof p.board_id === "string") {
        sent.set(p.board_id, { senditdb_id: p.senditdb_id, senditdb_variant_key: p.variant_key ?? p.senditdb_variant_key })
      }
    }
  }
  const usePicks = Array.isArray(boardPicks)
  const raw = boardIds.map((bid) =>
    usePicks ? (sent.get(bid) ?? {}) : (carry?.get(bid) ?? {}),
  )
  const clean = await validateSenditPicks(db, raw)
  return boardIds.map((bid, i) => ({ story_id: storyId, board_id: bid, ...clean[i] }))
}

// Whitelist an incoming date_precision to the three valid values, defaulting
// to 'day' (a full date) for anything absent or malformed. Never let an
// arbitrary string reach the CHECK-constrained column.
function normalizePrecision(raw: unknown): StoryDatePrecision {
  return raw === "year" || raw === "month" ? raw : "day"
}

function getServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
}

// ── GET /api/stories ─────────────────────────────────────────────────────────
// Query params: id | author_id | place_id | event_id | org_id | board_id | rider_id | limit | sort | order
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const storyId   = searchParams.get("id")        // single-story fetch (focus pin)
  const authorId  = searchParams.get("author_id")
  const placeId   = searchParams.get("place_id")
  const eventId   = searchParams.get("event_id")
  const orgId     = searchParams.get("org_id")
  const boardId   = searchParams.get("board_id")
  const riderId   = searchParams.get("rider_id")  // stories that tag this rider
  // Story-author timeline toggle: "true"/"false" filters by on_timeline.
  // Absent = no filter, so the community feed and entity pages are unchanged.
  const onTimeline = searchParams.get("on_timeline")
  const limit     = Math.min(parseInt(searchParams.get("limit") ?? "50"), 100)
  const offset    = Math.max(parseInt(searchParams.get("offset") ?? "0"), 0)
  // BUG-055: the feed's "Recently added" sort needs stories paginated by when
  // they were POSTED (created_at), not by when the event happened (story_date).
  // Default stays story_date so every other caller is unchanged.
  const orderColumn = searchParams.get("sort") === "recent" ? "created_at" : "story_date"
  // BUG-193: the stories index offers an "Oldest first" timeline order, which
  // needs ascending pagination. Additive and opt-in: only an explicit
  // order=asc flips it, so every existing caller keeps descending order.
  const orderAsc = searchParams.get("order") === "asc"

  try {
    const supabase = getServiceClient()

    // Optional viewer identity, used for viewer_reaction and for letting an
    // author fetch their own non-public story via ?id=. requireAuth() is
    // deliberately not used here: this route must stay public, so a missing
    // session simply resolves to a null viewer.
    let viewerId: string | null = null
    try {
      const session = await createServerSupabaseClient()
      const { data: { user } } = await session.auth.getUser()
      viewerId = user?.id ?? null
    } catch {
      viewerId = null
    }

    // PB-009 Phase 1: rider_ids are fetched separately from story_riders_public
    // so the read goes through the approved-only view. Boards and photos stay
    // as embedded selects (not subject to PB-009 — neither table implicates a
    // person tag). The embed pattern can't directly reference a view with
    // PostgREST's relationship inference in every case, so the explicit
    // separate-fetch removes that risk.
    let query = supabase
      .from("stories")
      .select(`
        *,
        photos:story_photos(id, url, caption, sort_order),
        boards:story_boards(board_id, senditdb_id, senditdb_variant_key),
        author:profiles!author_id(display_name, avatar_url)
      `)
      .order(orderColumn, { ascending: orderAsc })
      .range(offset, offset + limit - 1)

    // Single-story fetch mirrors the stories RLS rule: public, or the viewer
    // is the author.
    //
    // BUG-106 gave the author's OWN authored list (?author_id === viewer) the
    // same rule, so an "Only Me" story survived the timeline refetch. BUG-157:
    // that carve-out was too narrow. A member who set a story to "Only Me"
    // watched it vanish from the stories index they wrote it on, with nothing
    // to say why, because that list is not author-scoped and fell to
    // public-only. Every list a signed-in viewer requests now carries their own
    // non-public rows, and StoryCard badges them "Only you" so the author can
    // tell which rows nobody else can see. This does not widen anyone else's
    // visibility: the or() is author_id-pinned to the viewer.
    if (storyId) {
      query = query.eq("id", storyId)
      query = viewerId
        ? query.or(`visibility.eq.public,author_id.eq.${viewerId}`)
        : query.eq("visibility", "public")
    } else {
      query = viewerId
        ? query.or(`visibility.eq.public,author_id.eq.${viewerId}`)
        : query.eq("visibility", "public")

      // Admin user archive: on list paths, hide stories authored by an archived
      // user. The viewer's own rows are exempt (an archived member still sees
      // their own stories, matching the storyId permalink path), so the viewer
      // is dropped from the exclusion set. author ids are UUIDs, safe to embed.
      const { data: archivedRows } = await supabase
        .from("profiles")
        .select("id")
        .eq("is_archived", true)
      const archivedIds = (archivedRows ?? [])
        .map((r: { id: string }) => r.id)
        .filter((id: string) => id !== viewerId)
      if (archivedIds.length > 0) {
        query = query.not("author_id", "in", `(${archivedIds.join(",")})`)
      }
    }

    if (authorId)  query = query.eq("author_id", authorId)
    if (onTimeline === "true")  query = query.eq("on_timeline", true)
    if (onTimeline === "false") query = query.eq("on_timeline", false)

    // Story Connections: place, event, and brand filters are a union of the
    // author's primary linked_* column and the community junction, so a
    // community-connected story surfaces on the place/event/brand pages.
    // Junction errors (e.g. migration not yet applied) and ids unsafe to embed
    // in a PostgREST or() filter both degrade to the original plain eq.
    if (orgId) {
      const { data: coRows, error: coErr } = await supabase
        .from("story_orgs")
        .select("story_id")
        .eq("org_id", orgId)
      const coIds = coErr ? [] : ((coRows ?? []) as { story_id: string }[]).map((r) => r.story_id)
      query = coIds.length > 0 && !/[,()'"]/.test(orgId)
        ? query.or(`linked_org_id.eq.${orgId},id.in.(${coIds.join(",")})`)
        : query.eq("linked_org_id", orgId)
    }
    if (placeId) {
      const { data: cpRows, error: cpErr } = await supabase
        .from("story_places")
        .select("story_id")
        .eq("place_id", placeId)
      const cpIds = cpErr ? [] : ((cpRows ?? []) as { story_id: string }[]).map((r) => r.story_id)
      query = cpIds.length > 0 && !/[,()'"]/.test(placeId)
        ? query.or(`linked_place_id.eq.${placeId},id.in.(${cpIds.join(",")})`)
        : query.eq("linked_place_id", placeId)
    }
    if (eventId) {
      const { data: ceRows, error: ceErr } = await supabase
        .from("story_events")
        .select("story_id")
        .eq("event_id", eventId)
      const ceIds = ceErr ? [] : ((ceRows ?? []) as { story_id: string }[]).map((r) => r.story_id)
      query = ceIds.length > 0 && !/[,()'"]/.test(eventId)
        ? query.or(`linked_event_id.eq.${eventId},id.in.(${ceIds.join(",")})`)
        : query.eq("linked_event_id", eventId)
    }

    // board_id and rider_id require a join filter — fetch IDs then filter
    if (boardId) {
      const { data: ids } = await supabase
        .from("story_boards")
        .select("story_id")
        .eq("board_id", boardId)
      const storyIds = (ids ?? []).map((r: { story_id: string }) => r.story_id)
      if (storyIds.length === 0) return NextResponse.json([])
      query = query.in("id", storyIds)
    }

    if (riderId) {
      const { data: ids } = await supabase
        .from("story_riders_public")
        .select("story_id")
        .eq("rider_id", riderId)
      const storyIds = (ids ?? []).map((r: { story_id: string }) => r.story_id)
      if (storyIds.length === 0) return NextResponse.json([])
      query = query.in("id", storyIds)
    }

    const { data, error } = await query
    if (error) throw error

    // Fetch rider_ids for the resulting stories from the approved-only view.
    const storyIds = (data ?? []).map((s: Record<string, unknown>) => s.id as string)
    let ridersByStory: Map<string, string[]> = new Map()
    let creditsByStory: Map<string, StoryPhotoCredits> = new Map()
    if (storyIds.length > 0) {
      const { data: riderRows } = await supabase
        .from("story_riders_public")
        .select("story_id, rider_id")
        .in("story_id", storyIds)
      for (const r of (riderRows ?? []) as { story_id: string; rider_id: string }[]) {
        const arr = ridersByStory.get(r.story_id) ?? []
        arr.push(r.rider_id)
        ridersByStory.set(r.story_id, arr)
      }
      creditsByStory = await loadPhotoCredits(supabase, (riderRows ?? []) as { story_id: string; rider_id: string }[])
    }

    // Reactions + comment counts, grouped per story in JS. At launch volume
    // fetching the raw rows is fine; if these tables grow, swap both fetches
    // for a grouped-count RPC without changing the response shape. Errors
    // degrade to empty counts so a story list never fails on this block
    // (also keeps the route deploy-order safe relative to the migration).
    const reactionsByStory = new Map<string, Partial<Record<StoryReactionType, number>>>()
    const viewerReactionByStory = new Map<string, StoryReactionType>()
    const commentCountByStory = new Map<string, number>()
    // Story Connections: community-added place/event/brand links per story. All
    // three junctions read the base table directly — they carry no tag_events,
    // so PB-009 view discipline does not apply to them.
    const communityPlacesByStory = new Map<string, { place_id: string; added_by: string | null }[]>()
    const communityEventsByStory = new Map<string, { event_id: string; added_by: string | null }[]>()
    const communityOrgsByStory = new Map<string, { org_id: string; added_by: string | null }[]>()
    if (storyIds.length > 0) {
      const [reactionRes, commentRes, cPlaceRes, cEventRes, cOrgRes] = await Promise.all([
        supabase
          .from("story_reactions")
          .select("story_id, reactor_id, reaction_type")
          .in("story_id", storyIds),
        supabase
          .from("story_comments")
          .select("story_id")
          .in("story_id", storyIds),
        supabase
          .from("story_places")
          .select("story_id, place_id, added_by")
          .in("story_id", storyIds),
        supabase
          .from("story_events")
          .select("story_id, event_id, added_by")
          .in("story_id", storyIds),
        supabase
          .from("story_orgs")
          .select("story_id, org_id, added_by")
          .in("story_id", storyIds),
      ])
      if (reactionRes.error) {
        console.error("[stories GET] reactions fetch failed:", reactionRes.error.message)
      }
      for (const r of (reactionRes.data ?? []) as { story_id: string; reactor_id: string; reaction_type: StoryReactionType }[]) {
        const summary = reactionsByStory.get(r.story_id) ?? {}
        summary[r.reaction_type] = (summary[r.reaction_type] ?? 0) + 1
        reactionsByStory.set(r.story_id, summary)
        if (viewerId && r.reactor_id === viewerId) {
          viewerReactionByStory.set(r.story_id, r.reaction_type)
        }
      }
      if (commentRes.error) {
        console.error("[stories GET] comment counts fetch failed:", commentRes.error.message)
      }
      for (const c of (commentRes.data ?? []) as { story_id: string }[]) {
        commentCountByStory.set(c.story_id, (commentCountByStory.get(c.story_id) ?? 0) + 1)
      }
      if (cPlaceRes.error) {
        console.error("[stories GET] story_places fetch failed:", cPlaceRes.error.message)
      }
      for (const r of (cPlaceRes.data ?? []) as { story_id: string; place_id: string; added_by: string | null }[]) {
        const arr = communityPlacesByStory.get(r.story_id) ?? []
        arr.push({ place_id: r.place_id, added_by: r.added_by })
        communityPlacesByStory.set(r.story_id, arr)
      }
      if (cEventRes.error) {
        console.error("[stories GET] story_events fetch failed:", cEventRes.error.message)
      }
      for (const r of (cEventRes.data ?? []) as { story_id: string; event_id: string; added_by: string | null }[]) {
        const arr = communityEventsByStory.get(r.story_id) ?? []
        arr.push({ event_id: r.event_id, added_by: r.added_by })
        communityEventsByStory.set(r.story_id, arr)
      }
      if (cOrgRes.error) {
        console.error("[stories GET] story_orgs fetch failed:", cOrgRes.error.message)
      }
      for (const r of (cOrgRes.data ?? []) as { story_id: string; org_id: string; added_by: string | null }[]) {
        const arr = communityOrgsByStory.get(r.story_id) ?? []
        arr.push({ org_id: r.org_id, added_by: r.added_by })
        communityOrgsByStory.set(r.story_id, arr)
      }
    }

    // Normalise joined arrays to flat ID arrays
    const stories = (data ?? []).map((s: Record<string, unknown>) => ({
      ...s,
      board_ids: ((s.boards as { board_id: string }[]) ?? []).map((b) => b.board_id),
      board_picks: ((s.boards as { board_id: string; senditdb_id: number | null; senditdb_variant_key: string | null }[]) ?? [])
        .filter((b) => b.senditdb_id != null)
        .map((b) => ({ board_id: b.board_id, senditdb_id: b.senditdb_id, variant_key: b.senditdb_variant_key ?? null })),
      rider_ids: ridersByStory.get(s.id as string) ?? [],
      photo_credits: creditsByStory.get(s.id as string) ?? {},
      community_places: communityPlacesByStory.get(s.id as string) ?? [],
      community_events: communityEventsByStory.get(s.id as string) ?? [],
      community_orgs: communityOrgsByStory.get(s.id as string) ?? [],
      boards: undefined,
      reaction_summary: reactionsByStory.get(s.id as string) ?? {},
      viewer_reaction: viewerReactionByStory.get(s.id as string) ?? null,
      comment_count: commentCountByStory.get(s.id as string) ?? 0,
    }))

    // BUG-122: never let a browser or CDN serve this list from cache. It is
    // viewer-specific (an author's own private stories via the own-rows
    // branch, plus viewer_reaction) and mutable, so a cached copy can resurface
    // a story the author has since deleted. no-store closes that path.
    return NextResponse.json(stories, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : (err as { message?: string })?.message ?? String(err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

// ── POST /api/stories ────────────────────────────────────────────────────────
// Body: { title?, body, story_date, visibility?, linked_event_id?,
//         linked_place_id?, board_ids?, rider_ids?, photo_credits?, photos? }
export async function POST(req: NextRequest) {
  const { user, response: authResponse } = await requireAuth()
  if (authResponse) return authResponse

  try {
    const supabase = getServiceClient()
    const body = await req.json()
    const {
      title, body: storyBody, story_date, visibility = "public",
      on_timeline = true,
      linked_event_id, linked_place_id, linked_org_id,
      board_ids = [], rider_ids = [],
      board_picks,   // Send It DB Part B: [{ board_id, senditdb_id, variant_key }]
      photo_credits, // { [rider_id]: "photographer" | "both" }; absent = rider
      photos = [],   // [{ url, caption?, sort_order? }]
      youtube_url,
      url,
    } = body

    if (!story_date) {
      return NextResponse.json({ error: "story_date is required" }, { status: 400 })
    }

    // Partial-date support: precision says how much of story_date is real; the
    // anchor is forced to match (year -> YYYY-01-01, month -> YYYY-MM-01) so
    // display can trust the pair regardless of what the client sent.
    const datePrecision = normalizePrecision(body.date_precision)
    const storyAnchor   = normalizeStoryAnchor(story_date, datePrecision)

    // PB-009 Phase 3: refuse the entire write if the author is globally
    // restricted AND the story tags riders. Stories with no riders are not
    // person-implicating, so a restricted author can still write them.
    // Tag-only restriction is Q4's locked decision.
    if ((rider_ids as string[]).length > 0
        && await isAsserterGloballyBlocked(supabase, user.id)) {
      return NextResponse.json(
        { ok: false, reason: "globally_blocked", error: "You don't have permission to create tags right now." },
        { status: 403 },
      )
    }

    // Insert story -- author_id always comes from the authenticated session
    const { data: story, error: storyErr } = await supabase
      .from("stories")
      .insert({
        author_id: user.id, title: title || null, body: storyBody ?? "",
        story_date: storyAnchor, date_precision: datePrecision, visibility,
        on_timeline,
        linked_event_id: linked_event_id || null,
        linked_place_id: linked_place_id || null,
        linked_org_id: linked_org_id || null,
        youtube_url: youtube_url || null,
        url: url || null,
      })
      .select()
      .single()

    if (storyErr || !story) throw storyErr ?? new Error("Insert failed")

    const storyId = story.id

    // The Collective draws from public stories. Runs when the response is sent,
    // so it covers the links written below, and still fires if one of them fails.
    invalidateStoryGraph()

    // Junction inserts surface errors. Before PB-008 Phase 2 these awaited
    // without checking the return; story_riders silently lost ghost riders
    // because of a stale FK to profiles(id). Now every junction failure is
    // visible to the caller.
    if (photos.length > 0) {
      const { error } = await supabase.from("story_photos").insert(
        photos.map((p: { url: string; caption?: string; sort_order?: number }, i: number) => ({
          story_id: storyId, url: p.url, caption: p.caption ?? null,
          sort_order: p.sort_order ?? i,
        }))
      )
      if (error) throw new Error(`story_photos insert failed: ${error.message}`)
    }

    if (board_ids.length > 0) {
      const { error } = await supabase.from("story_boards").insert(
        await storyBoardRows(supabase, storyId, board_ids as string[], board_picks, null)
      )
      if (error) throw new Error(`story_boards insert failed: ${error.message}`)
    }

    if (rider_ids.length > 0) {
      const { error } = await supabase.from("story_riders").insert(
        rider_ids.map((rid: string) => ({ story_id: storyId, rider_id: rid, credit: creditFromBody(photo_credits, rid) }))
      )
      if (error) throw new Error(`story_riders insert failed: ${error.message}`)

      // PB-009 Phase 1: pair every story_riders row with a tag_event. Phase 1
      // status defaults to 'approved' so behaviour is unchanged; the rows
      // exist so the _public view enforces correctly and Phase 2's owner
      // inbox has data to drive.
      const { paired, failed } = await pairStoryRiderTagEvents(supabase, {
        storyId, riderIds: rider_ids as string[], authorId: user.id,
        creditFor: (rid) => creditFromBody(photo_credits, rid),
      })
      if (failed > 0) {
        console.error(`[stories POST] tag_event pairing: ${paired} ok, ${failed} failed`)
      }
    }

    // Ambient-growth threshold: fire tag-event for every rider that's a
    // person id, in the background. Failures are non-fatal — the story is
    // already saved and the event endpoint logs its own errors.
    if (rider_ids.length > 0) {
      fireTagEvents(rider_ids as string[], user.id).catch((e) => {
        console.error("[stories] tag-event background fan-out failed:", e)
      })
    }

    // Token earning (brief §5.1): entry +1; media +1 when the story carries
    // at least one photo (one per story, not per photo); source +2 when it
    // links out (YouTube or article URL). Best-effort, never blocks the save.
    // source_ref ties all three awards to this story so deleting it reverses
    // exactly what it earned (BUG-103 claw-back; see DELETE below).
    const storyRef = `story:${storyId}`
    let tokensAwarded = await awardContributionTokens(supabase, user.id, 1, "contribution_entry", storyRef)
    if ((photos as unknown[]).length > 0) {
      tokensAwarded += await awardContributionTokens(supabase, user.id, 1, "contribution_media", storyRef)
    }
    if (youtube_url || url) {
      tokensAwarded += await awardContributionTokens(supabase, user.id, 2, "contribution_source", storyRef)
    }

    // First-story activation signal (D12). Counted AFTER the insert so the new
    // story is included and `count` is this story's ordinal. On a failed count
    // the props are null/false, never a wrong is_first: true.
    const { count: storyCount } = await supabase
      .from("stories")
      .select("id", { count: "exact", head: true })
      .eq("author_id", user.id)

    await captureServerEvent({
      category: "content",
      event: "story_created",
      actorId: user.id,
      props: {
        story_id: storyId,
        visibility,
        date_precision: datePrecision,
        photo_count: (photos as unknown[]).length,
        rider_count: (rider_ids as unknown[]).length,
        board_count: (board_ids as unknown[]).length,
        has_youtube: !!youtube_url,
        has_link: !!(linked_place_id || linked_event_id || linked_org_id),
        story_ordinal: storyCount ?? null,
        is_first: storyCount === 1,
      },
    })

    // Activation check (story arm). Never throws, never changes the response;
    // the story write is already committed by this point.
    await maybeMarkActivated(supabase, user.id, "story")

    return NextResponse.json({ id: storyId, tokens_awarded: tokensAwarded }, { status: 201 })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : (err as { message?: string })?.message ?? String(err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

// ── PATCH /api/stories ───────────────────────────────────────────────────────
// Body: { id, title?, body, story_date, visibility?, linked_event_id?,
//         linked_place_id?, board_ids?, rider_ids?,
//         photo_credits? (absent = keep each tag's saved credit),
//         keep_photo_ids?, new_photos? }
export async function PATCH(req: NextRequest) {
  const { user, response: authResponse } = await requireAuth()
  if (authResponse) return authResponse

  try {
    const supabase = getServiceClient()
    const body = await req.json()
    const {
      id,
      title, body: storyBody, story_date, visibility,
      on_timeline,
      linked_event_id, linked_place_id, linked_org_id,
      board_ids = [], rider_ids = [],
      photo_credits,
      board_picks,   // optional; absent means "keep each surviving board's saved pick"
      keep_photo_ids = [],
      new_photos = [],
      youtube_url,
      url,
    } = body

    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 })

    const datePrecision = normalizePrecision(body.date_precision)
    const storyAnchor   = story_date ? normalizeStoryAnchor(story_date, datePrecision) : story_date

    // Verify ownership (also read on_timeline so an old client payload that
    // omits it falls back to the stored value instead of forcing true).
    const { data: existing } = await supabase
      .from("stories")
      .select("author_id, on_timeline")
      .eq("id", id)
      .single()

    if (!existing) return NextResponse.json({ error: "Story not found" }, { status: 404 })

    // ── Editor Fix date branch ─────────────────────────────────────────────
    // A non-author who is an editor (is_editor, NOT founding tier — mirrors the
    // DELETE moderator boundary) may repair ONLY the date. This MUST short-
    // circuit before the photo/board/rider junction logic below: that logic
    // defaults board_ids and rider_ids to [] when absent, so letting a date-
    // only moderator payload fall through would wipe every board link and flip
    // every rider tag_event to 'disabled'. Early return, no exceptions.
    if (existing.author_id !== user.id) {
      const { data: me } = await supabase
        .from("profiles")
        .select("is_editor")
        .eq("id", user.id)
        .single()
      if (!me?.is_editor) {
        return NextResponse.json({ error: "Not authorized to edit this story" }, { status: 403 })
      }
      if (!story_date) {
        return NextResponse.json({ error: "story_date is required" }, { status: 400 })
      }
      const { error: fixErr } = await supabase
        .from("stories")
        .update({
          story_date:     storyAnchor,
          date_precision: datePrecision,
          updated_at:     new Date().toISOString(),
        })
        .eq("id", id)
      if (fixErr) throw fixErr
      invalidateStoryGraph()

      await captureServerEvent({
        category: "content",
        event: "story_date_fixed",
        actorId: user.id,
        // moderated=true: an editor repaired someone else's story date; the
        // author_id is recorded so the fix is auditable at /admin/activity.
        props: { story_id: id, author_id: existing.author_id, moderated: true, date_precision: datePrecision },
      })

      return NextResponse.json({ ok: true, story_date: storyAnchor, date_precision: datePrecision })
    }

    // Update story row
    const { error: updateErr } = await supabase
      .from("stories")
      .update({
        title: title || null,
        body: storyBody ?? "",
        story_date: storyAnchor,
        date_precision: datePrecision,
        visibility,
        on_timeline: on_timeline ?? existing.on_timeline ?? true,
        linked_event_id: linked_event_id || null,
        linked_place_id: linked_place_id || null,
        linked_org_id: linked_org_id || null,
        youtube_url: youtube_url ?? null,
        url: url ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)

    if (updateErr) throw updateErr

    // Here, not at the end: a story just set to "Only Me" must leave the
    // Collective even when a link write below fails.
    invalidateStoryGraph()

    // Delete photos not in keep list
    if (keep_photo_ids.length === 0) {
      await supabase.from("story_photos").delete().eq("story_id", id)
    } else {
      await supabase
        .from("story_photos")
        .delete()
        .eq("story_id", id)
        .not("id", "in", `(${keep_photo_ids.join(",")})`)
    }

    // Append new photos after existing ones
    if (new_photos.length > 0) {
      const { data: existingPhotos } = await supabase
        .from("story_photos")
        .select("sort_order")
        .eq("story_id", id)
        .order("sort_order", { ascending: false })
        .limit(1)
      const maxOrder = (existingPhotos?.[0]?.sort_order ?? -1) as number
      await supabase.from("story_photos").insert(
        (new_photos as { url: string; caption?: string }[]).map((p, i) => ({
          story_id: id, url: p.url, caption: p.caption ?? null,
          sort_order: maxOrder + 1 + i,
        }))
      )
    }

    // Boards junction: boards don't tag persons, so wipe-and-rebuild is fine.
    // Read the saved Send It DB picks first so the rebuild can carry them
    // across when this body has no board_picks (Story Guide, older clients).
    const { data: priorBoards } = await supabase
      .from("story_boards")
      .select("board_id, senditdb_id, senditdb_variant_key")
      .eq("story_id", id)
    const carry = new Map(
      ((priorBoards ?? []) as { board_id: string; senditdb_id: number | null; senditdb_variant_key: string | null }[])
        .map((r) => [r.board_id, { senditdb_id: r.senditdb_id, senditdb_variant_key: r.senditdb_variant_key }]),
    )
    await supabase.from("story_boards").delete().eq("story_id", id)
    if (board_ids.length > 0) {
      const { error } = await supabase.from("story_boards").insert(
        await storyBoardRows(supabase, id, board_ids as string[], board_picks, carry)
      )
      if (error) throw new Error(`story_boards insert failed: ${error.message}`)
    }

    // PB-009 follow-up: diff rider sets instead of wipe-and-rebuild. Survivors
    // keep their existing tag_event so an approved rider stays approved after
    // an unrelated title edit (the prior Phase 1 wipe was acceptable only
    // because every fresh tag was 'approved' anyway; once the Phase 2 flip
    // landed, wipe-and-rebuild silently re-pendinged every approved rider on
    // every story edit). Removed riders flip their tag_event to 'disabled'
    // so the tagged rider sees the unattributed moment in /me/tags Disabled.
    // Added riders get fresh tag_events at the source-default status.
    const uniqueRiderIds: string[] = Array.from(new Set(rider_ids as string[]))
    const { data: oldRows } = await supabase
      .from("story_riders")
      .select("rider_id, tag_event_id, credit")
      .eq("story_id", id)
    const oldByRider = new Map<string, string | null>(
      ((oldRows ?? []) as { rider_id: string; tag_event_id: string | null }[])
        .map((r) => [r.rider_id, r.tag_event_id])
    )
    // Survivors whose credit changed. A body without photo_credits (Story Guide,
    // older clients) changes none.
    const recredited = photo_credits === undefined
      ? []
      : ((oldRows ?? []) as { rider_id: string; credit: string }[])
          .filter((r) => uniqueRiderIds.includes(r.rider_id) && creditFromBody(photo_credits, r.rider_id) !== r.credit)
          .map((r) => r.rider_id)
    const newRiderSet = new Set(uniqueRiderIds)
    let removedRiderIds = [...oldByRider.keys()].filter((rid) => !newRiderSet.has(rid))
    const addedRiderIds   = uniqueRiderIds.filter((rid) => !oldByRider.has(rid))

    // An edit may only remove tags the author could see. The edit modal is
    // filled from story_riders_public, but this diff reads the underlying
    // table, so a hidden tag (awaiting approval behind require_tag_approval,
    // declined, or disabled) is missing from the body without anyone having
    // removed it. Dropping it would lose the approval request, or wipe a
    // decline and let the person be tagged again.
    //
    // Pending tags someone else added are kept even when visible: they may
    // have arrived after the author's page loaded. The chip's x (DELETE
    // /connections) removes those. See Operations/story-connections-brief.md §6.3.
    if (removedRiderIds.length > 0) {
      const { data: visibleRows, error: visibleErr } = await supabase
        .from("story_riders_public")
        .select("rider_id")
        .eq("story_id", id)
        .in("rider_id", removedRiderIds)
      // Unknown visibility must not turn into a deletion.
      if (visibleErr) throw new Error(`story_riders_public read failed: ${visibleErr.message}`)
      const visible = new Set(((visibleRows ?? []) as { rider_id: string }[]).map((r) => r.rider_id))
      removedRiderIds = removedRiderIds.filter((rid) => visible.has(rid))

      const candidateTagIds = removedRiderIds
        .map((rid) => oldByRider.get(rid) ?? null)
        .filter((tid): tid is string => !!tid)
      if (candidateTagIds.length > 0) {
        const { data: candidateEvents, error: eventsErr } = await supabase
          .from("tag_events")
          .select("id, status, asserter_id")
          .in("id", candidateTagIds)
        if (eventsErr) throw new Error(`tag_events read failed: ${eventsErr.message}`)
        const protectedTagIds = new Set(
          ((candidateEvents ?? []) as { id: string; status: string; asserter_id: string | null }[])
            .filter((e) => e.status === "pending" && e.asserter_id !== user.id)
            .map((e) => e.id),
        )
        removedRiderIds = removedRiderIds.filter((rid) => {
          const tid = oldByRider.get(rid)
          return !(tid && protectedTagIds.has(tid))
        })
      }
    }

    if (removedRiderIds.length > 0) {
      const tagIdsToDisable = removedRiderIds
        .map((rid) => oldByRider.get(rid) ?? null)
        .filter((tid): tid is string => !!tid)
      if (tagIdsToDisable.length > 0) {
        await supabase
          .from("tag_events")
          .update({ status: "disabled", decision_at: new Date().toISOString() })
          .in("id", tagIdsToDisable)
      }
      await supabase
        .from("story_riders")
        .delete()
        .eq("story_id", id)
        .in("rider_id", removedRiderIds)
    }

    if (addedRiderIds.length > 0 || recredited.length > 0) {
      // PB-009 Phase 3: refuse adding or re-crediting riders if the author is
      // globally restricted. Survivor + removed paths still run because they don't
      // create new tags; this only gates new additions.
      if (await isAsserterGloballyBlocked(supabase, user.id)) {
        return NextResponse.json(
          { ok: false, reason: "globally_blocked", error: "You don't have permission to create tags right now." },
          { status: 403 },
        )
      }
    }

    for (const riderId of recredited) {
      await setStoryRiderCredit(supabase, {
        storyId: id, riderId, credit: creditFromBody(photo_credits, riderId), changedBy: user.id,
      })
    }

    if (addedRiderIds.length > 0) {
      const { error } = await supabase.from("story_riders").insert(
        addedRiderIds.map((rid) => ({ story_id: id, rider_id: rid, credit: creditFromBody(photo_credits, rid) }))
      )
      if (error) throw new Error(`story_riders insert failed: ${error.message}`)

      const { paired, failed } = await pairStoryRiderTagEvents(supabase, {
        storyId: id, riderIds: addedRiderIds, authorId: user.id,
        creditFor: (rid) => creditFromBody(photo_credits, rid),
      })
      if (failed > 0) {
        console.error(`[stories PATCH] tag_event pairing: ${paired} ok, ${failed} failed`)
      }
    }

    // Fan-out invite-notification side-effects only for newly added riders;
    // survivors already got their notification on the prior write.
    if (addedRiderIds.length > 0) {
      fireTagEvents(addedRiderIds, user.id).catch((e) => {
        console.error("[stories PATCH] tag-event background fan-out failed:", e)
      })
    }

    // Return updated photos list
    const { data: photos } = await supabase
      .from("story_photos")
      .select("id, url, caption, sort_order")
      .eq("story_id", id)
      .order("sort_order")

    await captureServerEvent({
      category: "content",
      event: "story_edited",
      actorId: user.id,
      props: {
        story_id: id,
        visibility,
        rider_count: uniqueRiderIds.length,
        board_count: (board_ids as unknown[]).length,
      },
    })

    return NextResponse.json({ ok: true, photos: photos ?? [] })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : (err as { message?: string })?.message ?? String(err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

// ── DELETE /api/stories?id=xxx ───────────────────────────────────────────────
export async function DELETE(req: NextRequest) {
  const { user, response: authResponse } = await requireAuth()
  if (authResponse) return authResponse

  const supabase = getServiceClient()
  const id = new URL(req.url).searchParams.get("id")
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 })

  // Authorize: a story's author can always delete it. An editor (is_editor) can
  // delete ANY story as a moderation takedown. This mirrors the
  // requireModerator() boundary (is_editor=true, NOT founding tier) used by the
  // other moderation surfaces (tag-queue, asserters); founding membership alone
  // does not grant takedown power.
  const { data: existing } = await supabase
    .from("stories")
    .select("author_id")
    .eq("id", id)
    .single()

  if (!existing) return NextResponse.json({ error: "Story not found" }, { status: 404 })

  const isOwner = existing.author_id === user.id
  let isModerator = false
  if (!isOwner) {
    const { data: me } = await supabase
      .from("profiles")
      .select("is_editor")
      .eq("id", user.id)
      .single()
    isModerator = !!me?.is_editor
  }
  if (!isOwner && !isModerator) {
    return NextResponse.json({ error: "Not authorized to delete this story" }, { status: 403 })
  }

  // PB-009 follow-up: disable any tag_events paired with this story BEFORE
  // deleting. tag_events has no FK from stories — without this step the rows
  // would be orphaned at their last status (typically 'approved') and would
  // keep showing in the tagged rider's /me/tags Approved filter despite the
  // moment no longer existing.
  const { data: srRows } = await supabase
    .from("story_riders")
    .select("tag_event_id")
    .eq("story_id", id)
    .not("tag_event_id", "is", null)
  const tagIdsToDisable = ((srRows ?? []) as { tag_event_id: string | null }[])
    .map((r) => r.tag_event_id)
    .filter((tid): tid is string => !!tid)
  if (tagIdsToDisable.length > 0) {
    // Fetch asserter + prior status for action log denormalisation
    const { data: priorEvs } = await supabase
      .from("tag_events")
      .select("id, asserter_id, status")
      .in("id", tagIdsToDisable)
    const priorById = new Map(
      ((priorEvs ?? []) as { id: string; asserter_id: string | null; status: string }[])
        .map((e) => [e.id, e]),
    )

    await supabase
      .from("tag_events")
      .update({
        status:                   "disabled",
        decision_at:              new Date().toISOString(),
        decision_reason_category: "lifecycle_destroyed",
      })
      .in("id", tagIdsToDisable)

    // PB-009 Phase 3: auto-close any open tag_reports against these tag_events
    // as resolved_moment_destroyed. The report has no actionable target once
    // the underlying story is gone.
    await supabase
      .from("tag_reports")
      .update({
        status:      "resolved_moment_destroyed",
        reviewed_at: new Date().toISOString(),
      })
      .in("tag_event_id", tagIdsToDisable)
      .eq("status", "open")

    // Log the lifecycle_disable for each affected tag_event
    await logTagActions(supabase, tagIdsToDisable.map((tid) => {
      const prior = priorById.get(tid)
      return {
        tagEventId:     tid,
        asserterId:     prior?.asserter_id ?? null,
        actorId:        null,
        actorRole:      "system" as const,
        action:         "lifecycle_disable" as const,
        priorStatus:    (prior?.status ?? null) as null | "pending" | "approved" | "declined" | "disabled",
        newStatus:      "disabled" as const,
        reasonCategory: "lifecycle_destroyed" as const,
      }
    }))
  }

  const { error } = await supabase.from("stories").delete().eq("id", id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  invalidateStoryGraph()

  // BUG-103: claw back the contribution tokens this story earned (entry, media,
  // source) so add / delete / re-add nets to zero. The tokens were awarded to
  // the story's AUTHOR, so always reverse from existing.author_id — not user.id,
  // which on a moderator takedown is a different person who earned nothing here.
  // Best-effort.
  await reverseContributionTokens(supabase, existing.author_id, `story:${id}`)

  await captureServerEvent({
    category: "content",
    event: "story_deleted",
    actorId: user.id,
    // moderated=true means an editor removed someone else's story; author_id is
    // recorded so the takedown is auditable at /admin/activity.
    props: { story_id: id, moderated: !isOwner, author_id: existing.author_id },
  })

  return NextResponse.json({ ok: true })
}
