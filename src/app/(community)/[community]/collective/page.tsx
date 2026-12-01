// The Collective (linestry-ops briefs/collective-constellation-brief-v1.md).
//
// Opens on the constellation: every connected public story, from any source,
// on the same engine as the FNRad Archive. The year-by-year graph is the second
// lens, at ?lens=timeline. The drawing sits on a dark stage in both themes (D3);
// the nav and the controls above it follow the member's theme.

import type { Metadata } from "next"
import Link from "next/link"
import { CollectiveTimeline } from "@/components/collective/collective-timeline"
import { SourceChips } from "@/components/collective/source-chips"
import { ArchiveBrowse } from "@/components/fnrad/archive-browse"
import { ArchiveExplorer } from "@/components/fnrad/archive-explorer"
import { Nav } from "@/components/ui/nav"
import { readStoryGraphIndex } from "@/lib/collective-graph"
import { collectiveHref } from "@/lib/graph-surface"
import type { SurfaceRef } from "@/lib/graph-surface"
import { collectiveScaleLine, findFocus, parseSelection } from "@/lib/story-graph-shared"
import { cn } from "@/lib/utils"

type Props = {
  params: Promise<{ community: string }>
  searchParams: Promise<Record<"lens" | "source" | "focus" | "view", string | string[] | undefined>>
}

const DEFAULT_TITLE = "The Collective on Linestry"
const DEFAULT_DESCRIPTION = "Every connected story on Linestry: the riders, places, boards and brands, and the stories that link them."

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ community }, { lens, source: rawSource, focus }] = await Promise.all([params, searchParams])
  const basePath = `/${community}/collective`
  const source = parseSelection(rawSource)
  const node = await (async () => {
    if (lens === "timeline" || !focus) return null
    const { index } = await readStoryGraphIndex(source)
    const i = findFocus(index, focus)
    return i == null ? null : index.nodes[i]
  })()
  const title = node ? `${node[2]} in the Collective on Linestry` : DEFAULT_TITLE
  const description = node
    ? `${node[5].toLocaleString("en-US")} ${node[5] === 1 ? "story names" : "stories name"} ${node[2]}. See who and what they connect to.`
    : DEFAULT_DESCRIPTION
  const url = collectiveHref(basePath, node ? { source, type: node[0], id: node[1] } : {})
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", url, siteName: "Linestry", title, description },
    twitter: { card: "summary", title, description },
  }
}

export default async function CollectivePage({ params, searchParams }: Props) {
  const [{ community }, query] = await Promise.all([params, searchParams])
  const basePath = `/${community}/collective`
  const timeline = query.lens === "timeline"
  const source = parseSelection(query.source)

  const lens = (active: boolean, href: string, label: string) => (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-md px-4 py-1.5 text-sm font-semibold transition-colors",
        active ? "bg-background text-foreground shadow-sm" : "text-muted hover:text-foreground",
      )}
    >
      {label}
    </Link>
  )
  const toggle = (
    <nav className="inline-flex gap-1 rounded-lg border border-border-default bg-surface p-1" aria-label="Collective lens">
      {lens(!timeline, basePath, "Constellation")}
      {lens(timeline, `${basePath}?lens=timeline`, "Timeline")}
    </nav>
  )

  if (timeline) {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <Nav />
        <div className="mx-auto max-w-3xl px-4 pt-6">{toggle}</div>
        <CollectiveTimeline />
      </div>
    )
  }

  const { index, failed } = await readStoryGraphIndex(source)
  const initialFocus = findFocus(index, query.focus)
  const initialView = query.view === "path" && initialFocus != null ? "path" : query.view === "retold" ? "retold" : "sky"
  const surface: SurfaceRef = { kind: "collective", basePath, source }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <Nav />
      <div className="mx-auto w-full max-w-6xl px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-extrabold tracking-tight" style={{ fontFamily: "var(--font-display)" }}>
            The Collective
          </h1>
          {toggle}
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <SourceChips basePath={basePath} source={source} />
          {index.nodes.length > 0 && <p className="text-xs text-muted">{collectiveScaleLine(index.totals)}</p>}
        </div>
      </div>
      <div className="dark w-full flex-1" style={{ background: "#1C1917" }}>
        <section className="mx-auto max-w-6xl px-4 py-6 sm:py-8" aria-label="Explore the Collective">
          {failed ? (
            <p className="text-sm text-white/60">The Collective did not load. Try again in a moment.</p>
          ) : (
            // Keyed on the URL so a browse-list link or a source chip starts fresh on that node.
            <ArchiveExplorer
              key={`${source}:${initialFocus ?? "none"}:${initialView}`}
              surface={surface}
              index={index}
              initialFocus={initialFocus}
              initialView={initialView}
              browse={index.nodes.length > 0 ? <ArchiveBrowse surface={surface} index={index} /> : null}
            />
          )}
        </section>
      </div>
    </div>
  )
}
