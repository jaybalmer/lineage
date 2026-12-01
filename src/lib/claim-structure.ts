// Claims as the Path's structure (linestry-ops briefs/collective-constellation-brief-v1.md,
// Phase 2). Server only, Collective only: claimed years for one node, drawn
// behind its stories. Claims never add a star, a line or a story count (S2).
//
// Reads claims_public (PB-009), public rows only, never the base table. Not
// cached here: the endpoint's five CDN minutes are the only staleness, so a
// claim made private or deleted does not linger.

import { getServiceClient } from "@/lib/auth"
import { mentionHref } from "@/lib/mention-links"
import { ID_CHUNK, PAGE, chunks, nameOf, resolveNames } from "@/lib/story-graph"
import { CLAIM_POINTS, CLAIM_SPANS, GRAPH_TYPES, emptyStructure } from "@/lib/story-graph-shared"
import type { GraphStructure, GraphType } from "@/lib/story-graph-shared"

type ClaimRow = {
  subject_id: string
  subject_type: string
  predicate: string
  object_id: string
  object_type: string
  start_date: string | null
  end_date: string | null
  approximate: boolean | null
}

const year = (d: string | null) => {
  const y = d ? Number(d.slice(0, 4)) : NaN
  return Number.isInteger(y) ? y : null
}

export async function readClaimStructure(type: GraphType, id: string): Promise<GraphStructure> {
  const db = getServiceClient()
  const side = async (which: "subject" | "object"): Promise<ClaimRow[]> => {
    const out: ClaimRow[] = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db
        .from("claims_public")
        .select("subject_id, subject_type, predicate, object_id, object_type, start_date, end_date, approximate")
        .eq(`${which}_id`, id)
        .eq(`${which}_type`, type)
        .eq("visibility", "public")
        .in("predicate", [...CLAIM_SPANS, ...CLAIM_POINTS])
        .not("start_date", "is", null) // an undated claim has nowhere to sit
        .order("id")
        .range(from, from + PAGE - 1)
      if (error) throw new Error(`claims (${which}): ${error.message}`)
      const rows = (data ?? []) as ClaimRow[]
      out.push(...rows)
      if (rows.length < PAGE) return out
    }
  }
  const [asSubject, asObject] = await Promise.all([side("subject"), side("object")])

  const others = [
    ...asSubject.map((c) => ({ c, type: c.object_type, id: c.object_id })),
    ...asObject.map((c) => ({ c, type: c.subject_type, id: c.subject_id })),
  ].filter((o): o is { c: ClaimRow; type: GraphType; id: string } => (GRAPH_TYPES as readonly string[]).includes(o.type) && !(o.type === type && o.id === id))
  if (!others.length) return emptyStructure()

  const ids = Object.fromEntries(GRAPH_TYPES.map((t) => [t, [...new Set(others.filter((o) => o.type === t).map((o) => o.id))]])) as Record<GraphType, string[]>
  const archived = async () => {
    const gone = new Set<string>()
    const people = type === "person" ? [id, ...ids.person] : ids.person
    await Promise.all(
      chunks(people, ID_CHUNK).map(async (part) => {
        const { data, error } = await db.from("profiles").select("id").in("id", part).eq("is_archived", true)
        if (error) throw new Error(`archived: ${error.message}`)
        for (const r of (data ?? []) as { id: string }[]) gone.add(r.id)
      }),
    )
    return gone
  }
  const [entities, gone] = await Promise.all([resolveNames(db, ids), archived()])
  if (type === "person" && gone.has(id)) return emptyStructure()

  const out = emptyStructure()
  const seen = new Set<string>()
  for (const { c, type: t, id: other } of others) {
    const name = nameOf(t, other, entities)
    const a = year(c.start_date)
    if (!name || a == null || (t === "person" && gone.has(other))) continue
    const point = (CLAIM_POINTS as readonly string[]).includes(c.predicate)
    // No end date means the start year alone, as everywhere else on the site
    // (BUG-033): most rode_at claims are one season, not "until now".
    const b = point ? a : Math.max(a, year(c.end_date) ?? a)
    const key = `${GRAPH_TYPES.indexOf(t)}:${other}`
    const dedupe = `${key}|${c.predicate}|${a}|${b}|${!!c.approximate}`
    if (seen.has(dedupe)) continue
    seen.add(dedupe)
    out.nodes[key] = { name, href: mentionHref(t, other, entities) }
    out.marks.push([key, c.predicate, a, b, !!c.approximate])
  }
  return out
}
