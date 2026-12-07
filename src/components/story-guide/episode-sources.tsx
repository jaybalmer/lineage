"use client"

// "Sources for this episode" (episode page brief, A4): what the guide builds
// on before the chat starts. The FNRad archive card lists the member's
// published podcast mentions (read-only in Part A; Part B adds "That's me" and
// "Not me"); the Linestry profile card counts what is already on their
// timeline, by type.

import { useState } from "react"
import { editableFields } from "@/lib/story-guide/history"
import type { ArchiveMention } from "@/lib/story-guide/server"
import type { DraftItem, ItemKind } from "@/lib/story-guide/types"
import { colorOf } from "./session-path"

const clock = (s: number) => {
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(Math.floor(s % 60)).padStart(2, "0")
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`
}

const PROFILE_KINDS: { label: string; kinds: ItemKind[] }[] = [
  { label: "People", kinds: ["person"] },
  { label: "Places", kinds: ["place"] },
  { label: "Brands", kinds: ["org"] },
  { label: "Events", kinds: ["event"] },
  { label: "Boards", kinds: ["board"] },
  { label: "Stories", kinds: ["story", "now"] },
]

export type ProfileSummary = { total: number; byKind: { label: string; kind: ItemKind; count: number }[]; undated: number }

/** Counts over the member's live history, archive mentions left out (D9). */
export function profileSummary(items: DraftItem[]): ProfileSummary {
  const live = items.filter((i) => i.status === "live" && i.live?.source !== "mention")
  return {
    total: live.length,
    byKind: PROFILE_KINDS.map((k) => ({ label: k.label, kind: k.kinds[0], count: live.filter((i) => k.kinds.includes(i.kind)).length })),
    // Undated, leaving out the ones whose year cannot be set from here.
    undated: live.filter((i) => !i.start_year && editableFields(i).has("start_year")).length,
  }
}

const FIRST_ROWS = 4

export function EpisodeSources({ mentions, archiveTotal, profile }: { mentions: ArchiveMention[]; archiveTotal: number; profile: ProfileSummary }) {
  const [all, setAll] = useState(false)
  const showArchive = archiveTotal > 0 && mentions.length > 0
  const showProfile = profile.total > 0
  if (!showArchive && !showProfile) return null
  const rows = all ? mentions : mentions.slice(0, FIRST_ROWS)
  return (
    <section aria-labelledby="sources-heading">
      <h2 id="sources-heading" className="text-lg font-bold text-foreground" style={{ fontFamily: "var(--font-display)" }}>
        Sources for this episode
      </h2>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        {showArchive && (
          <section id="sources-archive" className="scroll-mt-20 rounded-2xl border border-border-default bg-surface p-4 md:col-span-1">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-sm font-semibold text-foreground">FNRad archive</h3>
              <span className="text-xs text-muted">{archiveTotal} {archiveTotal === 1 ? "mention" : "mentions"}</span>
            </div>
            <p className="mt-0.5 text-xs text-muted">Times your name came up on the podcast.</p>
            <ul className="mt-3 divide-y divide-border-default">
              {rows.map((m) => (
                <li key={m.id} className="py-2.5 first:pt-0 last:pb-0">
                  <p className="text-xs text-muted">
                    {m.episode}
                    {m.seconds !== null ? `, at ${clock(m.seconds)}` : ""}
                    {` · ${m.year ?? "no year"}`}
                  </p>
                  {m.story_title && <p className="mt-0.5 text-sm font-medium text-foreground">{m.story_title}</p>}
                  {m.excerpt && <p className="mt-0.5 text-xs leading-relaxed text-foreground">{m.excerpt}</p>}
                </li>
              ))}
            </ul>
            {mentions.length > FIRST_ROWS && (
              <button type="button" onClick={() => setAll((v) => !v)} className="mt-3 text-xs font-medium text-accent-strong underline-offset-2 hover:underline">
                {all ? "Show fewer" : `Show all ${mentions.length}`}
              </button>
            )}
          </section>
        )}
        {showProfile && (
          <section id="sources-profile" className="scroll-mt-20 self-start rounded-2xl border border-border-default bg-surface p-4">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-sm font-semibold text-foreground">Your Linestry profile</h3>
              <span className="text-xs text-muted">{profile.total} {profile.total === 1 ? "entry" : "entries"}</span>
            </div>
            <p className="mt-0.5 text-xs text-muted">Already on your timeline. The guide builds on these and will not ask for them again.</p>
            <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {profile.byKind.map((k) => (
                <li key={k.label} className="flex items-center gap-2 rounded-lg bg-surface-2 px-2.5 py-2 text-sm">
                  <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(k.kind) }} />
                  <span className="text-foreground">{k.label}</span>
                  <span className="ml-auto font-semibold tabular-nums text-foreground">{k.count}</span>
                </li>
              ))}
            </ul>
            {profile.undated > 0 && (
              <p className="mt-3 text-xs text-muted">
                {profile.undated} {profile.undated === 1 ? "entry has" : "entries have"} no year yet. The guide will ask about those first.
              </p>
            )}
          </section>
        )}
      </div>
    </section>
  )
}
