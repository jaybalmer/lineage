"use client"

// Story Guide Phase 2: review and save (features/story-guide-prototype-brief-v1.md).
// One screen, grouped by type, with approve all, edit and remove. Approving
// writes through the existing live routes (POST /api/claims, POST /api/stories)
// so tag_event pairing, token awards and the constellation invalidation run as
// they do for hand-entered items. Undated stories stay in the draft (D7);
// unmatched names are listed to resolve or skip, never created silently (D12).

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useLineageStore } from "@/store/lineage-store"
import { cn, PREDICATE_LABELS } from "@/lib/utils"
import { findCandidates, matchedName } from "@/lib/story-guide/match"
import { DEFAULT_PREDICATE, PREDICATE_CHOICES, isStoryKind, itemState, planClaims, planStory, type ExistingClaim, type ItemState } from "@/lib/story-guide/save"
import { type DraftItem, type ItemKind, type ItemPatch, type MatchType, type Visibility } from "@/lib/story-guide/types"
import type { ArchiveMention } from "@/lib/story-guide/server"
import { StoryMedia, hasMedia } from "./story-media"
import { colorOf } from "./session-path"
import { ArchiveMentions } from "./archive-mentions"
import type { Predicate } from "@/types"

const SECTIONS: { label: string; kinds: ItemKind[] }[] = [
  { label: "Places", kinds: ["place"] },
  { label: "People", kinds: ["person"] },
  { label: "Brands and shops", kinds: ["org"] },
  { label: "Events", kinds: ["event"] },
  { label: "Boards", kinds: ["board"] },
  { label: "Stories", kinds: ["story", "now"] },
]

const STATE_LABEL: Record<ItemState, string> = {
  ready: "Ready",
  saved: "Saved",
  on_timeline: "Already on your timeline",
  needs_match: "Needs a match",
  needs_year: "Needs a year",
  note: "Note",
}
const STATE_TONE: Record<ItemState, string> = {
  ready: "bg-emerald-500/15 text-emerald-300",
  saved: "bg-white/10 text-white/60",
  on_timeline: "bg-white/10 text-white/60",
  needs_match: "bg-amber-500/15 text-amber-300",
  needs_year: "bg-amber-500/15 text-amber-300",
  note: "bg-white/10 text-white/60",
}

type Result = { ok: true } | { ok: false; error: string }

export function StoryGuideReview({ me }: { me: { id: string; name: string } }) {
  const { catalog, catalogLoaded } = useLineageStore()
  const [items, setItems] = useState<DraftItem[]>([])
  const [existing, setExisting] = useState<ExistingClaim[]>([])
  const [mentions, setMentions] = useState<ArchiveMention[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [saving, setSaving] = useState(false)
  const [results, setResults] = useState<Record<string, Result>>({})
  const [done, setDone] = useState<{ claims: number; stories: number; failed: number } | null>(null)

  useEffect(() => {
    let alive = true
    fetch("/api/story-guide/session")
      .then((r) => r.json())
      .then((d: { items?: DraftItem[]; existing?: ExistingClaim[]; mentions?: ArchiveMention[]; error?: string }) => {
        if (!alive) return
        if (d.error) setError(d.error)
        setItems((d.items ?? []).filter((i) => i.status !== "removed"))
        setExisting(d.existing ?? [])
        setMentions(d.mentions ?? [])
        setLoading(false)
      })
      .catch(() => alive && (setError("Could not load your draft."), setLoading(false)))
    return () => {
      alive = false
    }
  }, [])

  const patch = useCallback((id: string, p: ItemPatch) => {
    setItems((xs) => xs.map((i) => (i.id === id ? { ...i, ...p } : i)))
    void fetch("/api/story-guide/items", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...p }) })
  }, [])

  const states = useMemo(() => new Map(items.map((i) => [i.id, itemState(i, existing)])), [items, existing])
  // Default selection: everything ready. Kept in state once the person touches it.
  const selected = useMemo(() => picked ?? new Set(items.filter((i) => states.get(i.id) === "ready").map((i) => i.id)), [picked, items, states])
  const toggle = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setPicked(next)
  }

  const live = items.filter((i) => i.status !== "removed")
  const count = (s: ItemState) => live.filter((i) => states.get(i.id) === s).length
  const chosen = live.filter((i) => selected.has(i.id) && (states.get(i.id) === "ready" || states.get(i.id) === "on_timeline"))

  async function save() {
    setSaving(true)
    setDone(null)
    const res: Record<string, Result> = {}
    let claims = 0
    let stories = 0
    let failed = 0
    const markSaved = (its: DraftItem[], ref: string) => {
      for (const i of its) {
        res[i.id] = { ok: true }
        patch(i.id, { status: "saved", saved_ref: ref })
      }
    }
    for (const plan of planClaims(chosen.filter((i) => !isStoryKind(i.kind)), me.id, () => crypto.randomUUID())) {
      const r = await fetch("/api/claims", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(plan.body) })
      const d = (await r.json().catch(() => ({}))) as { updated?: string; error?: string }
      if (r.ok) {
        claims++
        markSaved(plan.items, d.updated ?? (plan.body.id as string))
      } else {
        failed++
        for (const i of plan.items) res[i.id] = { ok: false, error: d.error ?? `Save failed (${r.status})` }
      }
    }
    for (const story of chosen.filter((i) => isStoryKind(i.kind) && i.start_year)) {
      const plan = planStory(story, live, me.id)
      const r = await fetch("/api/stories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(plan.body) })
      const d = (await r.json().catch(() => ({}))) as { id?: string; error?: string }
      if (r.ok && d.id) {
        stories++
        markSaved([story], d.id)
      } else {
        failed++
        res[story.id] = { ok: false, error: d.error ?? `Save failed (${r.status})` }
      }
    }
    setResults(res)
    setPicked(null)
    setDone({ claims, stories, failed })
    setSaving(false)
  }

  if (loading) return <p className="py-16 text-center text-sm text-white/50">Loading your draft…</p>
  if (error) return <p className="py-16 text-center text-sm text-red-300">{error}</p>

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-white/10 bg-[#161413] p-4">
        <p className="text-sm text-white/85">
          Nothing from the Story Guide is on your timeline until you save it here. Check each item, fix anything it got wrong, then save.
        </p>
        <p className="mt-2 text-xs text-white/55">
          {count("ready")} ready · {count("on_timeline")} already on your timeline · {count("needs_match")} need a match · {count("needs_year")} stories need a year
          {count("saved") ? ` · ${count("saved")} saved` : ""}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPicked(new Set(live.filter((i) => states.get(i.id) === "ready").map((i) => i.id)))}
            className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-white/80 hover:bg-white/5"
          >
            Approve all ready
          </button>
          <button type="button" onClick={() => setPicked(new Set())} className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-white/60 hover:bg-white/5">
            Clear
          </button>
          <button
            type="button"
            disabled={saving || !chosen.length}
            onClick={() => void save()}
            className="ml-auto rounded-lg bg-[#3B82F6] px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
          >
            {saving ? "Saving…" : `Save ${chosen.length} to my timeline`}
          </button>
        </div>
        {done && (
          <p className={cn("mt-3 text-sm", done.failed ? "text-amber-300" : "text-emerald-300")}>
            Saved {done.claims} {done.claims === 1 ? "timeline entry" : "timeline entries"} and {done.stories} {done.stories === 1 ? "story" : "stories"}.
            {done.failed ? ` ${done.failed} did not save; see the notes below.` : ""}{" "}
            <Link href="/me/timeline" className="underline">
              View your timeline
            </Link>
          </p>
        )}
      </div>

      {mentions.length > 0 && <ArchiveMentions mentions={mentions} />}

      {SECTIONS.map((s) => {
        const rows = live.filter((i) => s.kinds.includes(i.kind)).sort((a, b) => (a.start_year ?? 9999) - (b.start_year ?? 9999) || a.name.localeCompare(b.name))
        if (!rows.length) return null
        return (
          <section key={s.label}>
            <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-white/45">{s.label}</h2>
            <div className="divide-y divide-white/5 overflow-hidden rounded-2xl border border-white/10 bg-[#161413]">
              {rows.map((i) => (
                <ReviewRow
                  key={i.id}
                  item={i}
                  state={states.get(i.id) ?? "note"}
                  checked={selected.has(i.id)}
                  onToggle={() => toggle(i.id)}
                  onPatch={(p) => patch(i.id, p)}
                  result={results[i.id]}
                  catalog={catalogLoaded ? catalog : null}
                  meId={me.id}
                  all={live}
                />
              ))}
            </div>
          </section>
        )
      })}
      {!live.length && <p className="py-10 text-center text-sm text-white/50">Your draft is empty. Start a session to build it.</p>}
    </div>
  )
}

type Catalog = ReturnType<typeof useLineageStore.getState>["catalog"]

function ReviewRow({ item, state, checked, onToggle, onPatch, result, catalog, meId, all }: {
  item: DraftItem
  state: ItemState
  checked: boolean
  onToggle: () => void
  onPatch: (p: ItemPatch) => void
  result?: Result
  catalog: Catalog | null
  meId: string
  all: DraftItem[]
}) {
  const story = isStoryKind(item.kind)
  const saved = state === "saved"
  const selectable = state === "ready" || state === "on_timeline"
  const match = catalog ? matchedName(catalog, item.matched_type, item.matched_id) : null
  const dropped = story ? planStory(item, all, meId).dropped : []
  const predicate = item.predicate ?? DEFAULT_PREDICATE[item.kind]
  const yearInput = "w-16 rounded-md border border-white/10 bg-black/30 px-1.5 py-1 text-xs text-white focus:border-[#3B82F6]/60 focus:outline-none disabled:opacity-50"

  return (
    <div className={cn("flex gap-3 px-4 py-3", saved && "opacity-60")}>
      <input
        type="checkbox"
        className="mt-1 h-4 w-4 accent-[#3B82F6]"
        checked={checked && selectable}
        disabled={!selectable}
        onChange={onToggle}
        aria-label={`Save ${item.name}`}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(item.kind) }} />
          <span className="font-semibold text-white">{item.name}</span>
          <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold", STATE_TONE[state])}>{STATE_LABEL[state]}</span>
          {story && !hasMedia(item) && !saved && <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-white/50">add a photo</span>}
          {!saved && (
            <button type="button" onClick={() => onPatch({ status: "removed" })} className="ml-auto text-xs text-white/40 hover:text-red-300">
              Remove
            </button>
          )}
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-white/60">
          {!story && (
            <span>
              {match ? (
                <>
                  Linked to <span className="text-white/85">{match}</span>
                </>
              ) : item.matched_id ? (
                "Linked to a catalog entry"
              ) : (
                "Not in the catalog yet"
              )}
            </span>
          )}
          <label className="flex items-center gap-1">
            <span>{item.kind === "board" ? "Rode it" : story ? "Year" : "Years"}</span>
            <input
              className={yearInput}
              inputMode="numeric"
              defaultValue={item.start_year ?? ""}
              disabled={saved}
              placeholder="year"
              aria-label="Start year"
              onBlur={(e) => {
                const v = parseInt(e.target.value, 10)
                const y = v >= 1960 && v <= 2100 ? v : null
                if (y !== item.start_year) onPatch({ start_year: y })
              }}
            />
            {!story && (
              <>
                <span>to</span>
                <input
                  className={yearInput}
                  inputMode="numeric"
                  defaultValue={item.end_year ?? ""}
                  disabled={saved}
                  placeholder="year"
                  aria-label="End year"
                  onBlur={(e) => {
                    const v = parseInt(e.target.value, 10)
                    const y = v >= 1960 && v <= 2100 ? v : null
                    if (y !== item.end_year) onPatch({ end_year: y })
                  }}
                />
              </>
            )}
            {item.approximate && item.start_year ? <span className="text-white/40">about</span> : null}
          </label>
          {!story && PREDICATE_CHOICES[item.kind] && PREDICATE_CHOICES[item.kind].length > 1 && (
            <select
              value={predicate}
              disabled={saved}
              onChange={(e) => onPatch({ predicate: e.target.value })}
              className="rounded-md border border-white/10 bg-black/30 px-1.5 py-1 text-xs text-white"
              aria-label="How you were connected"
            >
              {PREDICATE_CHOICES[item.kind].map((p) => (
                <option key={p} value={p}>
                  {PREDICATE_LABELS[p as Predicate] ?? p}
                </option>
              ))}
            </select>
          )}
          <select
            value={item.visibility}
            disabled={saved}
            onChange={(e) => onPatch({ visibility: e.target.value as Visibility })}
            className="rounded-md border border-white/10 bg-black/30 px-1.5 py-1 text-xs text-white"
            aria-label="Who can see it"
          >
            <option value="public">Public</option>
            <option value="shared">Shared</option>
            <option value="private">Private</option>
          </select>
          {story && (
            <label className="flex items-center gap-1">
              <input type="checkbox" className="accent-[#3B82F6]" checked={item.on_timeline} disabled={saved} onChange={(e) => onPatch({ on_timeline: e.target.checked })} />
              On my timeline
            </label>
          )}
        </div>

        {story && item.body && <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-white/55">{item.body}</p>}
        {story && dropped.length > 0 && !saved && (
          <p className="mt-1 text-[11px] text-amber-300/80">Links to {dropped.join(", ")} will be left off until {dropped.length > 1 ? "they are" : "it is"} matched.</p>
        )}
        {state === "needs_year" && <p className="mt-1 text-[11px] text-amber-300/80">Stories need at least a year to save. It stays in your draft until then.</p>}
        {state === "on_timeline" && <p className="mt-1 text-[11px] text-white/45">You already have this on your timeline. Tick it only if this is a separate entry.</p>}
        {state === "needs_match" && !saved && catalog && <FindMatch item={item} catalog={catalog} onPick={(type, id) => onPatch({ matched_type: type, matched_id: id, match_confirmed: true })} />}
        {story && !saved && <StoryMedia item={item} meId={meId} onPatch={onPatch} />}
        {result && !result.ok && <p className="mt-1 text-xs text-red-300">{result.error}</p>}
      </div>
    </div>
  )
}

function FindMatch({ item, catalog, onPick }: { item: DraftItem; catalog: Catalog; onPick: (type: MatchType, id: string) => void }) {
  const type = item.kind as MatchType
  const [q, setQ] = useState(item.name.replace(/\([^)]*\)/g, "").trim())
  const candidates = useMemo(() => (q.trim().length >= 2 ? findCandidates(catalog, type, q, 5) : []), [catalog, type, q])
  return (
    <div className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-2">
      <p className="text-[11px] text-white/60">Find it in the catalog, or leave it in your draft for now. Nothing new is created here.</p>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        className="mt-1.5 w-full rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-white focus:outline-none"
        aria-label="Search the catalog"
      />
      {candidates.length > 0 ? (
        <ul className="mt-1.5 space-y-1">
          {candidates.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onPick(type, c.id)} className="w-full rounded-md px-2 py-1 text-left text-xs hover:bg-white/5">
                <span className="text-white">{c.name}</span> <span className="text-white/45">{c.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1.5 text-[11px] text-white/40">{q.trim().length >= 2 ? "No catalog match. It stays in your draft as a catalog gap." : ""}</p>
      )}
    </div>
  )
}

