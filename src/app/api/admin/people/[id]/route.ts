// PATCH /api/admin/people/[id]
//
// Editor-only: correct the basic details of an UNCLAIMED rider node (first
// season, birth year, bio). Claimed riders own their details through their own
// Edit Profile, so a node with an account behind it is refused here.
//
// Body: any of { riding_since, birth_year, bio }. null clears a field.

import { NextResponse } from "next/server"
import { getServiceClient, requireEditor } from "@/lib/auth"

const EARLIEST = 1900

function year(v: unknown, label: string): { ok: true; value: number | null } | { ok: false; error: string } {
  if (v === null || v === "") return { ok: true, value: null }
  const n = typeof v === "number" ? v : Number(v)
  const max = new Date().getFullYear()
  if (!Number.isInteger(n) || n < EARLIEST || n > max) {
    return { ok: false, error: `${label} must be a year between ${EARLIEST} and ${max}` }
  }
  return { ok: true, value: n }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { response } = await requireEditor()
  if (response) return response
  const { id } = await params

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 })

  const updates: { riding_since?: number | null; birth_year?: number | null; bio?: string | null } = {}
  if ("riding_since" in body) {
    const r = year(body.riding_since, "First season")
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    updates.riding_since = r.value
  }
  if ("birth_year" in body) {
    const r = year(body.birth_year, "Birth year")
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    updates.birth_year = r.value
  }
  if ("bio" in body) {
    if (body.bio !== null && typeof body.bio !== "string") {
      return NextResponse.json({ error: "Bio must be text" }, { status: 400 })
    }
    const bio = typeof body.bio === "string" ? body.bio.trim() : ""
    if (bio.length > 2000) return NextResponse.json({ error: "Bio is too long (2000 characters max)" }, { status: 400 })
    updates.bio = bio || null
  }
  if (!Object.keys(updates).length) return NextResponse.json({ error: "Nothing to update" }, { status: 400 })

  const db = getServiceClient()
  const { data: node, error: readErr } = await db
    .from("people")
    .select("id, node_status, claimed_by, birth_year, riding_since")
    .eq("id", id)
    .maybeSingle()
  if (readErr) return NextResponse.json({ error: readErr.message }, { status: 500 })
  if (!node) return NextResponse.json({ error: "Rider not found" }, { status: 404 })
  const unclaimed = (node.node_status === "catalog" || node.node_status === "unclaimed") && !node.claimed_by
  if (!unclaimed) {
    return NextResponse.json({ error: "This rider has an account and edits their own details" }, { status: 409 })
  }

  const birth = updates.birth_year !== undefined ? updates.birth_year : node.birth_year
  const since = updates.riding_since !== undefined ? updates.riding_since : node.riding_since
  if (birth != null && since != null && since < birth) {
    return NextResponse.json({ error: "First season can't be before the birth year" }, { status: 400 })
  }

  const { data, error } = await db
    .from("people")
    .update(updates)
    .eq("id", id)
    .select("id, birth_year, riding_since, bio")
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, person: data })
}
