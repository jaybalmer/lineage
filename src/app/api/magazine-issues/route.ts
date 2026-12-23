import { NextRequest, NextResponse } from "next/server"
import { archiveForOrg } from "@/lib/magazine-archives"
import { readIssueList } from "@/lib/magazine-archive-server"

// GET /api/magazine-issues?org_id=X
// The issues of one magazine, newest first, with counts. Public facts only.
export async function GET(req: NextRequest) {
  const archive = archiveForOrg(req.nextUrl.searchParams.get("org_id")?.trim() ?? "")
  if (!archive) return NextResponse.json({ error: "Unknown magazine" }, { status: 404 })
  try {
    return NextResponse.json(await readIssueList(archive), {
      headers: { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=600" },
    })
  } catch (e) {
    console.error("[magazine-issues] read failed", e)
    return NextResponse.json({ error: "Could not load the issues" }, { status: 500 })
  }
}
