import { NextResponse } from "next/server"
import { requireAuth, getServiceClient } from "@/lib/auth"
import { nameToSlug } from "@/lib/utils"

// GET /api/me/name-matches
//
// Unclaimed person nodes whose name slug matches the signed-in member's name.
// A member who signs up while a placeholder for them already exists (typically
// an FNRad podcast guest) otherwise ends up as an empty account beside a node
// holding all their history. The owner timeline shows these as an "Is this you?"
// card; confirming files a normal member claim (POST /api/claim-requests), which
// an editor approves in /admin/claims, and approval folds the node in through
// promoteGhostToAccount. Nothing is folded automatically here.
//
// Each match carries the member's open claim on it (if any), so the card can
// say "sent for review" instead of offering the claim twice, plus a little
// context (podcast mentions, guest appearances, claims) so they can recognize it.

const MAX_MATCHES = 3

export interface NameMatch {
  id: string
  display_name: string
  mention_count: number
  guest_count: number
  claim_count: number
  open_claim_status: string | null
}

export async function GET() {
  const { user, response } = await requireAuth()
  if (response) return response

  const db = getServiceClient()

  const { data: profile } = await db
    .from("profiles")
    .select("display_name")
    .eq("id", user.id)
    .maybeSingle()
  const name = (profile?.display_name as string | null | undefined)?.trim() ?? ""
  const slug = nameToSlug(name)
  // A one-word or empty name is too weak a signal to suggest a claim on.
  if (!slug || !slug.includes("_")) return NextResponse.json({ matches: [] })

  // Narrow in SQL with the slug's tokens (letters and digits only, so safe in a
  // pattern), then require the exact slug in JS so "Greg Hall" never matches
  // "Greg Hallman".
  const pattern = `%${slug.split("_").filter(Boolean).join("%")}%`
  const { data: candidates, error } = await db
    .from("people")
    .select("id, display_name")
    .eq("node_status", "unclaimed")
    .is("claimed_by", null)
    .ilike("display_name", pattern)
    .limit(25)
  if (error) {
    console.error("[name-matches] people lookup failed:", error.message)
    return NextResponse.json({ matches: [] })
  }

  const nodes = ((candidates ?? []) as { id: string; display_name: string }[])
    .filter((p) => p.id !== user.id && nameToSlug(p.display_name ?? "") === slug)
    .slice(0, MAX_MATCHES)
  if (nodes.length === 0) return NextResponse.json({ matches: [] })

  const ids = nodes.map((n) => n.id)
  const nowIso = new Date().toISOString()
  const [mentionsRes, guestsRes, claimsRes, openRes] = await Promise.all([
    db.from("mentions").select("subject_id").eq("subject_type", "person").in("subject_id", ids),
    db.from("event_guests").select("person_id").in("person_id", ids),
    db.from("claims_public").select("subject_id").in("subject_id", ids),
    db
      .from("claim_requests")
      .select("node_id, status")
      .eq("claimant_id", user.id)
      .in("node_id", ids)
      .in("status", ["pending", "vouched"])
      .gt("expires_at", nowIso),
  ])

  const tally = (rows: Record<string, unknown>[] | null, key: string) => {
    const m = new Map<string, number>()
    for (const r of rows ?? []) {
      const k = r[key] as string
      m.set(k, (m.get(k) ?? 0) + 1)
    }
    return m
  }
  const mentions = tally(mentionsRes.data, "subject_id")
  const guests = tally(guestsRes.data, "person_id")
  const claims = tally(claimsRes.data, "subject_id")
  const open = new Map<string, string>()
  for (const r of (openRes.data ?? []) as { node_id: string; status: string }[]) open.set(r.node_id, r.status)

  const matches: NameMatch[] = nodes.map((n) => ({
    id: n.id,
    display_name: n.display_name,
    mention_count: mentions.get(n.id) ?? 0,
    guest_count: guests.get(n.id) ?? 0,
    claim_count: claims.get(n.id) ?? 0,
    open_claim_status: open.get(n.id) ?? null,
  }))

  return NextResponse.json({ matches })
}
