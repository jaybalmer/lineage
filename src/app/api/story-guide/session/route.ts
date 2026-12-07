import { NextRequest, NextResponse } from "next/server"
import { getServiceClient } from "@/lib/auth"
import { requireStoryGuide } from "@/lib/story-guide-access"
import { buildInstructions, buildOpenInstructions, cleanSubject, gapsForInstructions, mentionsForInstructions, summariseDraft } from "@/lib/story-guide/prompt"
import { GUIDE_TOOLS, OPEN_TOOLS } from "@/lib/story-guide/tools"
import { countMentions, countedSeconds, loadDraft, loadHistory, loadMentions, remainingToday } from "@/lib/story-guide/server"
import { liveNote, mergeHistory } from "@/lib/story-guide/history"
import { GUIDE_MODEL, GUIDE_VOICE, SESSION_CAP_SECONDS, TRANSCRIBE_MODEL, TURN_EAGERNESS } from "@/lib/story-guide/types"

// Story Guide session routes (brief T3). The OpenAI key stays on the server:
// the browser only ever receives the short-lived client secret.

// GET /api/story-guide/session: the caller's existing draft, their live
// history (Part B: claims, stories and mentions as read-only "live" items, in
// the order the guide's handles follow) and time left today.
export async function GET() {
  const { user, response } = await requireStoryGuide()
  if (response) return response
  const db = getServiceClient()
  const [items, remaining, existing, mentions, archiveTotal] = await Promise.all([
    loadDraft(db, user.id),
    remainingToday(db, user.id),
    // The owner's own claims, so review can flag what is already on their timeline.
    db.from("claims").select("object_id, predicate").eq("subject_id", user.id).limit(2000),
    loadMentions(db, user.id),
    countMentions(db, user.id),
  ])
  const history = await loadHistory(db, user.id, mentions)
  return NextResponse.json({
    items,
    history,
    remaining_seconds: remaining,
    session_cap_seconds: SESSION_CAP_SECONDS,
    existing: existing.data ?? [],
    mentions,
    archive_total: archiveTotal,
  })
}

// POST /api/story-guide/session { resume?: boolean, subject?: string }: enforce
// the caps, create the session row, mint the client secret with the prompt and
// tools attached. A subject (editors only) starts a test-mode episode about
// anything: no history, no catalog tools, and its items never reach review.
export async function POST(req: NextRequest) {
  const { user, response } = await requireStoryGuide()
  if (response) return response

  const key = process.env.OPENAI_API_KEY
  if (!key) return NextResponse.json({ error: "The voice service is not configured" }, { status: 503 })

  const body = (await req.json().catch(() => ({}))) as { resume?: unknown; subject?: unknown }
  const subject = cleanSubject(body.subject)
  const db = getServiceClient()

  // Close any session left open (a closed tab), counting its wall-clock time,
  // so one person never holds two live sessions and the daily cap holds.
  const { data: open } = await db.from("story_guide_sessions").select("id, status, seconds, started_at").eq("user_id", user.id).eq("status", "active")
  for (const row of open ?? []) {
    await db
      .from("story_guide_sessions")
      .update({ status: "abandoned", ended_at: new Date().toISOString(), seconds: countedSeconds(row as { status: string; seconds: number; started_at: string }) })
      .eq("id", row.id)
  }

  const remaining = await remainingToday(db, user.id)
  if (remaining < 60) {
    return NextResponse.json({ error: "You have used today's hour with the Story Guide. Come back tomorrow." }, { status: 429 })
  }
  const capSeconds = Math.min(SESSION_CAP_SECONDS, remaining)

  const { data: profile } = await db.from("profiles").select("display_name, is_editor").eq("id", user.id).maybeSingle()
  const firstName = typeof profile?.display_name === "string" ? profile.display_name.trim().split(/\s+/)[0] || null : null
  if (subject && profile?.is_editor !== true) {
    return NextResponse.json({ error: "Test mode is for editors only" }, { status: 403 })
  }
  const today = new Date().toISOString().slice(0, 10)

  // Part B: every session starts from the person's live history plus their
  // draft, merged exactly as the browser merges them so handles line up.
  const [draftRows, mentions] = subject ? [[], []] : await Promise.all([loadDraft(db, user.id), loadMentions(db, user.id)])
  const history = subject ? [] : await loadHistory(db, user.id, mentions)
  const draft = mergeHistory(history, body.resume === true ? draftRows : []).filter((i) => i.status !== "removed")
  const talkedBefore = draft.some((i) => i.status !== "live")
  const resumeSummary = draft.length
    ? summariseDraft(draft.map((i, k) => ({ handle: `i${k + 1}`, kind: i.kind, name: i.name, start_year: i.start_year, end_year: i.end_year, predicate: i.predicate, matched: Boolean(i.matched_id), saved: i.status === "saved", note: liveNote(i) })))
    : null

  const mint = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      expires_after: { anchor: "created_at", seconds: 120 },
      session: {
        type: "realtime",
        model: GUIDE_MODEL,
        instructions: subject ? buildOpenInstructions({ firstName, subject, today }) : buildInstructions({ firstName, resumeSummary, talkedBefore, hasTimeline: history.length > 0, mentions: mentionsForInstructions(mentions), gaps: draft.length ? gapsForInstructions(draft, new Date().getFullYear()) : null, today }),
        audio: {
          output: { voice: GUIDE_VOICE },
          input: {
            transcription: { model: TRANSCRIBE_MODEL, language: "en" },
            turn_detection: { type: "semantic_vad", eagerness: TURN_EAGERNESS, create_response: true, interrupt_response: true },
          },
        },
        tools: subject ? OPEN_TOOLS : GUIDE_TOOLS,
        tool_choice: "auto",
        max_output_tokens: 1024,
      },
    }),
  })
  const minted = (await mint.json().catch(() => null)) as { value?: string; expires_at?: number; error?: { message?: string } } | null
  if (!mint.ok || !minted?.value) {
    console.error("[story-guide] client secret mint failed:", mint.status, minted?.error?.message)
    return NextResponse.json({ error: "Could not start the voice session" }, { status: 502 })
  }

  const { data: row, error } = await db.from("story_guide_sessions").insert({ user_id: user.id, model: GUIDE_MODEL, subject }).select("id").single()
  if (error || !row) return NextResponse.json({ error: error?.message ?? "Could not create the session" }, { status: 500 })

  return NextResponse.json({
    session_id: row.id,
    client_secret: minted.value,
    first_name: firstName,
    subject,
    expires_at: minted.expires_at ?? null,
    cap_seconds: capSeconds,
    model: GUIDE_MODEL,
  })
}
