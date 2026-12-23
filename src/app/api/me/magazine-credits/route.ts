import { NextRequest, NextResponse } from "next/server"
import { getServiceClient, requireAuth } from "@/lib/auth"
import { idsMergedInto } from "@/lib/magazine-credits-server"

// POST /api/me/magazine-credits { issue_slug, action: "confirm" | "refute" | "undo" }
// "That's me" / "Not me" on a whole issue card, for the signed-in member only.
// A refuted row is kept, so a re-import does not bring it back.
export async function POST(req: NextRequest) {
  const { user, response } = await requireAuth()
  if (response) return response
  const body = (await req.json().catch(() => null)) as { issue_slug?: unknown; action?: unknown } | null
  const slug = typeof body?.issue_slug === "string" ? body.issue_slug : ""
  const action = body?.action
  if (!slug || (action !== "confirm" && action !== "refute" && action !== "undo")) {
    return NextResponse.json({ error: "issue_slug and action (confirm, refute or undo) are required" }, { status: 400 })
  }
  const now = new Date().toISOString()
  const cleared = { confirmed_by: null, confirmed_at: null, refuted_by: null, refuted_at: null }
  const patch =
    action === "confirm" ? { ...cleared, confirmed_by: user.id, confirmed_at: now }
      : action === "refute" ? { ...cleared, refuted_by: user.id, refuted_at: now }
      : cleared
  try {
    const db = getServiceClient()
    const ids = await idsMergedInto(db, user.id)
    const { data, error } = await db
      .from("magazine_credits")
      .update(patch)
      .eq("issue_slug", slug)
      .in("person_id", ids)
      .select("id")
    if (error) throw new Error(error.message)
    if (!data?.length) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error("[me/magazine-credits] update failed", e)
    return NextResponse.json({ error: "That did not go through." }, { status: 500 })
  }
}
