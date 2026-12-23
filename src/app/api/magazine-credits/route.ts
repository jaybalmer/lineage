import { NextRequest, NextResponse } from "next/server"
import { getServiceClient } from "@/lib/auth"
import { readMagazineCredits } from "@/lib/magazine-credits-server"

// GET /api/magazine-credits?person_id=X
// One entry per magazine issue the person is in, newest first.
export async function GET(req: NextRequest) {
  const personId = req.nextUrl.searchParams.get("person_id")?.trim()
  if (!personId) return NextResponse.json({ error: "person_id is required" }, { status: 400 })
  try {
    return NextResponse.json(await readMagazineCredits(getServiceClient(), personId), {
      headers: { "Cache-Control": "no-store, max-age=0" },
    })
  } catch (e) {
    console.error("[magazine-credits] read failed", e)
    return NextResponse.json({ error: "Could not load magazine mentions" }, { status: 500 })
  }
}
