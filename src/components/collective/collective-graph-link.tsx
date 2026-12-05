"use client"

// A rider's own graph in the Collective: one card that opens the constellation of
// every connected public story that names them (FNRad, member stories, videos).
// The Path is reached from inside the Collective (the explorer's Path tab). Asks GET /api/collective/summary
// whether the node is in the Collective and renders nothing at all when it is
// not, while loading, or on any failure, so a page reads as before otherwise.

import { useEffect, useState } from "react"
import { CommunityLink } from "@/components/ui/community-link"
import { BrandMark } from "@/components/ui/brand-mark"
import { trackEvent } from "@/lib/analytics"
import { collectiveHref } from "@/lib/graph-surface"
import { GRAPH_TYPES } from "@/lib/story-graph-shared"
import type { GraphSourceKey, GraphType } from "@/lib/story-graph-shared"

type Summary =
  | { inCollective: true; stories: number; sources: Record<GraphSourceKey, number> }
  | { inCollective: false }

const f = (n: number) => n.toLocaleString("en-US")

function sourceLine(sources: Record<GraphSourceKey, number>, isOwner: boolean): string {
  const parts: string[] = []
  if (sources.fnrad) parts.push(`${f(sources.fnrad)} from FNRad`)
  if (sources.members) parts.push(`${f(sources.members)} ${isOwner ? "from members, you included" : "from members"}`)
  if (sources.videos) parts.push(`${f(sources.videos)} from videos`)
  return parts.join(" · ")
}

export function CollectiveGraphLink({
  type = "person",
  id,
  name,
  isOwner = false,
  className,
}: {
  type?: GraphType
  id: string
  name: string
  isOwner?: boolean
  className?: string
}) {
  const [summary, setSummary] = useState<Summary | null>(null)
  useEffect(() => {
    let live = true
    fetch(`/api/collective/summary?focus=${type}:${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? (r.json() as Promise<Summary>) : null))
      .catch(() => null)
      .then((d) => {
        if (live) setSummary(d)
      })
    return () => {
      live = false
    }
  }, [type, id])

  if (!summary?.inCollective) return null
  const t = GRAPH_TYPES.indexOf(type)
  const first = type === "person" ? name.split(/\s+/)[0] || name : name
  const heading = isOwner ? "Your graph across Linestry" : `${first}'s graph across Linestry`
  const counts = `${f(summary.stories)} ${summary.stories === 1 ? "story" : "stories"}`
  const breakdown = sourceLine(summary.sources, isOwner)

  return (
    <div className={className}>
      <CommunityLink
        href={collectiveHref("/collective", { type: t, id })}
        onClick={() => trackEvent("content", "collective_entity_link_clicked", { type, view: "sky", owner: isOwner })}
        className="dark group flex items-center gap-4 rounded-2xl border border-white/10 px-4 py-3.5 transition-colors hover:border-white/25"
        style={{ background: "#1C1917" }}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center">
          <BrandMark size={30} dotColor="#FFFFFF" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-white">{heading}</span>
          <span className="block text-xs text-white/55">
            {counts}
            {breakdown ? `: ${breakdown}` : ""}
          </span>
        </span>
        <span aria-hidden="true" className="text-white/60 transition-transform group-hover:translate-x-0.5">
          &rarr;
        </span>
      </CommunityLink>
    </div>
  )
}
