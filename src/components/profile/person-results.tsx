"use client"

import { useEffect, useMemo, useState } from "react"
import { CommunityLink } from "@/components/ui/community-link"
import { entityHref } from "@/lib/entity-links"
import { supabase } from "@/lib/supabase"
import { useLineageStore } from "@/store/lineage-store"
import type { EventResult } from "@/types"

type PersonResult = Pick<
  EventResult,
  "id" | "event_id" | "discipline" | "division_label" | "event_name" | "place"
>

const PLACE_MEDAL: Record<number, string> = { 1: "🥇", 2: "🥈", 3: "🥉" }
const COLLAPSED = 6

/** "big-air" to "Big air". */
function disciplineLabel(d: string): string {
  const s = d.replace(/-/g, " ").trim()
  return s ? s[0].toUpperCase() + s.slice(1) : "Result"
}

/** Contest results linked to this person. Public read, no claim and no tag event behind it. */
export function usePersonResults(personId: string | null): PersonResult[] {
  const [loaded, setLoaded] = useState<{ id: string; rows: PersonResult[] } | null>(null)
  useEffect(() => {
    if (!personId) return
    let live = true
    supabase
      .from("event_results")
      .select("id, event_id, discipline, division_label, event_name, place")
      .eq("person_id", personId)
      .order("place", { ascending: true })
      .then(({ data }) => { if (live) setLoaded({ id: personId, rows: (data ?? []) as PersonResult[] }) })
    return () => { live = false }
  }, [personId])
  // Rows for another rider are stale: the fetch for this one is still in flight.
  return loaded && loaded.id === personId ? loaded.rows : []
}

/** Read-only results section for a person page. Renders nothing when empty. */
export function PersonResults({ results, className = "" }: { results: PersonResult[]; className?: string }) {
  const catalog = useLineageStore((s) => s.catalog)
  const [expanded, setExpanded] = useState(false)

  const rows = useMemo(() => {
    const events = new Map(catalog.events.map((e) => [e.id, e]))
    return results
      .map((r) => ({ ...r, event: events.get(r.event_id) }))
      .sort((a, b) => (b.event?.year ?? 0) - (a.event?.year ?? 0) || a.place - b.place)
  }, [results, catalog.events])

  if (rows.length === 0) return null
  const shown = expanded ? rows : rows.slice(0, COLLAPSED)

  return (
    <section className={className}>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs font-semibold text-muted uppercase tracking-widest">Results</h2>
        <span className="text-[10px] text-muted">{rows.length} result{rows.length !== 1 ? "s" : ""}</span>
      </div>
      <div className="bg-surface border border-border-default rounded-xl divide-y divide-border-default overflow-hidden">
        {shown.map((r) => {
          const name = r.event?.name ?? "Event"
          // Most edition names already carry their year.
          const year = r.event?.year && !name.includes(String(r.event.year)) ? String(r.event.year) : null
          const detail = [disciplineLabel(r.discipline), r.division_label ?? r.event_name].filter(Boolean).join(" · ")
          return (
            <CommunityLink
              key={r.id}
              href={entityHref(r.event_id, "event", catalog)}
              className="flex items-center gap-3 px-3 py-2 hover:bg-surface-hover transition-colors"
            >
              <span className="w-7 shrink-0 text-center text-sm">
                {PLACE_MEDAL[r.place] ?? <span className="text-muted">{r.place}</span>}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm text-foreground truncate">{name}</span>
                <span className="block text-xs text-muted truncate">{detail}</span>
              </span>
              {year && <span className="shrink-0 text-xs text-muted tabular-nums">{year}</span>}
            </CommunityLink>
          )
        })}
      </div>
      {rows.length > COLLAPSED && (
        <button
          onClick={() => setExpanded((v) => !v)}
          className="mt-2 text-xs text-muted hover:text-foreground transition-colors"
        >
          {expanded ? "Show fewer" : `Show all ${rows.length} results`}
        </button>
      )}
    </section>
  )
}
