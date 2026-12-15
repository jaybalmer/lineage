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
import { findCandidates, matchedName, similarity } from "@/lib/story-guide/match"
import { useSenditMirrors, pickVariant } from "@/lib/use-sendit"
import { planTidy, type TidyAction } from "@/lib/story-guide/dedupe"
import { describeChange, hasChange, mergeHistory, planEdit, storyPatchBody, type EditPlan } from "@/lib/story-guide/history"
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
  ready: "bg-emerald-500/15 text-sg-ok",
  saved: "bg-surface-hover text-muted",
  on_timeline: "bg-surface-hover text-muted",
  needs_match: "bg-amber-500/15 text-sg-warn",
  needs_year: "bg-amber-500/15 text-sg-warn",
  note: "bg-surface-hover text-muted",
}

type Result = { ok: true } | { ok: false; error: string }

export function StoryGuideReview({ me }: { me: { id: string; name: string } }) {
  const { catalog, catalogLoaded } = useLineageStore()
  const [items, setItems] = useState<DraftItem[]>([])
  // Part B: their live timeline, so edits to it show as changes (B4).
  const [history, setHistory] = useState<DraftItem[]>([])
  const [existing, setExisting] = useState<ExistingClaim[]>([])
  const [mentions, setMentions] = useState<ArchiveMention[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [results, setResults] = useState<Record<string, Result>>({})
  const [done, setDone] = useState<{ claims: number; stories: number; changes: number; failed: number } | null>(null)
  const [tidyOpen, setTidyOpen] = useState(false)
  const [tidyUndo, setTidyUndo] = useState<{ removed: string[]; renamed: { id: string; name: string; predicate: string | null }[]; added: string[]; relinked: { id: string; links: string[] }[] } | null>(null)

  useEffect(() => {
    let alive = true
    fetch("/api/story-guide/session")
      .then((r) => r.json())
      .then((d: { items?: DraftItem[]; history?: DraftItem[]; existing?: ExistingClaim[]; mentions?: ArchiveMention[]; error?: string }) => {
        if (!alive) return
        if (d.error) setError(d.error)
        setItems((d.items ?? []).filter((i) => i.status !== "removed"))
        setHistory(d.history ?? [])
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
  // Selection is the approve check, shared with the path in the guide and
  // stored on the item: checked there or here stays checked. Not decided yet
  // means ready items start checked.
  const selected = useMemo(
    () => new Set(items.filter((i) => i.approved === true || (i.approved == null && states.get(i.id) === "ready")).map((i) => i.id)),
    [items, states],
  )
  const toggle = (id: string) => patch(id, { approved: !selected.has(id) })

  // Edit rows are not new entries: they lay over the live item they change.
  const live = items.filter((i) => i.status !== "removed" && !i.edit_of)
  const merged = useMemo(() => mergeHistory(history, items), [history, items])
  const timeline = merged.filter((i) => i.status === "live")
  const changes = timeline.filter((i) => hasChange(i) && planEdit(i))
  // A change is applied unless it was unchecked (on the path or here).
  const chosenChanges = changes.filter((i) => i.approved !== false)
  // Tidy duplicates (Jay, Dec 4): drafts repeating something kept, and
  // "Rode with A and B" people split. Draft items only; undoable.
  const tidy = useMemo(() => planTidy(merged, similarity), [merged])
  const runTidy = (plan: TidyAction[]) => {
    const undo = { removed: [] as string[], renamed: [] as { id: string; name: string; predicate: string | null }[], added: [] as string[], relinked: [] as { id: string; links: string[] }[] }
    const fresh: DraftItem[] = []
    for (const a of plan) {
      if (a.type === "remove" || !a.names.length) {
        patch(a.item.id, { status: "removed" })
        undo.removed.push(a.item.id)
        continue
      }
      const [first, ...rest] = a.names
      undo.renamed.push({ id: a.item.id, name: a.item.name, predicate: a.item.predicate })
      patch(a.item.id, { name: first, predicate: "rode_with" })
      for (const n of rest) {
        const it: DraftItem = {
          ...a.item, id: crypto.randomUUID(), name: n, predicate: "rode_with", matched_type: null, matched_id: null, match_confirmed: false,
          links: [], body: null, status: "draft", created_at: new Date().toISOString(), saved_ref: null, edit_of: null,
        }
        fresh.push(it)
        undo.added.push(it.id)
        void fetch("/api/story-guide/items", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: it.id, session_id: it.session_id, kind: "person", name: n, predicate: "rode_with", start_year: it.start_year, end_year: it.end_year, approximate: it.approximate, visibility: it.visibility }),
        })
      }
    }
    // Stories that linked to a removed copy now link to the copy kept.
    const moved = new Map(plan.filter((a): a is Extract<TidyAction, { type: "remove" }> => a.type === "remove").map((a) => [a.item.id, a.keep.id]))
    if (moved.size) {
      for (const it of items) {
        if (it.status === "removed" || !it.links.some((l) => moved.has(l))) continue
        const links = [...new Set(it.links.map((l) => moved.get(l) ?? l))].filter((l) => l !== it.id)
        undo.relinked.push({ id: it.id, links: it.links })
        patch(it.id, { links })
      }
    }
    if (fresh.length) setItems((xs) => [...xs, ...fresh])
    setTidyUndo(undo)
    setTidyOpen(false)
  }
  const undoTidy = () => {
    if (!tidyUndo) return
    for (const id of tidyUndo.removed) patch(id, { status: "draft" })
    for (const r of tidyUndo.renamed) patch(r.id, { name: r.name, predicate: r.predicate })
    for (const id of tidyUndo.added) patch(id, { status: "removed" })
    for (const r of tidyUndo.relinked) patch(r.id, { links: r.links })
    setTidyUndo(null)
  }
  const discardChange = (i: DraftItem) => {
    if (i.live?.edit_id) patch(i.live.edit_id, { status: "removed" })
  }
  const count = (s: ItemState) => live.filter((i) => states.get(i.id) === s).length
  const chosen = live.filter((i) => selected.has(i.id) && (states.get(i.id) === "ready" || states.get(i.id) === "on_timeline"))

  async function save() {
    setSaving(true)
    setDone(null)
    const res: Record<string, Result> = {}
    let claims = 0
    let stories = 0
    let failed = 0
    let changed = 0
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
      const plan = planStory(story, [...timeline, ...live], me.id)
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
    // Changes to live items: PATCH the existing row, never a second insert (B4).
    for (const item of chosenChanges) {
      const plan = planEdit(item)
      const editId = item.live?.edit_id
      if (!plan || !editId) continue
      const r = await applyEdit(plan)
      if (r.ok) {
        changed++
        res[item.id] = { ok: true }
        patch(editId, { status: "saved", saved_ref: r.ref })
        // The timeline now has the new values: make them the "before".
        setHistory((hs) => hs.map((h) => (h.id === item.id && h.live ? {
          ...h, name: item.name, start_year: item.start_year, end_year: item.end_year, approximate: item.approximate, body: item.body, match_confirmed: item.match_confirmed,
          live: { ...h.live, confirmed: h.live.confirmed || item.match_confirmed, before: { name: item.name, start_year: item.start_year, end_year: item.end_year, approximate: item.approximate, body: item.body, match_confirmed: item.match_confirmed } },
        } : h)))
      } else {
        failed++
        res[item.id] = { ok: false, error: r.error }
      }
    }
    setResults(res)
    setDone({ claims, stories, changes: changed, failed })
    setSaving(false)
  }

  if (loading) return <p className="py-16 text-center text-sm text-muted">Loading your draft…</p>
  if (error) return <p className="py-16 text-center text-sm text-sg-bad">{error}</p>

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-border-default bg-surface p-4">
        <p className="text-sm text-foreground">
          Nothing from the Story Guide is on your timeline until you save it here. Check each item, fix anything it got wrong, then save.
        </p>
        <p className="mt-2 text-xs text-muted">
          {count("ready")} ready · {count("on_timeline")} already on your timeline · {count("needs_match")} need a match · {count("needs_year")} stories need a year
          {count("saved") ? ` · ${count("saved")} saved` : ""}
          {changes.length ? ` · ${changes.length} ${changes.length === 1 ? "change" : "changes"} to your timeline` : ""}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              for (const i of live) if (states.get(i.id) === "ready" && !selected.has(i.id)) patch(i.id, { approved: true })
            }}
            className="rounded-lg border border-border-default px-3 py-1.5 text-xs text-foreground hover:bg-surface-hover"
          >
            Approve all ready
          </button>
          <button type="button" onClick={() => {
            for (const i of live) if (selected.has(i.id)) patch(i.id, { approved: false })
          }} className="rounded-lg border border-border-default px-3 py-1.5 text-xs text-muted hover:bg-surface-hover">
            Clear
          </button>
          {tidy.length > 0 && (
            <button type="button" onClick={() => setTidyOpen((o) => !o)} className="rounded-lg border border-amber-400/40 px-3 py-1.5 text-xs text-sg-warn hover:bg-amber-400/10">
              Tidy duplicates ({tidy.length})
            </button>
          )}
          <button
            type="button"
            disabled={saving || !(chosen.length + chosenChanges.length)}
            onClick={() => void save()}
            className="ml-auto rounded-lg bg-[#2563EB] px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
          >
            {saving ? "Saving…" : `Save ${chosen.length + chosenChanges.length} to my timeline`}
          </button>
        </div>
        {done && (
          <p className={cn("mt-3 text-sm", done.failed ? "text-sg-warn" : "text-sg-ok")}>
            Saved {done.claims} {done.claims === 1 ? "timeline entry" : "timeline entries"} and {done.stories} {done.stories === 1 ? "story" : "stories"}
            {done.changes ? `, and updated ${done.changes} already on your timeline` : ""}.
            {done.failed ? ` ${done.failed} did not save; see the notes below.` : ""}{" "}
            <Link href="/me/timeline" className="underline">
              View your timeline
            </Link>
          </p>
        )}
      </div>

      {tidyOpen && tidy.length > 0 && (
        <div className="rounded-2xl border border-amber-400/30 bg-surface p-4">
          <p className="text-sm text-foreground">These look like repeats. Tidying takes them out of your draft; nothing on your timeline changes, and you can undo it.</p>
          <ul className="mt-3 space-y-1.5 text-xs text-foreground">
            {tidy.map((a) => (
              <li key={a.item.id}>
                {a.type === "remove" ? (
                  <>
                    Remove <span className="text-foreground">&ldquo;{a.item.name}&rdquo;</span>
                    {a.item.start_year ? ` (${a.item.start_year})` : ""}: same as <span className="text-foreground">&ldquo;{a.keep.name}&rdquo;</span>
                    <span className="text-muted">{a.keep.status === "live" ? ", already on your timeline" : a.keep.status === "saved" ? ", already saved" : ", in your draft"}</span>
                  </>
                ) : a.names.length ? (
                  <>
                    Split <span className="text-foreground">&ldquo;{a.item.name}&rdquo;</span> into {a.names.join(", ")}
                    {a.existing.length ? <span className="text-muted"> ({a.existing.join(", ")} already there)</span> : null}
                  </>
                ) : (
                  <>
                    Remove <span className="text-foreground">&ldquo;{a.item.name}&rdquo;</span>: {a.existing.join(", ")} already there
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => runTidy(tidy)} className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-semibold text-[#161413] hover:bg-amber-300">
              Tidy {tidy.length} {tidy.length === 1 ? "item" : "items"}
            </button>
            <button type="button" onClick={() => setTidyOpen(false)} className="rounded-lg px-3 py-1.5 text-xs text-muted hover:bg-surface-hover">
              Not now
            </button>
          </div>
        </div>
      )}
      {tidyUndo && (
        <p className="text-xs text-muted">
          Tidied your draft.{" "}
          <button type="button" onClick={undoTidy} className="underline hover:text-foreground">
            Undo
          </button>
        </p>
      )}

      {changes.length > 0 && (
        <section>
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">Changes to your timeline</h2>
          <div className="divide-y divide-border-default overflow-hidden rounded-2xl border border-border-default bg-surface">
            {changes.map((i) => (
              <div key={i.id} className="flex gap-3 px-4 py-3">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 accent-[#3B82F6]"
                  checked={i.approved !== false}
                  onChange={() => {
                    if (i.live?.edit_id) patch(i.live.edit_id, { approved: i.approved === false })
                  }}
                  aria-label={`Apply the change to ${i.name}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(i.kind) }} />
                    <span className="font-semibold text-foreground">{i.live?.before.name ?? i.name}</span>
                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent-strong">
                      {i.live?.source === "tag" ? "Confirm" : "Change"}
                    </span>
                    {i.predicate && <span className="text-[11px] text-muted">{PREDICATE_LABELS[i.predicate as Predicate] ?? i.predicate}</span>}
                    <button type="button" onClick={() => discardChange(i)} className="ml-auto text-xs text-muted hover:opacity-80">
                      Discard
                    </button>
                  </div>
                  <ul className="mt-1 space-y-0.5 text-xs text-muted">
                    {describeChange(i).map((d) => <li key={d}>{d}</li>)}
                  </ul>
                  <p className="mt-1 text-[11px] text-muted">
                    {i.live?.source === "tag" ? "Approves the tag someone else added. Nothing new is created." : "Updates the entry already on your timeline. Nothing new is created."}
                  </p>
                  {results[i.id] && !results[i.id].ok && <p className="mt-1 text-xs text-sg-bad">{(results[i.id] as { error: string }).error}</p>}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {SECTIONS.map((s) => {
        const rows = live.filter((i) => s.kinds.includes(i.kind)).sort((a, b) => (a.start_year ?? 9999) - (b.start_year ?? 9999) || a.name.localeCompare(b.name))
        if (!rows.length) return null
        return (
          <section key={s.label}>
            <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">{s.label}</h2>
            <div className="divide-y divide-border-default overflow-hidden rounded-2xl border border-border-default bg-surface">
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
      {!live.length && !changes.length && <p className="py-10 text-center text-sm text-muted">Your draft is empty. Start a session to build it.</p>}
      {mentions.length > 0 && <ArchiveMentions mentions={mentions} />}
    </div>
  )
}

/** Send one approved change to a live item through the existing edit routes. */
async function applyEdit(plan: EditPlan): Promise<{ ok: true; ref: string } | { ok: false; error: string }> {
  const fail = async (r: Response) => ({ ok: false as const, error: ((await r.json().catch(() => ({}))) as { error?: string }).error ?? `Save failed (${r.status})` })
  if (plan.kind === "claim") {
    const r = await fetch(`/api/claims/${encodeURIComponent(plan.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(plan.body) })
    return r.ok ? { ok: true, ref: plan.id } : fail(r)
  }
  if (plan.kind === "confirm") {
    const r = await fetch(`/api/me/tags/${plan.tag_event_id}/decide`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "approve" }) })
    return r.ok ? { ok: true, ref: plan.tag_event_id } : fail(r)
  }
  // PATCH /api/stories replaces links and photos with what it is sent, so read
  // the story as it is now and send everything back with only the change.
  const g = await fetch(`/api/stories?id=${encodeURIComponent(plan.id)}`, { cache: "no-store" })
  const rows = (await g.json().catch(() => [])) as Record<string, unknown>[]
  const story = Array.isArray(rows) ? rows[0] : null
  if (!g.ok || !story) return { ok: false, error: "Could not read the story to update it." }
  const r = await fetch("/api/stories", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(storyPatchBody(story, plan.changes)) })
  return r.ok ? { ok: true, ref: plan.id } : fail(r)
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
  // Send It DB Part C (C5): the graphic picked in the tray, by name.
  const { mirrors } = useSenditMirrors(item.kind === "board" && item.senditdb_variant_key ? [item.senditdb_id] : [])
  const graphic = item.kind === "board" ? pickVariant(mirrors.get(item.senditdb_id ?? -1), item.senditdb_variant_key) : null
  const dropped = story ? planStory(item, all, meId).dropped : []
  const predicate = item.predicate ?? DEFAULT_PREDICATE[item.kind]
  const yearInput = "w-16 rounded-md border border-border-default bg-surface-2 px-1.5 py-1 text-xs text-foreground focus:border-[#3B82F6]/60 focus:outline-none disabled:opacity-50"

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
          <span className="font-semibold text-foreground">{item.name}</span>
          <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold", STATE_TONE[state])}>{STATE_LABEL[state]}</span>
          {story && !hasMedia(item) && !saved && <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] text-muted">add a photo</span>}
          {!saved && (
            <button type="button" onClick={() => onPatch({ status: "removed" })} className="ml-auto text-xs text-muted hover:opacity-80">
              Remove
            </button>
          )}
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted">
          {!story && (
            <span>
              {match ? (
                <>
                  Linked to <span className="text-foreground">{match}</span>
                  {graphic && <span className="text-foreground"> · {graphic.name}</span>}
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
            {item.approximate && item.start_year ? <span className="text-muted">about</span> : null}
          </label>
          {!story && PREDICATE_CHOICES[item.kind] && PREDICATE_CHOICES[item.kind].length > 1 && (
            <select
              value={predicate}
              disabled={saved}
              onChange={(e) => onPatch({ predicate: e.target.value })}
              className="rounded-md border border-border-default bg-surface-2 px-1.5 py-1 text-xs text-foreground"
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
            className="rounded-md border border-border-default bg-surface-2 px-1.5 py-1 text-xs text-foreground"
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

        {story && item.body && <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-muted">{item.body}</p>}
        {story && dropped.length > 0 && !saved && (
          <p className="mt-1 text-[11px] text-sg-warn">Links to {dropped.join(", ")} will be left off until {dropped.length > 1 ? "they are" : "it is"} matched.</p>
        )}
        {state === "needs_year" && <p className="mt-1 text-[11px] text-sg-warn">Stories need at least a year to save. It stays in your draft until then.</p>}
        {state === "on_timeline" && <p className="mt-1 text-[11px] text-muted">You already have this on your timeline. Tick it only if this is a separate entry.</p>}
        {state === "needs_match" && !saved && catalog && <FindMatch item={item} catalog={catalog} onPick={(type, id) => onPatch({ matched_type: type, matched_id: id, match_confirmed: true })} onRename={(name) => onPatch({ name })} />}
        {story && !saved && <StoryMedia item={item} meId={meId} onPatch={onPatch} />}
        {result && !result.ok && <p className="mt-1 text-xs text-sg-bad">{result.error}</p>}
      </div>
    </div>
  )
}

function FindMatch({ item, catalog, onPick, onRename }: { item: DraftItem; catalog: Catalog; onPick: (type: MatchType, id: string) => void; onRename: (name: string) => void }) {
  const type = item.kind as MatchType
  const [q, setQ] = useState(item.name.replace(/\([^)]*\)/g, "").trim())
  const candidates = useMemo(() => (q.trim().length >= 2 ? findCandidates(catalog, type, q, 5) : []), [catalog, type, q])
  return (
    <div className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-2">
      <p className="text-[11px] text-muted">Fix the spelling or find it in the catalog, or leave it in your draft for now. Nothing new is created here.</p>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        className="mt-1.5 w-full rounded-md border border-border-default bg-surface-2 px-2 py-1 text-xs text-foreground focus:outline-none"
        aria-label="Search the catalog"
      />
      {candidates.length > 0 ? (
        <ul className="mt-1.5 space-y-1">
          {candidates.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onPick(type, c.id)} className="w-full rounded-md px-2 py-1 text-left text-xs hover:bg-surface-hover">
                <span className="text-foreground">{c.name}</span> <span className="text-muted">{c.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1.5 text-[11px] text-muted">{q.trim().length >= 2 ? "No catalog match. It stays in your draft as a catalog gap." : ""}</p>
      )}
      {q.trim().length >= 2 && q.trim() !== item.name && (
        <button type="button" onClick={() => onRename(q.trim())} className="mt-1.5 text-[11px] text-accent-strong hover:underline">
          Use &ldquo;{q.trim()}&rdquo; as the spelling
        </button>
      )}
    </div>
  )
}

