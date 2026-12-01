import { NextRequest, NextResponse } from "next/server"
import { requireModerator, getServiceClient } from "@/lib/auth"
import { isUuid } from "@/lib/podcast-staging-actions"
import { decideIntro } from "@/lib/podcast-staging-intros"
import { unpublishIntro } from "@/lib/podcast-staging-publish"

// FNRad guest introductions. Strict gate: requireModerator (is_editor only).
// Writes only podcast_staging_intros, stamped with the editor as decided_by.
// Logic lives in src/lib/podcast-staging-intros.ts.
//
// PATCH /api/admin/podcast-staging/intros/[id]
//   { action: approve | trim | restore | edit {excerpt} | pick_guest {node_id} |
//             accept_revision | dismiss_revision | unpublish }

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { user, response } = await requireModerator()
  if (response) return response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 })
  const result =
    (body as { action?: unknown }).action === "unpublish"
      ? await unpublishIntro(getServiceClient(), id)
      : await decideIntro(getServiceClient(), user.id, id, body as Record<string, unknown>)
  if (!result.ok) {
    const { status, ok: _ok, ...rest } = result
    void _ok
    return NextResponse.json(rest, { status })
  }
  return NextResponse.json(result)
}
