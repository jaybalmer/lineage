import { NextRequest, NextResponse } from "next/server"
import { getServiceClient, requireEditor } from "@/lib/auth"
import { HANDOFF_COLS, UUID_RE, dropMentionCaches, handOnMention, type HandOffSource } from "@/lib/mention-handoff"

// POST /api/admin/mentions/refuted { id, action: "reassign" | "republish", person_id? }
// The editor side of "Not me" (episode page brief, follow-up 2), used by
// /admin/mentions/refuted:
//   reassign   hand the refuted mention on to the rider it really is (the same
//              published copy a member makes with "Name who it is"). Never back
//              to the member who refuted it.
//   republish  the refute was a mistake: publish the row again and clear the
//              refute. A copy already handed on is left as it is.
export async function POST(req: NextRequest) {
  const { user, response } = await requireEditor()
  if (response) return response
  const body = (await req.json().catch(() => null)) as { id?: unknown; action?: unknown; person_id?: unknown } | null
  const id = typeof body?.id === "string" ? body.id : ""
  const action = body?.action
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "id is required" }, { status: 400 })
  if (action !== "reassign" && action !== "republish") {
    return NextResponse.json({ error: "action must be reassign or republish" }, { status: 400 })
  }

  const db = getServiceClient()
  const { data } = await db.from("mentions").select(`${HANDOFF_COLS}, subject_id, refuted_by, refuted_at`).eq("id", id).maybeSingle()
  const row = data as (HandOffSource & { subject_id: string; refuted_by: string | null; refuted_at: string | null }) | null
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (!row.refuted_at) return NextResponse.json({ error: "This mention is not refuted." }, { status: 409 })

  if (action === "republish") {
    const { error } = await db
      .from("mentions")
      .update({ status: "published", refuted_by: null, refuted_at: null, updated_at: new Date().toISOString() })
      .eq("id", id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    dropMentionCaches()
    return NextResponse.json({ ok: true, republished: true })
  }

  const personId = typeof body?.person_id === "string" ? body.person_id.trim() : ""
  if (!personId) return NextResponse.json({ error: "person_id is required" }, { status: 400 })
  if (personId === row.subject_id) return NextResponse.json({ error: "That is the person who said it was not them." }, { status: 400 })
  const r = await handOnMention(db, row, personId, user.id)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ ok: true, handed_on: r.handed_on, handed_to: r.handed_to })
}
