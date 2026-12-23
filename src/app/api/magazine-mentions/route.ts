import { NextRequest, NextResponse } from "next/server"
import { readEntityIssues } from "@/lib/magazine-archive-server"

// GET /api/magazine-mentions?type=org|place&id=X
// The magazine issues a brand or place appears in. Public facts only.
export async function GET(req: NextRequest) {
  const type = req.nextUrl.searchParams.get("type")
  const id = req.nextUrl.searchParams.get("id")?.trim() ?? ""
  if ((type !== "org" && type !== "place") || !id) {
    return NextResponse.json({ error: "type and id are required" }, { status: 400 })
  }
  try {
    return NextResponse.json({ issues: await readEntityIssues(type, id) }, {
      headers: { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=600" },
    })
  } catch (e) {
    console.error("[magazine-mentions] read failed", e)
    return NextResponse.json({ error: "Could not load the magazines" }, { status: 500 })
  }
}
