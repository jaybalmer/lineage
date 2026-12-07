"use client"

import { useState } from "react"
import { trackEvent } from "@/lib/analytics"
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock"

// Story Guide first testers brief, Piece E. Four intro cards shown the first
// time on each browser (D5), reopened from "How this works". Wording rule: it
// is an "AI chatbot" called the Story Guide, never an agent or interviewer.
// No em dashes.

export const INTRO_SEEN_KEY = "sg-intro-seen-v1"
export const EDIT_HINT_KEY = "sg-edit-hint-done-v1"
export const APPROVE_HINT_KEY = "sg-approve-hint-done-v1"

/** localStorage flag read, safe on the server and in private mode. */
export function readFlag(key: string): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(key) === "1"
  } catch {
    return false
  }
}

export function setFlag(key: string): void {
  try {
    window.localStorage.setItem(key, "1")
  } catch {
    // private mode: the cards just show again next time
  }
}

const CARDS: { title: string; body: string }[] = [
  {
    title: "Welcome",
    body: "You are about to talk with the Story Guide, an AI chatbot that is curious about your snowboarding. It only knows what you tell it, so the stories are yours to share and it will dig in from there.",
  },
  {
    title: "How it goes",
    body: "It asks one question at a time, a bit like being a guest on a podcast. A session runs about 15 minutes, and you can stop whenever you like.",
  },
  {
    title: "What we keep",
    body: "Your words are saved as text, never as a recording. Everything lands in a private draft, and it is yours to publish as you please.",
  },
  {
    title: "You are in charge",
    body: "As you talk, your story appears on a path. Tap anything to fix a spelling, set the years, or remove it. Nothing goes on your timeline until you approve it.",
  },
]

export function IntroCards({ onClose, onStart, startLabel = "Start" }: {
  onClose: () => void
  /** Last card's button. Omitted mid-session, where it just closes. */
  onStart?: () => void
  startLabel?: string
}) {
  const [step, setStep] = useState(0)
  useBodyScrollLock(true)
  const card = CARDS[step]
  const last = step === CARDS.length - 1

  function go(next: number) {
    setStep(next)
    trackEvent("content", "story_guide_intro_step", { step: next + 1 })
  }

  function skip() {
    setFlag(INTRO_SEEN_KEY)
    trackEvent("content", "story_guide_intro_skipped", { step: step + 1 })
    onClose()
  }

  function finish() {
    setFlag(INTRO_SEEN_KEY)
    onClose()
    onStart?.()
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 px-4" role="dialog" aria-modal="true" aria-labelledby="sg-intro-title">
      <div className="w-full max-w-md rounded-2xl border border-border-default bg-surface p-6 text-foreground shadow-2xl">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-widest text-muted">Story Guide · {step + 1} of {CARDS.length}</span>
          <button type="button" onClick={skip} className="text-xs text-muted hover:text-foreground">Skip</button>
        </div>
        <h2 id="sg-intro-title" className="mt-3 text-xl font-extrabold" style={{ fontFamily: "var(--font-display)" }}>{card.title}</h2>
        <p className="mt-2 text-[15px] leading-relaxed text-foreground">{card.body}</p>
        <div className="mt-5 flex items-center gap-1.5" aria-hidden="true">
          {CARDS.map((_, k) => (
            <span key={k} className={k === step ? "h-1.5 w-5 rounded-full bg-[#2563EB]" : "h-1.5 w-1.5 rounded-full bg-surface-active"} />
          ))}
        </div>
        <div className="mt-5 flex items-center justify-between">
          <button
            type="button"
            onClick={() => go(step - 1)}
            disabled={step === 0}
            className="rounded-lg border border-border-default px-4 py-2 text-sm text-foreground hover:bg-surface-hover disabled:invisible"
          >
            Back
          </button>
          {last ? (
            <button type="button" onClick={finish} className="rounded-lg bg-[#2563EB] px-5 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]">
              {onStart ? startLabel : "Done"}
            </button>
          ) : (
            <button type="button" onClick={() => go(step + 1)} className="rounded-lg bg-[#2563EB] px-5 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]">
              Next
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
