"use client"

// Header guests for an episode (event_guests), on their own. StackCurateModal can
// also mark guests, but saving there rewrites the featured set too. Editor-gated
// by the caller and by PUT /api/events/[id]/guests.

import { useEffect, useMemo, useState } from "react"
import { useLineageStore } from "@/store/lineage-store"

// Mirrors MAX_GUESTS in the guests route.
const MAX_GUESTS = 12
const MAX_RESULTS = 20

export function EpisodeGuestsModal({
  episodeId, knownNames, onClose, onSaved,
}: {
  episodeId: string
  /** Names for guests already on the episode, in case the catalog lacks one. */
  knownNames: Record<string, string>
  onClose: () => void
  onSaved: () => void
}) {
  const { catalog, addToast } = useLineageStore()
  // null until loaded: PUT replaces the whole list, so saving an unloaded list
  // would wipe the existing guests.
  const [ids, setIds] = useState<string[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [query, setQuery] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/events/${episodeId}/guests`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("load failed"))))
      .then((d) => { if (!cancelled) setIds(Array.isArray(d?.person_ids) ? d.person_ids : []) })
      .catch(() => { if (!cancelled) setLoadFailed(true) })
    return () => { cancelled = true }
  }, [episodeId])

  const nameById = useMemo(() => new Map(catalog.people.map((p) => [p.id, p.display_name])), [catalog.people])
  const nameFor = (id: string) => nameById.get(id) ?? knownNames[id] ?? "Unknown rider"

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (q.length < 2 || !ids) return []
    return catalog.people
      .filter((p) => p.display_name?.toLowerCase().includes(q) && !ids.includes(p.id))
      .slice(0, MAX_RESULTS)
  }, [query, catalog.people, ids])

  function add(id: string) {
    setIds((prev) => (!prev || prev.includes(id) || prev.length >= MAX_GUESTS ? prev : [...prev, id]))
    setQuery("")
  }

  async function save() {
    if (!ids) return
    setSaving(true)
    try {
      const res = await fetch(`/api/events/${episodeId}/guests`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ person_ids: ids }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        addToast(d?.error ?? "Could not save the guests.", "error")
        return
      }
      addToast("Guests saved.")
      onSaved()
      onClose()
    } catch {
      addToast("Could not save the guests.", "error")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 overflow-y-auto" onClick={() => { if (!saving) onClose() }}>
      <div role="dialog" aria-label="Edit guests" className="bg-background border border-border-default rounded-2xl w-full max-w-md my-8 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-border-default">
          <h2 className="text-lg font-semibold text-foreground">Edit guests</h2>
          <button onClick={onClose} disabled={saving} aria-label="Close" className="text-muted hover:text-foreground text-xl leading-none">×</button>
        </div>
        <div className="p-5 space-y-4">
          {loadFailed ? (
            <p className="text-sm text-red-600">Could not load the current guests. Close this and try again.</p>
          ) : !ids ? (
            <p className="text-sm text-muted">Loading…</p>
          ) : (
            <>
              {ids.length === 0 ? (
                <p className="text-sm text-muted">No guests yet. Search for a rider to add one.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {ids.map((id) => (
                    <span key={id} className="inline-flex items-center gap-1.5 text-xs rounded-full border border-violet-500/30 bg-violet-500/10 text-foreground px-2.5 py-1">
                      {nameFor(id)}
                      <button onClick={() => setIds(ids.filter((x) => x !== id))} aria-label={`Remove ${nameFor(id)}`} className="text-muted hover:text-foreground">×</button>
                    </span>
                  ))}
                </div>
              )}
              {ids.length < MAX_GUESTS ? (
                <div>
                  <input
                    value={query} onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search riders…" aria-label="Search riders" autoFocus
                    className="w-full bg-surface border border-border-default rounded-lg px-3 py-2 text-sm text-foreground placeholder-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                  {results.length > 0 && (
                    <div className="mt-2 space-y-1 max-h-56 overflow-y-auto">
                      {results.map((p) => (
                        <button key={p.id} onClick={() => add(p.id)}
                          className="w-full text-left rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-foreground hover:bg-surface-hover transition-colors">
                          {p.display_name}
                        </button>
                      ))}
                    </div>
                  )}
                  {query.trim().length >= 2 && results.length === 0 && (
                    <p className="mt-2 text-xs text-muted">No other riders match. Add the rider to the catalog first.</p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted">An episode can have up to {MAX_GUESTS} guests.</p>
              )}
            </>
          )}
        </div>
        <div className="flex justify-end gap-2 px-5 py-4 border-t border-border-default">
          <button onClick={onClose} disabled={saving} className="text-sm px-3 py-1.5 rounded-lg text-muted hover:text-foreground">Cancel</button>
          <button onClick={save} disabled={!ids || saving}
            className="text-sm px-4 py-1.5 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-50 transition-colors">
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  )
}
