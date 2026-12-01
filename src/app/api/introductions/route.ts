import { NextRequest, NextResponse } from "next/server"
import { readPublishedIntroductions } from "@/lib/mentions-server"

// GET /api/introductions?subject_id=   a person's guest introductions, earliest
// first. Published rows on LIVE episodes only, for everyone including editors.

export async function GET(req: NextRequest) {
  const subjectId = req.nextUrl.searchParams.get("subject_id")?.trim() || null
  if (!subjectId) return NextResponse.json({ error: "subject_id is required" }, { status: 400 })
  try {
    return NextResponse.json(await readPublishedIntroductions(subjectId), { headers: { "Cache-Control": "no-store, max-age=0" } })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "read failed" }, { status: 500 })
  }
}
