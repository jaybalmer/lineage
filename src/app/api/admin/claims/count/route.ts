import { NextResponse } from "next/server"
import { requireEditor, getServiceClient } from "@/lib/auth"

// GET /api/admin/claims/count
//
// Feeds the claims half of the amber admin markers (avatar dot, dropdown Admin
// row, /admin Claims button and callout). Counts exactly the set /admin/claims
// lists: both claim kinds, pending or vouched, no expiry filter. Gated like the
// page itself (requireEditor: is_editor OR founding).

export async function GET() {
  const { response } = await requireEditor()
  if (response) return response

  const db = getServiceClient()
  const { count, error } = await db
    .from("claim_requests")
    .select("id", { count: "exact", head: true })
    .in("status", ["pending", "vouched"])

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ count: count ?? 0 })
}
