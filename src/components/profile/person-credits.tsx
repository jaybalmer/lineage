"use client"

import { useEffect, useMemo, useState } from "react"
import { CommunityLink } from "@/components/ui/community-link"
import { entityHref } from "@/lib/entity-links"
import { supabase } from "@/lib/supabase"
import { creditRoleLabel } from "@/lib/videos"
import { useLineageStore } from "@/store/lineage-store"
import type { EventCredit } from "@/types"

type PersonCredit = Pick<EventCredit, "id" | "event_id" | "role">

/** Video credits linked to this person. Public read, no claim and no tag event behind it. */
export function usePersonCredits(personId: string | null): PersonCredit[] {
  const [loaded, setLoaded] = useState<{ id: string; rows: PersonCredit[] } | null>(null)
  useEffect(() => {
    if (!personId) return
    let live = true
    supabase.from("event_credits").select("id, event_id, role").eq("person_id", personId)
      .then(({ data }) => { if (live) setLoaded({ id: personId, rows: (data ?? []) as PersonCredit[] }) })
    return () => { live = false }
  }, [personId])
  return loaded && loaded.id === personId ? loaded.rows : []
}

/** "Appears in": one row per video. Renders nothing when empty. */
export function PersonCredits({ credits, className = "" }: { credits: PersonCredit[]; className?: string }) {
  const catalog = useLineageStore((s) => s.catalog)
  const rows = useMemo(() => {
    const events = new Map(catalog.events.map((e) => [e.id, e]))
    const byVideo = new Map<string, EventCredit["role"][]>()
    for (const c of credits) byVideo.set(c.event_id, [...(byVideo.get(c.event_id) ?? []), c.role])
    return [...byVideo]
      .map(([id, roles]) => ({ id, event: events.get(id), roles: [...new Set(roles)].map(creditRoleLabel).join(", ") }))
      .sort((a, b) => (b.event?.year ?? 0) - (a.event?.year ?? 0))
  }, [credits, catalog.events])

  if (rows.length === 0) return null
  return (
    <section className={className}>
      <h2 className="text-xs font-semibold text-muted uppercase tracking-widest mb-3">Appears in</h2>
      <div className="bg-surface border border-border-default rounded-xl divide-y divide-border-default overflow-hidden">
        {rows.map((r) => (
          <CommunityLink key={r.id} href={entityHref(r.id, "event", catalog)} className="flex items-center gap-3 px-3 py-2 hover:bg-surface-hover transition-colors">
            <span className="w-7 shrink-0 text-center text-sm" aria-hidden>🎬</span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm text-foreground truncate">{r.event?.name ?? "Video"}</span>
              <span className="block text-xs text-muted truncate">{r.roles}</span>
            </span>
            {r.event?.year && <span className="shrink-0 text-xs text-muted tabular-nums">{r.event.year}</span>}
          </CommunityLink>
        ))}
      </div>
    </section>
  )
}
