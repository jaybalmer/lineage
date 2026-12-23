"use client"

// "Chris in the magazines": sits with the FNRad path and graph cards near the
// top of a profile and opens the Magazines filter on the timeline below.

import type { MagazineIssueCredits } from "@/lib/magazine-credits"

export function MagazineLinkCard({ entries, name, isOwner = false, onOpen, className }: {
  entries: MagazineIssueCredits[]
  name: string
  isOwner?: boolean
  onOpen: () => void
  className?: string
}) {
  if (!entries.length) return null
  const years = entries.map((e) => e.year)
  const [from, to] = [Math.min(...years), Math.max(...years)]
  const titles = [...new Set(entries.map((e) => e.magazine))]
  const n = entries.length
  const line = `${n === 1 ? entries[0].title : `${n} issues of ${titles.join(" and ")}`}, ${from === to ? from : `${from} to ${to}`}`
  return (
    <div className={className}>
      <button
        type="button"
        onClick={onOpen}
        className="dark group flex w-full items-center gap-4 rounded-2xl border border-white/10 px-4 py-3.5 text-left transition-colors hover:border-white/25"
        style={{ background: "#1C1917" }}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center text-fuchsia-400">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
            <path d="M12 6c-2-1.5-5-2-9-2v14c4 0 7 .5 9 2 2-1.5 5-2 9-2V4c-4 0-7 .5-9 2zM12 6v14" />
          </svg>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-white">{isOwner ? "You" : name.split(/\s+/)[0]} in the magazines</span>
          <span className="block text-xs text-white/55">{line}</span>
        </span>
        <span aria-hidden="true" className="text-white/60 transition-transform group-hover:translate-y-0.5">↓</span>
      </button>
    </div>
  )
}
