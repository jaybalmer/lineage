import { NextRequest, NextResponse } from "next/server"
import { requireModerator, getServiceClient } from "@/lib/auth"
import { isUuid } from "@/lib/podcast-staging-actions"
import { publishIntros } from "@/lib/podcast-staging-publish"

// Publish approved guest introductions (HUMAN-RUN). Strict gate: requireModerator.
//
// POST /api/admin/podcast-staging/intros/publish  { ids?: string[], dryRun?: boolean }
//
// dryRun defaults to TRUE; applying needs an explicit dryRun: false. Without
// ids, every approved introduction is considered.

export const maxDuration = 300

export async function POST(req: NextRequest) {
  const { user, response } = await requireModerator()
  if (response) return response
  const body = (await req.json().catch(() => null)) as { ids?: unknown; dryRun?: unknown } | null
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 })
  let ids: string[] | undefined
  if (body.ids !== undefined) {
    ids = Array.isArray(body.ids) ? body.ids.filter(isUuid) : []
    if (!ids.length || ids.length > 100) return NextResponse.json({ error: "ids must list 1 to 100 introductions" }, { status: 400 })
  }
  try {
    return NextResponse.json(await publishIntros(getServiceClient(), user.id, { apply: body.dryRun === false, ids }))
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
