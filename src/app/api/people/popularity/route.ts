import { NextResponse } from "next/server"
import { getRiderPopularity } from "@/lib/rider-popularity"

// GET /api/people/popularity
// { riders: { [personId]: { score, episodes?, magazines? } } }, for the /people
// directory's Popular sort. Public counts only.
export async function GET() {
  try {
    return NextResponse.json({ riders: await getRiderPopularity() }, {
      headers: { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=3600" },
    })
  } catch (e) {
    console.error("[rider-popularity] build failed", e)
    return NextResponse.json({ error: "Could not load rider popularity" }, { status: 500 })
  }
}
