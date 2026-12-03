import { NextRequest, NextResponse } from "next/server"
import { requireEditor, getServiceClient } from "@/lib/auth"

// GET /api/admin/story-guide-access: user ids with the Story Guide switched on.
export async function GET() {
  const { response } = await requireEditor()
  if (response) return response
  const { data, error } = await getServiceClient().from("story_guide_access").select("user_id")
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ user_ids: (data ?? []).map((r) => r.user_id as string) })
}

// POST /api/admin/story-guide-access { user_id, enabled }: grant or revoke.
export async function POST(req: NextRequest) {
  const { user, response } = await requireEditor()
  if (response) return response
  const body = (await req.json().catch(() => ({}))) as { user_id?: unknown; enabled?: unknown }
  const userId = typeof body.user_id === "string" ? body.user_id : ""
  if (!/^[0-9a-f-]{36}$/i.test(userId) || typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "user_id (uuid) and enabled (boolean) required" }, { status: 400 })
  }
  const db = getServiceClient()
  const { error } = body.enabled
    ? await db.from("story_guide_access").upsert({ user_id: userId, granted_by: user.id }, { onConflict: "user_id", ignoreDuplicates: true })
    : await db.from("story_guide_access").delete().eq("user_id", userId)
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json({ ok: true })
}
