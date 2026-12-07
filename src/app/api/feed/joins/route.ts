import { NextRequest, NextResponse } from "next/server"
import { getServiceClient } from "@/lib/auth"
import { listAllAuthUsers } from "@/lib/story-guide-access"

// GET /api/feed/joins?limit=&offset= : "{Name} joined Linestry" entries for the
// feed page (Story Guide first testers brief, Piece F). Public, like the rest of
// the feed. Newest joins first.
//
// D7: every non-archived member, excluding plus-aliased test emails
// (name+anything@). Emails never leave this route; only the display name,
// avatar and join time do. When the member claimed an existing archive entry
// (a merge into their profile), the entry also carries their published podcast
// mention count for the "Claimed their profile" line.

export type FeedJoin = {
  id: string
  display_name: string
  avatar_url: string | null
  created_at: string
  claimed: boolean
  mention_count: number
}

const PLUS_ALIAS = /^[^@]*\+[^@]*@/

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams
  const limit = Math.min(Math.max(Number(params.get("limit")) || 30, 1), 100)
  const offset = Math.max(Number(params.get("offset")) || 0, 0)
  const db = getServiceClient()

  const { data: profiles, error } = await db
    .from("profiles")
    .select("id, display_name, avatar_url, created_at, is_archived")
    .not("created_at", "is", null)
    .order("created_at", { ascending: false })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  let testIds = new Set<string>()
  try {
    const users = await listAllAuthUsers(db)
    testIds = new Set(users.filter((u) => u.email && PLUS_ALIAS.test(u.email)).map((u) => u.id))
  } catch (e) {
    // Without emails the plus-alias rule cannot run; fail closed rather than
    // show test accounts.
    console.error("[feed/joins] listUsers failed:", e)
    return NextResponse.json({ error: "Could not load joins" }, { status: 500 })
  }

  const eligible = (profiles ?? []).filter(
    (p) => !p.is_archived && !testIds.has(p.id as string) && (p.display_name as string | null)?.trim(),
  )
  const page = eligible.slice(offset, offset + limit)
  const ids = page.map((p) => p.id as string)

  // Claimed = a merge into their profile, or an approved claim request (claim
  // approvals fold into the profile without a merge_log row).
  const [mergesRes, claimsRes, mentionsRes] = ids.length
    ? await Promise.all([
        db.from("merge_log").select("canonical_id").in("canonical_id", ids),
        db.from("claim_requests").select("claimant_id").eq("status", "approved").in("claimant_id", ids),
        db.from("mentions").select("subject_id").eq("subject_type", "person").eq("status", "published").in("subject_id", ids),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }]
  const claimed = new Set([
    ...(mergesRes.data ?? []).map((m) => m.canonical_id as string),
    ...(claimsRes.data ?? []).map((c) => c.claimant_id as string),
  ])
  const mentionCount = new Map<string, number>()
  for (const m of mentionsRes.data ?? []) {
    const k = m.subject_id as string
    mentionCount.set(k, (mentionCount.get(k) ?? 0) + 1)
  }

  const joins: FeedJoin[] = page.map((p) => ({
    id: p.id as string,
    display_name: (p.display_name as string).trim(),
    avatar_url: (p.avatar_url as string | null) ?? null,
    created_at: p.created_at as string,
    claimed: claimed.has(p.id as string),
    mention_count: mentionCount.get(p.id as string) ?? 0,
  }))
  return NextResponse.json({ joins, has_more: offset + limit < eligible.length })
}
