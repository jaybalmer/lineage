"use client"

// The Collective's source filter: everything, or one source. Plain links, so it
// works with no script; with script, the focused node and view (which the
// explorer keeps in the URL itself) carry over to the new source.

import Link from "next/link"
import { useRouter } from "next/navigation"
import { trackEvent } from "@/lib/analytics"
import { collectiveHref } from "@/lib/graph-surface"
import { GRAPH_SOURCES } from "@/lib/story-graph-shared"
import type { GraphSelection } from "@/lib/story-graph-shared"
import { cn } from "@/lib/utils"

export function SourceChips({ basePath, source }: { basePath: string; source: GraphSelection }) {
  const router = useRouter()
  const chips: { key: GraphSelection; label: string }[] = [{ key: "all", label: "All" }, ...GRAPH_SOURCES]
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Stories from">
      {chips.map(({ key, label }) => (
        <Link
          key={key}
          href={collectiveHref(basePath, { source: key })}
          aria-current={source === key ? "true" : undefined}
          scroll={false}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
            e.preventDefault()
            if (key === source) return
            const url = new URL(window.location.href)
            if (key === "all") url.searchParams.delete("source")
            else url.searchParams.set("source", key)
            trackEvent("content", "collective_source_changed", { selection: key })
            router.push(`${url.pathname}${url.search}`, { scroll: false })
          }}
          className={cn(
            "inline-flex min-h-9 items-center rounded-full border px-3.5 text-xs font-semibold transition-colors",
            source === key
              ? "border-foreground bg-foreground text-background"
              : "border-border-default text-muted hover:text-foreground hover:border-foreground/30",
          )}
        >
          {label}
        </Link>
      ))}
    </div>
  )
}
