// The browse lists under the drawing: every node by type, as plain links, so the
// graph is crawlable and usable with no script. Each type's top rows are server
// HTML; the rest expand from the index the page already ships.

import Link from "next/link"
import { ArchiveListMore } from "@/components/fnrad/archive-explorer"
import { ENTITY_COLORS } from "@/lib/entity-colors"
import { graphSurface } from "@/lib/graph-surface"
import type { SurfaceRef } from "@/lib/graph-surface"
import { GRAPH_TYPES, TYPE_LABELS } from "@/lib/story-graph-shared"
import type { GraphIndex } from "@/lib/story-graph-shared"

const LIST_TOP = 24
const KIND = ["rider", "place", "brand", "event", "board"] as const

export function ArchiveBrowse({ surface, index }: { surface: SurfaceRef; index: GraphIndex }) {
  return (
    <section className="mt-14" aria-labelledby="browse">
      <h2 id="browse" className="text-xl font-extrabold text-white" style={{ fontFamily: "var(--font-display)" }}>
        {graphSurface(surface).text.browseHeading}
      </h2>
      <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {GRAPH_TYPES.map((_, type) => (
          <TypeList key={type} surface={surface} index={index} type={type} />
        ))}
      </div>
    </section>
  )
}

function TypeList({ surface: surfaceRef, index, type }: { surface: SurfaceRef; index: GraphIndex; type: number }) {
  // Every row opens that node's Path on this page (its entity page is one click on from there).
  const items = index.nodes.filter((n) => n[0] === type)
  if (!items.length) return null
  const surface = graphSurface(surfaceRef)
  return (
    <section className="min-w-0 rounded-2xl border border-white/10 bg-white/5 p-5" aria-labelledby={`list-${type}`}>
      <h3 id={`list-${type}`} className="flex items-center gap-2 text-sm font-bold text-white">
        <span className="h-2 w-2 rounded-full" style={{ background: ENTITY_COLORS[KIND[type]].glow }} />
        {TYPE_LABELS[type]}
        <span className="font-normal text-white/40">{items.length.toLocaleString("en-US")}</span>
      </h3>
      <ul className="mt-2 divide-y divide-white/5">
        {items.slice(0, LIST_TOP).map((n, k) => (
          <li key={`${n[1]}-${k}`}>
            <Link href={surface.nodeHref(n[0], n[1])} className="group flex items-baseline justify-between gap-3 py-1.5 text-sm">
              <span className="min-w-0 truncate text-white/85 group-hover:text-white">{n[2]}</span>
              <span className="shrink-0 text-xs text-white/40">{surface.listCounts(n[4], n[5])}</span>
            </Link>
          </li>
        ))}
      </ul>
      {items.length > LIST_TOP && <ArchiveListMore surface={surfaceRef} index={index} type={type} skip={LIST_TOP} />}
    </section>
  )
}
