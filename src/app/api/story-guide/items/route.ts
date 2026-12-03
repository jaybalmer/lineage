import { NextRequest, NextResponse } from "next/server"
import { getServiceClient } from "@/lib/auth"
import { requireStoryGuide } from "@/lib/story-guide-access"
import { ITEM_COLUMNS, cleanPatch, isUuid } from "@/lib/story-guide/server"

// Draft item writes (brief T3). Only ever touches story_guide_items (D4).

// POST /api/story-guide/items { id, session_id, kind, name, ...fields }: upsert
// one draft item into one of the caller's own sessions. The id is minted in the
// browser so the screen and the guide can address the item before this lands.
export async function POST(req: NextRequest) {
  const { user, response } = await requireStoryGuide()
  if (response) return response
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  if (!isUuid(body.id) || !isUuid(body.session_id)) return NextResponse.json({ error: "id and session_id required" }, { status: 400 })

  const db = getServiceClient()
  const { data: session } = await db.from("story_guide_sessions").select("user_id").eq("id", body.session_id).maybeSingle()
  if (!session || session.user_id !== user.id) return NextResponse.json({ error: "Session not found" }, { status: 404 })
  const { data: existing } = await db.from("story_guide_items").select("user_id").eq("id", body.id).maybeSingle()
  if (existing && existing.user_id !== user.id) return NextResponse.json({ error: "Item not found" }, { status: 404 })

  const patch = cleanPatch(body)
  if (!existing && (!patch.kind || !patch.name)) return NextResponse.json({ error: "kind and name required" }, { status: 400 })

  const row = existing
    ? { ...patch, updated_at: new Date().toISOString() }
    : { ...patch, id: body.id, session_id: body.session_id, user_id: user.id }
  const q = existing
    ? db.from("story_guide_items").update(row).eq("id", body.id)
    : db.from("story_guide_items").insert(row)
  const { data, error } = await q.select(ITEM_COLUMNS).single()
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json({ item: data })
}

// PATCH /api/story-guide/items { id, ...fields }: update or remove (status
// "removed") one of the caller's own items.
export async function PATCH(req: NextRequest) {
  const { user, response } = await requireStoryGuide()
  if (response) return response
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  if (!isUuid(body.id)) return NextResponse.json({ error: "id required" }, { status: 400 })

  const db = getServiceClient()
  const patch = cleanPatch(body)
  if (!Object.keys(patch).length) return NextResponse.json({ error: "Nothing to change" }, { status: 400 })
  const { data, error } = await db
    .from("story_guide_items")
    .update({ ...patch, ...(patch.status === "saved" ? { saved_at: new Date().toISOString() } : {}), updated_at: new Date().toISOString() })
    .eq("id", body.id)
    .eq("user_id", user.id)
    .select(ITEM_COLUMNS)
    .maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  if (!data) return NextResponse.json({ error: "Item not found" }, { status: 404 })
  return NextResponse.json({ item: data })
}
