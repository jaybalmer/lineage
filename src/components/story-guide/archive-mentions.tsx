"use client"

// Published podcast mentions of the person (brief Phase 2 "Existing
// mentions"). Read-only for now: mention self-management has not shipped, so
// the person can see what the archive already says but cannot confirm, fix or
// refute it here yet.

import type { ArchiveMention } from "@/lib/story-guide/server"

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`

export function ArchiveMentions({ mentions, compact }: { mentions: ArchiveMention[]; compact?: boolean }) {
  if (!mentions.length) return null
  return (
    <div className="rounded-2xl border border-border-default bg-surface p-4">
      <p className="text-sm font-semibold text-foreground">The archive already mentions you</p>
      <p className="mt-0.5 text-xs text-muted">
        From podcast episodes in the archive. Is this you? Confirming or fixing these comes in a later version; for now they are shown so you and the guide can build on them.
      </p>
      <ul className={compact ? "mt-2 max-h-40 space-y-1.5 overflow-y-auto" : "mt-3 space-y-2"}>
        {mentions.map((m) => (
          <li key={m.id} className="text-xs leading-relaxed text-foreground">
            <span className="text-muted">
              {m.episode}
              {m.seconds !== null ? ` at ${clock(m.seconds)}` : ""}
              {m.year ? ` · ${m.year}` : ""}
            </span>
            <br />
            {m.story_title ? <span className="text-foreground">{m.story_title}. </span> : null}
            {m.excerpt}
          </li>
        ))}
      </ul>
    </div>
  )
}
