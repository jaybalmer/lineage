import { NextRequest, NextResponse } from "next/server"
import { requireEditor, getServiceClient } from "@/lib/auth"
import { setStoryGuideGift } from "@/lib/story-guide-gifts"

// POST /api/admin/story-guide-gift { email, person_id?, enabled }
// First testers brief, Piece C. Gift (or take back) the Story Guide for an
// email. When an account already exists for that email the access row is
// written directly; otherwise an open gift waits for the first sign-in.
// Sends no email: the invite email (Invited tab) or Jay's own text does that.
export async function POST(req: NextRequest) {
  const { user, response } = await requireEditor()
  if (response) return response
  const body = (await req.json().catch(() => ({}))) as { email?: unknown; person_id?: unknown; enabled?: unknown }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : ""
  const personId = typeof body.person_id === "string" && body.person_id.trim() ? body.person_id.trim() : null
  if (!email.includes("@") || email.length < 3 || typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "email and enabled (boolean) required" }, { status: 400 })
  }
  const db = getServiceClient()
  const origin = req.headers.get("origin") ?? req.nextUrl.origin
  const result = await setStoryGuideGift(db, { email, personId, enabled: body.enabled, grantedBy: user.id, origin })
  if (result.error) return NextResponse.json({ error: result.error }, { status: 400 })
  return NextResponse.json({ ok: true, mode: result.mode })
}

