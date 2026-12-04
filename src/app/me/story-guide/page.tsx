import { redirect } from "next/navigation"
import type { Metadata } from "next"
import { Nav } from "@/components/ui/nav"
import { createServerSupabaseClient } from "@/lib/supabase-server"
import { getServiceClient } from "@/lib/auth"
import { hasStoryGuideAccess } from "@/lib/story-guide-access"
import { StoryGuideSession } from "@/components/story-guide/story-guide-session"

// Story Guide prototype, Phase 1 (features/story-guide-prototype-brief-v1.md).
// The proxy already sends signed-out visitors on /me/* to /onboarding (D5);
// the access switch is checked here, server-side (D3).

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Story Guide · Linestry", robots: { index: false } }

export default async function StoryGuidePage() {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/onboarding")

  const allowed = await hasStoryGuideAccess(user.id)
  const { data: profile } = allowed
    ? await getServiceClient().from("profiles").select("display_name, is_editor").eq("id", user.id).maybeSingle()
    : { data: null }

  return (
    <div className="min-h-screen bg-[#0f0d0c] text-white">
      <Nav />
      <main className="mx-auto max-w-7xl px-4 pb-16 pt-6">
        <h1 className="text-2xl font-extrabold" style={{ fontFamily: "var(--font-display)" }}>
          Story Guide
        </h1>
        {allowed ? (
          <div className="mt-4">
            <StoryGuideSession me={{ id: user.id, name: (profile?.display_name as string | undefined)?.trim() || "You" }} canTest={profile?.is_editor === true} />
          </div>
        ) : (
          <div className="mt-6 max-w-lg rounded-2xl border border-white/10 bg-[#161413] p-6">
            <p className="text-sm text-white/80">The Story Guide is not switched on for your account yet.</p>
            <p className="mt-2 text-xs text-white/50">It is an early prototype that Linestry is trying with a few members. An admin can switch it on for you.</p>
          </div>
        )}
      </main>
    </div>
  )
}
