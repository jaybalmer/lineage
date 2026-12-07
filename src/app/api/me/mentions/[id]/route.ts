import { NextRequest, NextResponse } from "next/server"
import { revalidateTag } from "next/cache"
import { getServiceClient, requireAuth } from "@/lib/auth"
import { FNRAD_ARCHIVE_TAG } from "@/lib/fnrad-archive-shared"
import { invalidateStoryGraph } from "@/lib/story-graph-invalidate"

// POST /api/me/mentions/[id] { action: "confirm" | "refute" | "undo", person_id? }
// (Story Guide episode page brief, Part B). Owner actions on an archive
// mention of yourself:
//   confirm  "That's me": records who and when. Nothing public changes.
//   refute   "Not me": the row goes to draft (every public read filters
//            published) and is kept, so a re-import does not bring it back.
//            With person_id, a published copy goes to that person instead
//            (an existing rider, never yourself, never a new person).
//   undo     reverses the last confirm or refute; an undone refute also
//            removes the handed-on copy unless its new subject confirmed it.
// The /me/* proxy rule covers pages only: the checks below are the gate.

type Row = {
  id: string
  episode_event_id: string
  subject_type: string
  subject_id: string
  timestamp_seconds: number | null
  excerpt: string | null
  story_title: string | null
  story_start_year: number | null
  story_end_year: number | null
  status: string
  confirmed_at: string | null
  refuted_at: string | null
}

const COLS = "id, episode_event_id, subject_type, subject_id, timestamp_seconds, excerpt, story_title, story_start_year, story_end_year, status, confirmed_at, refuted_at"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Drop the caches that hold published mentions. Never fails the request. */
function dropCaches() {
  try {
    revalidateTag(FNRAD_ARCHIVE_TAG, { expire: 0 })
  } catch (e) {
    console.error("[mentions] archive invalidation failed", e)
  }
  invalidateStoryGraph()
}

const out = (row: Row, extra: Record<string, unknown> = {}) =>
  NextResponse.json({
    mention: { id: row.id, status: row.status, confirmed: Boolean(row.confirmed_at), refuted: Boolean(row.refuted_at) },
    ...extra,
  })

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { user, response } = await requireAuth()
  if (response) return response
  const { id } = await params
  if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const body = (await req.json().catch(() => null)) as { action?: unknown; person_id?: unknown } | null
  const action = body?.action
  if (action !== "confirm" && action !== "refute" && action !== "undo") {
    return NextResponse.json({ error: "action must be confirm, refute or undo" }, { status: 400 })
  }
  const personId = typeof body?.person_id === "string" && body.person_id.trim() ? body.person_id.trim() : null

  const db = getServiceClient()
  const { data: found } = await db.from("mentions").select(COLS).eq("id", id).maybeSingle()
  const row = found as Row | null
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (row.subject_type !== "person" || row.subject_id !== user.id) {
    return NextResponse.json({ error: "Only the person mentioned can change this." }, { status: 403 })
  }
  const now = new Date().toISOString()

  const update = async (patch: Record<string, unknown>) => {
    const { data, error } = await db.from("mentions").update({ ...patch, updated_at: now }).eq("id", id).select(COLS).single()
    if (error) {
      // 23503: no profiles row for this account, so the who-did-it FK fails.
      const msg = error.code === "23503" ? "Your account is not set up for this yet. Ask us to fix it." : error.message
      return { row: null, res: NextResponse.json({ error: msg }, { status: error.code === "23503" ? 409 : 500 }) }
    }
    return { row: data as Row, res: null }
  }

  if (action === "confirm") {
    if (row.status !== "published" || row.refuted_at) return NextResponse.json({ error: "This mention is not open to confirm." }, { status: 409 })
    const r = await update({ confirmed_by: user.id, confirmed_at: now })
    return r.res ?? out(r.row!)
  }

  if (action === "undo") {
    if (row.refuted_at) {
      const r = await update({ status: "published", refuted_by: null, refuted_at: null })
      if (r.res) return r.res
      // The handed-on copy goes too, unless its new subject has confirmed it.
      await db.from("mentions").delete().eq("reassigned_from", id).is("confirmed_at", null)
      dropCaches()
      return out(r.row!)
    }
    if (row.confirmed_at) {
      const r = await update({ confirmed_by: null, confirmed_at: null })
      return r.res ?? out(r.row!)
    }
    return out(row)
  }

  // refute
  let current = row
  if (!row.refuted_at) {
    if (row.status !== "published") return NextResponse.json({ error: "This mention is not published." }, { status: 409 })
    const r = await update({ status: "draft", refuted_by: user.id, refuted_at: now, confirmed_by: null, confirmed_at: null })
    if (r.res) return r.res
    current = r.row!
    dropCaches()
  } else if (!personId) {
    return out(row)
  }
  if (!personId) return out(current, { handed_on: null })

  // Name who it is: an existing rider, never yourself, never a new person.
  if (personId === user.id) return NextResponse.json({ error: "Pick someone other than yourself." }, { status: 400 })
  const { count: already } = await db.from("mentions").select("id", { count: "exact", head: true }).eq("reassigned_from", id)
  if (already) return NextResponse.json({ error: "This one has already been sent on." }, { status: 409 })
  // Ids are text and mixed-shape: look up each table without casting.
  const { data: person } = await db.from("people").select("id, display_name").eq("id", personId).maybeSingle()
  const { data: profile } = !person && UUID.test(personId)
    ? await db.from("profiles").select("id, display_name").eq("id", personId).maybeSingle()
    : { data: null }
  const named = (person ?? profile) as { id: string; display_name: string | null } | null
  if (!named) return NextResponse.json({ error: "That rider is not in Linestry." }, { status: 400 })

  const { error: insertError } = await db.from("mentions").insert({
    episode_event_id: row.episode_event_id,
    subject_type: "person",
    subject_id: personId,
    timestamp_seconds: row.timestamp_seconds,
    excerpt: row.excerpt,
    story_title: row.story_title,
    story_start_year: row.story_start_year,
    story_end_year: row.story_end_year,
    status: "published",
    created_by: user.id,
    reassigned_from: id,
  })
  const name = named.display_name ?? "them"
  if (insertError) {
    if (insertError.code === "23505") return out(current, { handed_on: "already_there", handed_to: name })
    return NextResponse.json({ error: insertError.message }, { status: 500 })
  }
  dropCaches()
  return out(current, { handed_on: "sent", handed_to: name })
}
