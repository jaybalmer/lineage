"use client"

// "Sources for this episode" (episode page brief, A4): what the guide builds
// on before the chat starts. The FNRad archive card lists the member's
// published podcast mentions with "That's me" and "Not me" (Part B, via
// POST /api/me/mentions/[id]); the Linestry profile card counts what is
// already on their timeline, by type.

import { useState } from "react"
import { SearchPicker } from "@/components/ui/search-picker"
import { useLineageStore } from "@/store/lineage-store"
import { cn } from "@/lib/utils"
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

/** The compact sources line above the panels: counts only, details further down. */
export function SourcesStrip({ archiveTotal, toConfirm, profile }: { archiveTotal: number; toConfirm: number; profile: ProfileSummary }) {
  if (archiveTotal === 0 && profile.total === 0) return null
  return (
    <section aria-label="Sources for this episode" className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-2xl border border-border-default bg-surface px-4 py-2.5 text-sm">
      {archiveTotal > 0 && (
        <a href="#sources-archive" className="flex items-center gap-1.5 text-foreground hover:underline underline-offset-2">
          <span className="font-semibold">FNRad archive</span>
          <span className="tabular-nums">{archiveTotal} {archiveTotal === 1 ? "mention" : "mentions"}</span>
          {toConfirm > 0 && <span className="text-xs text-accent-strong">{toConfirm} to confirm</span>}
        </a>
      )}
      {profile.total > 0 && (
        <a href="#sources-profile" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-foreground hover:underline underline-offset-2">
          <span className="font-semibold">Your Linestry</span>
          {profile.byKind.filter((k) => k.count > 0).map((k) => (
            <span key={k.label} className="flex items-center gap-1 text-xs">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ background: colorOf(k.kind) }} />
              {k.label} <span className="font-semibold tabular-nums">{k.count}</span>
            </span>
          ))}
        </a>
      )}
    </section>
  )
}

type RowState = {
  state: "open" | "confirmed" | "refuted"
  busy?: boolean
  error?: string
  /** After "Name who it is". */
  handed?: { kind: "sent" | "already_there"; name: string }
}

type ActionResult = { mention?: { confirmed: boolean; refuted: boolean }; handed_on?: "sent" | "already_there" | null; handed_to?: string; error?: string }

async function post(id: string, body: Record<string, unknown>): Promise<ActionResult> {
  const r = await fetch(`/api/me/mentions/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null)
  const d = ((await r?.json().catch(() => null)) ?? {}) as ActionResult
  if (!r?.ok) return { error: d.error ?? "That did not go through. Try again." }
  return d
}

export function EpisodeSources({ mentions, archiveTotal, profile, meId, disabled, onRefuted, onRestored }: {
  mentions: ArchiveMention[]
  archiveTotal: number
  profile: ProfileSummary
  meId: string
  /** True while a session is live (the card is only shown when ready anyway). */
  disabled?: boolean
  /** A mention came off their record: drop it from the draft views. */
  onRefuted: (id: string) => void
  /** An undone refute: the mention is back; refetch the session. */
  onRestored: () => void
}) {
  const [all, setAll] = useState(false)
  const [rows, setRows] = useState<Record<string, RowState>>(() =>
    Object.fromEntries(mentions.map((m) => [m.id, { state: m.confirmed ? "confirmed" : "open" } as RowState])),
  )
  const [naming, setNaming] = useState<string | null>(null)
  const { catalog, catalogLoaded } = useLineageStore()
  const stateOf = (id: string): RowState => rows[id] ?? { state: "open" }
  const patchRow = (id: string, p: Partial<RowState>) => setRows((r) => ({ ...r, [id]: { ...(r[id] ?? { state: "open" }), ...p } }))

  // Optimistic, with rollback and an inline error on failure (B4).
  const act = async (id: string, action: "confirm" | "refute" | "undo") => {
    const before = stateOf(id)
    const next: RowState["state"] = action === "confirm" ? "confirmed" : action === "refute" ? "refuted" : "open"
    patchRow(id, { state: next, busy: true, error: undefined, ...(action === "undo" ? { handed: undefined } : {}) })
    const d = await post(id, { action })
    if (d.error) {
      patchRow(id, { ...before, busy: false, error: d.error })
      return
    }
    patchRow(id, { busy: false })
    if (action === "refute") onRefuted(id)
    if (action === "undo" && before.state === "refuted") onRestored()
  }

  const nameWho = async (id: string, personId: string) => {
    setNaming(null)
    patchRow(id, { busy: true, error: undefined })
    const d = await post(id, { action: "refute", person_id: personId })
    if (d.error) {
      patchRow(id, { busy: false, error: d.error })
      return
    }
    patchRow(id, { busy: false, handed: d.handed_on ? { kind: d.handed_on, name: d.handed_to ?? "them" } : undefined })
  }

  const people = catalog.people.filter((p) => p.id !== meId).map((p) => ({ id: p.id, label: p.display_name }))
  const states = mentions.map((m) => stateOf(m.id).state)
  const confirmedN = states.filter((x) => x === "confirmed").length
  const refutedN = states.filter((x) => x === "refuted").length
  const showArchive = archiveTotal > 0 && mentions.length > 0
  const showProfile = profile.total > 0
  if (!showArchive && !showProfile) return null
  const shown = all ? mentions : mentions.slice(0, FIRST_ROWS)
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
              <span className="text-right text-xs text-muted">
                {archiveTotal} {archiveTotal === 1 ? "mention" : "mentions"}, {confirmedN} confirmed, {refutedN} not you
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted">
              Times your name came up on the podcast. Confirm the ones that are you. &ldquo;Not me&rdquo; takes a mention off your record everywhere: this chat, the FNRad archive and your Linestry.
            </p>
            <ul className="mt-3 divide-y divide-border-default">
              {shown.map((m) => {
                const st = stateOf(m.id)
                return (
                <li key={m.id} className={cn("py-2.5 first:pt-0 last:pb-0", st.state === "refuted" && "opacity-60")}>
                  <p className="text-xs text-muted">
                    {m.episode}
                    {m.seconds !== null ? `, at ${clock(m.seconds)}` : ""}
                    {` · ${m.year ?? "no year"}`}
                  </p>
                  {m.story_title && <p className="mt-0.5 text-sm font-medium text-foreground">{m.story_title}</p>}
                  {m.excerpt && <p className="mt-0.5 text-xs leading-relaxed text-foreground">{m.excerpt}</p>}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {st.state === "open" ? (
                      <>
                        <button
                          type="button"
                          disabled={disabled || st.busy}
                          onClick={() => act(m.id, "confirm")}
                          className="flex h-11 items-center gap-1.5 rounded-lg border border-border-default bg-background px-3 text-sm font-medium text-foreground hover:bg-surface-hover disabled:opacity-40"
                        >
                          <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>
                          That&rsquo;s me
                        </button>
                        <button
                          type="button"
                          disabled={disabled || st.busy}
                          onClick={() => act(m.id, "refute")}
                          className="h-11 rounded-lg border border-border-default px-3 text-sm text-muted hover:bg-surface-hover hover:text-foreground disabled:opacity-40"
                        >
                          Not me
                        </button>
                      </>
                    ) : (
                      <>
                        <span className={cn("text-sm", st.state === "confirmed" ? "font-medium text-sg-ok" : "text-muted")}>
                          {st.state === "confirmed" ? "Confirmed" : "Not you, back to unclaimed"}
                        </span>
                        {st.state === "refuted" && !st.handed && (
                          <button type="button" disabled={disabled || st.busy} onClick={() => setNaming(naming === m.id ? null : m.id)} className="h-11 rounded-lg border border-border-default px-3 text-sm text-foreground hover:bg-surface-hover disabled:opacity-40">
                            Name who it is
                          </button>
                        )}
                        {st.handed && (
                          <span className="text-sm text-foreground">
                            {st.handed.kind === "sent" ? `Sent on to ${st.handed.name}` : `${st.handed.name} is already on this one`}
                          </span>
                        )}
                        <button type="button" disabled={disabled || st.busy} onClick={() => act(m.id, "undo")} className="h-11 px-2 text-sm text-accent-strong underline-offset-2 hover:underline disabled:opacity-40">
                          Undo
                        </button>
                      </>
                    )}
                  </div>
                  {naming === m.id && (
                    <div className="mt-2 max-w-sm">
                      <p className="mb-1.5 text-xs text-muted">Pick a rider already on Linestry. This is optional.</p>
                      <SearchPicker
                        items={people}
                        selected={[]}
                        single
                        onToggle={(pid) => void nameWho(m.id, pid)}
                        getLabel={(p) => p.label}
                        placeholder="Search riders"
                        loading={!catalogLoaded}
                      />
                    </div>
                  )}
                  {st.error && <p className="mt-1.5 text-xs text-sg-bad" role="alert">{st.error}</p>}
                </li>
                )
              })}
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
