"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { trackEvent } from "@/lib/analytics"
import { FeedbackTextLink } from "@/components/ui/feedback-button"

// Story Guide first testers brief, Piece B. Shown on /me/story-guide to anyone
// without access: signed out (email null) or signed in with the switch off.
// The page renders this instead of redirecting, so a shared link never drops a
// visitor into onboarding. No em dashes in any copy.

const RETURN_TO = encodeURIComponent("/me/story-guide")

export function StoryGuideNoAccess({ email, requested: initialRequested }: { email: string | null; requested: boolean }) {
  const signedIn = email !== null
  const [requested, setRequested] = useState(initialRequested)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    trackEvent("content", "story_guide_no_access_viewed", { signed_in: signedIn, requested: initialRequested })
  }, [signedIn, initialRequested])

  async function requestAccess() {
    setSending(true)
    setError(null)
    try {
      const res = await fetch("/api/story-guide/request", { method: "POST" })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; already?: string; error?: string }
      if (!res.ok || !data.ok) throw new Error(data.error || "Something went wrong")
      if (data.already === "access") {
        window.location.reload()
        return
      }
      setRequested(true)
      trackEvent("content", "story_guide_access_requested", {})
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong")
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="mt-6 max-w-lg rounded-2xl border border-white/10 bg-[#161413] p-6">
      <h2 className="text-lg font-bold text-white">The Story Guide is by invitation for now</h2>
      <p className="mt-2 text-sm leading-relaxed text-white/70">
        It is an AI chatbot that asks about your snowboarding, one question at a time, and turns your answers into a private draft.
        We are trying it with a small group of riders before opening it up.
      </p>

      {signedIn ? (
        <>
          <p className="mt-2 text-sm leading-relaxed text-white/70">
            If you were sent this link, your access may not be switched on for this account yet.
          </p>
          <div className="mt-5">
            {requested ? (
              <p className="text-sm font-semibold text-emerald-400">Thanks. We will email you when it is switched on.</p>
            ) : (
              <button
                type="button"
                onClick={requestAccess}
                disabled={sending}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-strong disabled:opacity-50"
              >
                {sending ? "Sending..." : "Request access"}
              </button>
            )}
            {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
          </div>
          <p className="mt-4 text-xs text-white/45">
            Signed in as {email}. If you were invited at a different email, sign in with that one.
          </p>
        </>
      ) : (
        <>
          <p className="mt-2 text-sm leading-relaxed text-white/70">
            If you were invited, sign in with the email the invitation went to and the guide opens here.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link
              href={`/auth/signin?returnTo=${RETURN_TO}`}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-strong"
            >
              Sign in
            </Link>
            <Link href={`/onboarding?returnTo=${RETURN_TO}`} className="text-sm text-white/60 underline-offset-2 hover:text-white hover:underline">
              New to Linestry? Create an account
            </Link>
          </div>
        </>
      )}

      <FeedbackTextLink includeAccount={signedIn} className="mt-5 block" />
    </div>
  )
}
