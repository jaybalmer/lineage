// Gift the Story Guide by email (first testers brief, Piece C). Server only.

import type { SupabaseClient } from "@supabase/supabase-js"
import { findAuthUserIdByEmail, grantStoryGuideAccess } from "@/lib/story-guide-access"

export async function setStoryGuideGift(
  db: SupabaseClient,
  args: { email: string; personId: string | null; enabled: boolean; grantedBy: string; origin: string },
): Promise<{ error: string | null; mode?: "access" | "gift" | "removed" }> {
  const email = args.email.trim().toLowerCase()
  let accountId: string | null
  try {
    accountId = await findAuthUserIdByEmail(db, email)
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not look up the account" }
  }

  if (!args.enabled) {
    const { error } = await db.from("story_guide_gifts").delete().eq("email", email).is("redeemed_at", null)
    if (error) return { error: error.message }
    if (accountId) {
      const { error: accErr } = await db.from("story_guide_access").delete().eq("user_id", accountId)
      if (accErr) return { error: accErr.message }
    }
    return { error: null, mode: "removed" }
  }

  // An account already exists (an admin invite link creates one on send):
  // switch it on directly, no gift row needed.
  if (accountId) {
    const { error } = await grantStoryGuideAccess(db, { userId: accountId, grantedBy: args.grantedBy, origin: args.origin })
    return { error, mode: "access" }
  }

  const { data: open } = await db
    .from("story_guide_gifts")
    .select("id, person_id")
    .eq("email", email)
    .is("redeemed_at", null)
    .maybeSingle()
  if (open) {
    if (args.personId && !open.person_id) {
      await db.from("story_guide_gifts").update({ person_id: args.personId }).eq("id", open.id)
    }
    return { error: null, mode: "gift" }
  }
  const { error } = await db
    .from("story_guide_gifts")
    .insert({ email, person_id: args.personId, granted_by: args.grantedBy })
  return { error: error?.message ?? null, mode: "gift" }
}
