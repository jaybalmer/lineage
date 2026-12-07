import type { Metadata } from "next"
import { Nav } from "@/components/ui/nav"
import { createServerSupabaseClient } from "@/lib/supabase-server"
import { getServiceClient } from "@/lib/auth"
import { resolveStoryGuideAccess } from "@/lib/story-guide-access"
import { StoryGuideSession } from "@/components/story-guide/story-guide-session"
import { StoryGuideNoAccess } from "@/components/story-guide/story-guide-no-access"

// Story Guide prototype, Phase 1 (features/story-guide-prototype-brief-v1.md).
// The proxy lets this one /me/* page through when signed out (first testers
// brief): signed-out visitors and accounts without the switch both get the
// invitation card with sign in or Request access, never a redirect.
// The access switch is checked here, server-side (D3).

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Story Guide · Linestry", robots: { index: false } }

export default async function StoryGuidePage() {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  const allowed = user ? await resolveStoryGuideAccess(user) : false
  const db = getServiceClient()
  const { data: profile } = user && allowed
    ? await db.from("profiles").select("display_name, is_editor").eq("id", user.id).maybeSingle()
    : { data: null }
  const { data: request } = user && !allowed
    ? await db.from("story_guide_requests").select("user_id").eq("user_id", user.id).maybeSingle()
    : { data: null }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <Nav />
      <main className="mx-auto max-w-7xl px-4 pb-16 pt-6">
        {user && allowed ? (
          <div>
            {/* The episode title is drawn by the session, beside its cover tile. */}
            <StoryGuideSession me={{ id: user.id, name: (profile?.display_name as string | undefined)?.trim() || "You" }} canTest={profile?.is_editor === true} />
          </div>
        ) : (
          <>
            <h1 className="text-2xl font-extrabold" style={{ fontFamily: "var(--font-display)" }}>
              Story Guide
            </h1>
            <StoryGuideNoAccess email={user ? user.email ?? "" : null} requested={Boolean(request)} />
          </>
        )}
      </main>
    </div>
  )
}
