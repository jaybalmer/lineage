import { NextRequest, NextResponse } from "next/server"
import { requireEditor, getServiceClient } from "@/lib/auth"
import { sendStoryGuideReadyEmail } from "@/lib/emails/story-guide-emails"

// GET /api/admin/story-guide-access: user ids with the Story Guide switched on,
// plus the ids that asked for it and are still waiting (requested_ids).
export async function GET() {
  const { response } = await requireEditor()
  if (response) return response
  const db = getServiceClient()
  const [{ data, error }, { data: reqs }] = await Promise.all([
    db.from("story_guide_access").select("user_id"),
    db.from("story_guide_requests").select("user_id"),
  ])
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({
    user_ids: (data ?? []).map((r) => r.user_id as string),
    requested_ids: (reqs ?? []).map((r) => r.user_id as string),
  })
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

  // Switching it on fulfils any open request: clear the row and, when there was
  // one, send the "Your Story Guide is ready" email (decision D4).
  if (body.enabled) {
    const { data: cleared } = await db.from("story_guide_requests").delete().eq("user_id", userId).select("user_id")
    if (cleared && cleared.length > 0) {
      const { data: authUser } = await db.auth.admin.getUserById(userId)
      const to = authUser?.user?.email
      if (to) await sendStoryGuideReadyEmail({ to, origin: req.headers.get("origin") ?? req.nextUrl.origin })
    }
  }
  return NextResponse.json({ ok: true })
}
