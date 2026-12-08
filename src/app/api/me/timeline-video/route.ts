import { NextRequest, NextResponse } from "next/server"
import { requireAuth, getServiceClient } from "@/lib/auth"
import { isTimelineVideoTier } from "@/lib/timeline-video"

// GET   /api/me/timeline-video  { enabled: boolean, eligible: boolean }
// PATCH /api/me/timeline-video  body: { enabled: boolean }
//
// The member's show/hide switch for the automatic Timeline video button on their
// rider card (profiles.timeline_video_enabled, default true). Only members get
// the button at all, so the write is rejected for free-tier callers: the gate
// reads the caller's live membership_tier server-side, matching
// /api/me/profile-curation.

export async function GET() {
  const { user, response } = await requireAuth()
  if (response) return response

  const db = getServiceClient()
  const { data, error } = await db
    .from("profiles")
    .select("membership_tier, timeline_video_enabled")
    .eq("id", user.id)
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({
    enabled: data?.timeline_video_enabled !== false,
    eligible: isTimelineVideoTier(data?.membership_tier as string | null),
  })
}

export async function PATCH(req: NextRequest) {
  const { user, response } = await requireAuth()
  if (response) return response

  const body = await req.json().catch(() => null)
  const enabled: unknown = body?.enabled
  if (typeof enabled !== "boolean") {
    return NextResponse.json({ error: "enabled must be a boolean" }, { status: 400 })
  }

  const db = getServiceClient()
  const { data: profile, error: readErr } = await db
    .from("profiles")
    .select("membership_tier")
    .eq("id", user.id)
    .single()
  if (readErr) return NextResponse.json({ error: readErr.message }, { status: 500 })

  if (!isTimelineVideoTier(profile?.membership_tier as string | null)) {
    return NextResponse.json(
      { error: "The Timeline video is a membership benefit." },
      { status: 403 },
    )
  }

  const { error } = await db
    .from("profiles")
    .update({ timeline_video_enabled: enabled })
    .eq("id", user.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ ok: true, enabled })
}
