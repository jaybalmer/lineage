import { NextRequest, NextResponse } from "next/server"
import { getServiceClient } from "@/lib/auth"
import { requireStoryGuide } from "@/lib/story-guide-access"
import { cleanTranscript, cleanUsage, isUuid } from "@/lib/story-guide/server"
import { SESSION_CAP_SECONDS } from "@/lib/story-guide/types"

// POST /api/story-guide/session/[id]/end { usage, transcript }:
// close one of the caller's sessions. Text transcript only; audio is never sent
// here or stored anywhere (D6).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { user, response } = await requireStoryGuide()
  if (response) return response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: "Bad session id" }, { status: 400 })

  const db = getServiceClient()
  const { data: session } = await db.from("story_guide_sessions").select("user_id, started_at, status").eq("id", id).maybeSingle()
  if (!session || session.user_id !== user.id) return NextResponse.json({ error: "Session not found" }, { status: 404 })

  const body = (await req.json().catch(() => ({}))) as { usage?: unknown; transcript?: unknown }
  // Wall-clock time since start (paused time included), capped at the session
  // cap. Measured here, not reported by the browser, so the daily cap holds.
  if (session.status !== "active") return NextResponse.json({ error: "Session already closed" }, { status: 409 })
  const wall = Math.round((Date.now() - Date.parse(session.started_at)) / 1000)
  const seconds = Math.max(0, Math.min(wall, SESSION_CAP_SECONDS))

  const { error } = await db
    .from("story_guide_sessions")
    .update({ status: "ended", ended_at: new Date().toISOString(), seconds, usage: cleanUsage(body.usage), transcript: cleanTranscript(body.transcript) })
    .eq("id", id)
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json({ ok: true, seconds })
}
