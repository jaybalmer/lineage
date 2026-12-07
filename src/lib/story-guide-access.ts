// Story Guide access switch (brief T2, decision D3). Stored in its own table,
// story_guide_access, not on profiles. Server only.
//
// First testers brief, Piece C: a gift (story_guide_gifts) holds access for an
// email that has no account yet. resolveStoryGuideAccess() turns a matching
// gift into an access row the first time that account opens the guide (D2:
// keyed on the confirmed email, checked at page open, not at signup).

import { NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { getServiceClient, requireAuth } from "@/lib/auth"
import { sendStoryGuideReadyEmail } from "@/lib/emails/story-guide-emails"

export async function hasStoryGuideAccess(userId: string): Promise<boolean> {
  const { data } = await getServiceClient().from("story_guide_access").select("user_id").eq("user_id", userId).maybeSingle()
  return Boolean(data)
}

type SessionUser = { id: string; email?: string | null; email_confirmed_at?: string | null }

/**
 * Access row, or redeem an open gift for the account's confirmed email.
 * Returns true when the account may use the guide.
 */
export async function resolveStoryGuideAccess(user: SessionUser): Promise<boolean> {
  if (await hasStoryGuideAccess(user.id)) return true
  const email = user.email?.trim().toLowerCase()
  if (!email || !user.email_confirmed_at) return false

  const db = getServiceClient()
  const { data: gift } = await db
    .from("story_guide_gifts")
    .select("id, granted_by")
    .eq("email", email)
    .is("redeemed_at", null)
    .maybeSingle()
  if (!gift) return false

  const { error } = await db
    .from("story_guide_access")
    .upsert({ user_id: user.id, granted_by: gift.granted_by }, { onConflict: "user_id", ignoreDuplicates: true })
  if (error) {
    console.error("[story-guide] gift redeem failed:", error.message)
    return false
  }
  await db
    .from("story_guide_gifts")
    .update({ redeemed_by: user.id, redeemed_at: new Date().toISOString() })
    .eq("id", gift.id)
  // A gift settles any open request too.
  await db.from("story_guide_requests").delete().eq("user_id", user.id)
  return true
}

/**
 * Switch the guide on for an account. Clears any open request and, when there
 * was one, sends "Your Story Guide is ready" (decision D4). Shared by the
 * /admin switch and the gift endpoint.
 */
export async function grantStoryGuideAccess(
  db: SupabaseClient,
  args: { userId: string; grantedBy: string; origin: string },
): Promise<{ error: string | null }> {
  const { error } = await db
    .from("story_guide_access")
    .upsert({ user_id: args.userId, granted_by: args.grantedBy }, { onConflict: "user_id", ignoreDuplicates: true })
  if (error) return { error: error.message }
  const { data: cleared } = await db.from("story_guide_requests").delete().eq("user_id", args.userId).select("user_id")
  if (cleared && cleared.length > 0) {
    const { data: authUser } = await db.auth.admin.getUserById(args.userId)
    const to = authUser?.user?.email
    if (to) await sendStoryGuideReadyEmail({ to, origin: args.origin })
  }
  return { error: null }
}

/** Every auth user (paged listUsers), for email lookups. Small user base. */
export async function listAllAuthUsers(db: SupabaseClient) {
  const all: { id: string; email?: string; last_sign_in_at?: string; email_confirmed_at?: string }[] = []
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw new Error(error.message)
    all.push(...data.users)
    if (data.users.length < 1000) break
  }
  return all
}

export async function findAuthUserIdByEmail(db: SupabaseClient, email: string): Promise<string | null> {
  const e = email.trim().toLowerCase()
  const users = await listAllAuthUsers(db)
  return users.find((u) => u.email?.toLowerCase() === e)?.id ?? null
}

/** requireAuth() plus the access switch (or a gift to redeem). 403 when off. */
export async function requireStoryGuide(): Promise<
  | { user: { id: string; email?: string }; response: null }
  | { user: null; response: NextResponse }
> {
  const { user, response } = await requireAuth()
  if (response) return { user: null, response }
  if (!(await resolveStoryGuideAccess(user as SessionUser))) {
    return { user: null, response: NextResponse.json({ error: "Story Guide is not switched on for this account" }, { status: 403 }) }
  }
  return { user, response: null }
}
