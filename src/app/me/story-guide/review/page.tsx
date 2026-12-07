import { redirect } from "next/navigation"
import Link from "next/link"
import type { Metadata } from "next"
import { Nav } from "@/components/ui/nav"
import { createServerSupabaseClient } from "@/lib/supabase-server"
import { getServiceClient } from "@/lib/auth"
import { hasStoryGuideAccess } from "@/lib/story-guide-access"
import { StoryGuideReview } from "@/components/story-guide/story-guide-review"

// Story Guide prototype, Phase 2: review and save. Same gate as the session
// page: the proxy sends signed-out visitors to /onboarding, the access switch
// is checked here, server-side.

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Review your Story Guide draft · Linestry", robots: { index: false } }

export default async function StoryGuideReviewPage() {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/onboarding")

  const allowed = await hasStoryGuideAccess(user.id)
  if (!allowed) redirect("/me/story-guide")
  const { data: profile } = await getServiceClient().from("profiles").select("display_name").eq("id", user.id).maybeSingle()

  return (
    <div className="min-h-screen bg-background text-foreground">
      <Nav />
      <main className="mx-auto max-w-4xl px-4 pb-16 pt-6">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="text-2xl font-extrabold" style={{ fontFamily: "var(--font-display)" }}>
            Review your draft
          </h1>
          <Link href="/me/story-guide" className="text-sm text-muted hover:text-foreground">
            Back to the Story Guide
          </Link>
        </div>
        <div className="mt-4">
          <StoryGuideReview me={{ id: user.id, name: (profile?.display_name as string | undefined)?.trim() || "You" }} />
        </div>
      </main>
    </div>
  )
}
