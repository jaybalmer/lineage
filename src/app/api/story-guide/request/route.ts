import { NextRequest, NextResponse } from "next/server"
import { getServiceClient, requireAuth } from "@/lib/auth"
import { hasStoryGuideAccess } from "@/lib/story-guide-access"
import { sendStoryGuideRequestAdminAlert } from "@/lib/emails/story-guide-emails"

// POST /api/story-guide/request: a signed-in member without access asks for the
// Story Guide (first testers brief, Piece B). Idempotent: the admin is emailed
// only the first time a request row is written.
export async function POST(req: NextRequest) {
  const { user, response } = await requireAuth()
  if (response) return response

  if (await hasStoryGuideAccess(user.id)) return NextResponse.json({ ok: true, already: "access" })

  const db = getServiceClient()
  const { data: inserted, error } = await db
    .from("story_guide_requests")
    .upsert({ user_id: user.id }, { onConflict: "user_id", ignoreDuplicates: true })
    .select("user_id")
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!inserted || inserted.length === 0) return NextResponse.json({ ok: true, already: "requested" })

  const { data: profile } = await db.from("profiles").select("display_name").eq("id", user.id).maybeSingle()
  const origin = req.headers.get("origin") ?? req.nextUrl.origin
  await sendStoryGuideRequestAdminAlert({
    name: (profile?.display_name as string | undefined)?.trim() || user.email || "A member",
    email: user.email ?? "unknown",
    origin,
  })
  return NextResponse.json({ ok: true })
}
