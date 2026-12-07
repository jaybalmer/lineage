import type { SupabaseClient } from "@supabase/supabase-js"
import { listAllAuthUsers } from "@/lib/story-guide-access"

// Invited list for /admin/users (GET /api/admin/invited): one row per invited person who has not signed up
// (first testers brief, Piece D). Three sources:
//   admin   people with invite_email, still catalog/unclaimed, no open member invite
//   member  unclaimed invites rows with an email (durable /claim/{token} link)
//   gift    open story_guide_gifts whose email matches neither of the above
// gifted = an open gift for the email, or the email's account already has access.

export type InvitedRow = {
  key: string
  kind: "admin" | "member" | "gift"
  name: string | null
  email: string
  person_id: string | null
  invited_by: string | null
  invited_on: string | null
  gifted: boolean
  claim_token: string | null
  expired: boolean
}

export async function loadInvitedRows(db: SupabaseClient): Promise<{ rows: InvitedRow[]; error: string | null }> {

  const [peopleRes, invitesRes, giftsRes, accessRes, claimsRes] = await Promise.all([
    db.from("people").select("id, display_name, invite_email").not("invite_email", "is", null).in("node_status", ["catalog", "unclaimed"]),
    db.from("invites").select("id, person_id, email, person_name, inviter_name, invited_by, created_at, expires_at").is("claimed_at", null).not("email", "is", null),
    db.from("story_guide_gifts").select("email, person_id, granted_by, granted_at").is("redeemed_at", null),
    db.from("story_guide_access").select("user_id"),
    db.from("claim_requests").select("node_id, claimant_email, resolved_by, resolved_at, created_at").eq("claim_kind", "public_invite").eq("status", "approved"),
  ])
  const firstErr = peopleRes.error ?? invitesRes.error ?? giftsRes.error ?? accessRes.error ?? claimsRes.error
  if (firstErr) return { rows: [], error: firstErr.message }

  let authUsers: Awaited<ReturnType<typeof listAllAuthUsers>>
  try {
    authUsers = await listAllAuthUsers(db)
  } catch (e) {
    return { rows: [], error: e instanceof Error ? e.message : "listUsers failed" }
  }
  const accountByEmail = new Map(authUsers.filter((u) => u.email).map((u) => [u.email!.toLowerCase(), u]))
  const accessIds = new Set((accessRes.data ?? []).map((r) => r.user_id as string))
  const openGiftEmails = new Map((giftsRes.data ?? []).map((g) => [(g.email as string).toLowerCase(), g]))

  // Signed up = an account for the email that has signed in at least once.
  // (An admin invite link creates the account on send, before any sign-in.)
  const signedUp = (email: string) => Boolean(accountByEmail.get(email)?.last_sign_in_at)
  const gifted = (email: string) => {
    if (openGiftEmails.has(email)) return true
    const acct = accountByEmail.get(email)
    return Boolean(acct && accessIds.has(acct.id))
  }

  // Names for "invited by" uuids.
  const inviterIds = new Set<string>()
  for (const c of claimsRes.data ?? []) if (c.resolved_by) inviterIds.add(c.resolved_by as string)
  for (const g of giftsRes.data ?? []) if (g.granted_by) inviterIds.add(g.granted_by as string)
  const { data: inviterProfiles } = inviterIds.size
    ? await db.from("profiles").select("id, display_name").in("id", [...inviterIds])
    : { data: [] as { id: string; display_name: string | null }[] }
  const nameOf = new Map((inviterProfiles ?? []).map((p) => [p.id as string, (p.display_name as string | null) ?? null]))

  const rows: InvitedRow[] = []
  const seenEmails = new Set<string>()
  const now = Date.now()

  // Member invites first: they carry the durable claim link.
  const memberByPerson = new Map<string, string>()
  for (const inv of invitesRes.data ?? []) {
    const email = (inv.email as string).toLowerCase()
    if (signedUp(email)) continue
    if (inv.person_id) memberByPerson.set(inv.person_id as string, inv.id as string)
    seenEmails.add(email)
    rows.push({
      key: `member:${inv.id}`,
      kind: "member",
      name: (inv.person_name as string | null) ?? null,
      email,
      person_id: (inv.person_id as string | null) ?? null,
      invited_by: (inv.inviter_name as string | null) ?? null,
      invited_on: (inv.created_at as string | null) ?? null,
      gifted: gifted(email),
      claim_token: inv.id as string,
      expired: inv.expires_at ? new Date(inv.expires_at as string).getTime() < now : false,
    })
  }

  for (const p of peopleRes.data ?? []) {
    const email = (p.invite_email as string).toLowerCase()
    if (memberByPerson.has(p.id as string) || signedUp(email)) continue
    const claim = (claimsRes.data ?? []).find((c) => c.node_id === p.id && (c.claimant_email as string | null)?.toLowerCase() === email)
    seenEmails.add(email)
    rows.push({
      key: `admin:${p.id}`,
      kind: "admin",
      name: (p.display_name as string | null) ?? null,
      email,
      person_id: p.id as string,
      invited_by: claim?.resolved_by ? nameOf.get(claim.resolved_by as string) ?? "Admin" : null,
      invited_on: (claim?.resolved_at as string | null) ?? (claim?.created_at as string | null) ?? null,
      gifted: gifted(email),
      claim_token: null,
      expired: false,
    })
  }

  for (const g of giftsRes.data ?? []) {
    const email = (g.email as string).toLowerCase()
    if (seenEmails.has(email)) continue
    rows.push({
      key: `gift:${email}`,
      kind: "gift",
      name: null,
      email,
      person_id: (g.person_id as string | null) ?? null,
      invited_by: g.granted_by ? nameOf.get(g.granted_by as string) ?? "Admin" : null,
      invited_on: (g.granted_at as string | null) ?? null,
      gifted: true,
      claim_token: null,
      expired: false,
    })
  }

  rows.sort((a, b) => (b.invited_on ?? "").localeCompare(a.invited_on ?? ""))
  return { rows, error: null }
}
