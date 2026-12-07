import { NextResponse } from "next/server"
import { requireEditor, getServiceClient } from "@/lib/auth"
import { loadInvitedRows } from "@/lib/story-guide-invited"

export type { InvitedRow } from "@/lib/story-guide-invited"

// GET /api/admin/invited: invited people who have not signed up (Piece D).
export async function GET() {
  const { response } = await requireEditor()
  if (response) return response
  const { rows, error } = await loadInvitedRows(getServiceClient())
  if (error) return NextResponse.json({ error }, { status: 500 })
  return NextResponse.json({ rows })
}
