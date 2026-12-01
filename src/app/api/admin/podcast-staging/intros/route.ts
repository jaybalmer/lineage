import { NextRequest, NextResponse } from "next/server"
import { requireModerator, getServiceClient } from "@/lib/auth"
import { listIntros, parseIntroFilters } from "@/lib/podcast-staging-intros"

// FNRad guest introductions (staging review). Strict gate: requireModerator
// (is_editor = true only; founding members get 403, brief D5). Same query
// module as the /admin/podcast/staging pages, so page and API cannot drift.
//
// GET /api/admin/podcast-staging/intros?filter=&q=&sort=&dir=&page=

export async function GET(req: NextRequest) {
  const { response } = await requireModerator()
  if (response) return response
  const filters = parseIntroFilters(Object.fromEntries(req.nextUrl.searchParams))
  try {
    return NextResponse.json(await listIntros(getServiceClient(), filters))
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
