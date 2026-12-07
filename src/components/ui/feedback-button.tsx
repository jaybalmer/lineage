"use client"

import { useState } from "react"
import { cn } from "@/lib/utils"
import { trackEvent } from "@/lib/analytics"
import { FeedbackModal } from "@/components/ui/feedback-modal"

export type FeedbackSurface = "nav" | "dropdown" | "story_guide"

/** Fire feedback_opened (first testers brief, Piece A). */
export function trackFeedbackOpened(surface: FeedbackSurface): void {
  trackEvent("content", "feedback_opened", { surface })
}

/**
 * Nav Row 1 Feedback button (Piece A, decision D8): icon only under sm, icon
 * plus "Feedback" label from sm up. Opens the same FeedbackModal as the
 * dropdown row, so reports land in bug_reports and the [Linestry Bug] email.
 */
export function NavFeedbackButton({ isAuth }: { isAuth: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => { trackFeedbackOpened("nav"); setOpen(true) }}
        aria-label="Send feedback"
        title="Send feedback"
        className="flex flex-shrink-0 items-center gap-1.5 rounded-lg border border-border-default px-2 py-1.5 text-xs font-semibold text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
        <span className="hidden sm:inline">Feedback</span>
      </button>
      <FeedbackModal open={open} onClose={() => setOpen(false)} includeAccount={isAuth} />
    </>
  )
}

/** "Tell us how it went" text link for the Story Guide page. */
export function FeedbackTextLink({ includeAccount, className }: { includeAccount: boolean; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => { trackFeedbackOpened("story_guide"); setOpen(true) }}
        className={cn("text-xs text-muted underline-offset-2 hover:text-foreground hover:underline", className)}
      >
        Tell us how it went
      </button>
      <FeedbackModal open={open} onClose={() => setOpen(false)} includeAccount={includeAccount} />
    </>
  )
}
