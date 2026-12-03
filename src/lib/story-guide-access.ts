// Story Guide access switch (brief T2, decision D3). Stored in its own table,
// story_guide_access, not on profiles. Server only.

import { NextResponse } from "next/server"
import { getServiceClient, requireAuth } from "@/lib/auth"

export async function hasStoryGuideAccess(userId: string): Promise<boolean> {
  const { data } = await getServiceClient().from("story_guide_access").select("user_id").eq("user_id", userId).maybeSingle()
  return Boolean(data)
}

/** requireAuth() plus the access switch. 403 when the switch is off. */
export async function requireStoryGuide(): Promise<
  | { user: { id: string; email?: string }; response: null }
  | { user: null; response: NextResponse }
> {
  const { user, response } = await requireAuth()
  if (response) return { user: null, response }
  if (!(await hasStoryGuideAccess(user.id))) {
    return { user: null, response: NextResponse.json({ error: "Story Guide is not switched on for this account" }, { status: 403 }) }
  }
  return { user, response: null }
}
