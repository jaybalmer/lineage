"use client"

// The magazine issues a brand, place, board or event appears in. Renders nothing when there
// are none. Facts and links only, like every other magazine surface.

import { useEffect, useState } from "react"
import { CommunityLink } from "@/components/ui/community-link"
import { cn } from "@/lib/utils"
import type { MagazineEntityIssue, MagazineEntityType } from "@/lib/magazine-archives"

const INITIAL_ISSUES = 8
const PREVIEW = 3

export function EntityMagazines({ type, id, onCount, anchor, className }: {
  type: MagazineEntityType
  id: string
  /** Element id for the section, so a page can jump to it. */
  anchor?: string
  className?: string
  /** Number of issues, once known. */
  onCount?: (count: number) => void
}) {
  const [issues, setIssues] = useState<MagazineEntityIssue[]>([])
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    let live = true
    fetch(`/api/magazine-mentions?type=${type}&id=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : { issues: [] }))
      .catch(() => ({ issues: [] }))
      .then((d: { issues: MagazineEntityIssue[] }) => {
        if (!live) return
        setIssues(d.issues)
        onCount?.(d.issues.length)
      })
    return () => { live = false }
    // onCount only reports; a new identity must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, id])

  if (!issues.length) return null
  const shown = showAll ? issues : issues.slice(0, INITIAL_ISSUES)
  return (
    <section id={anchor} className={cn("scroll-mt-40", className)}>
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-widest text-muted">In the magazines</h2>
      {shown.map((i) => <IssueCard key={i.slug} issue={i} />)}
      {issues.length > INITIAL_ISSUES && !showAll && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="min-h-9 text-sm font-medium text-accent-strong hover:underline"
        >
          Show {issues.length - INITIAL_ISSUES} more
        </button>
      )}
    </section>
  )
}

function IssueCard({ issue }: { issue: MagazineEntityIssue }) {
  const [open, setOpen] = useState(false)
  const more = issue.items.length > PREVIEW
  const lines = open ? issue.items : issue.items.slice(0, PREVIEW)
  return (
    <section className="mb-2 rounded-xl border border-border-default bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" className="flex-shrink-0 text-fuchsia-500">
          <path d="M12 6c-2-1.5-5-2-9-2v14c4 0 7 .5 9 2 2-1.5 5-2 9-2V4c-4 0-7 .5-9 2zM12 6v14" />
        </svg>
        <CommunityLink href={issue.href} className="font-semibold text-foreground hover:underline">{issue.title}</CommunityLink>
        {issue.date_label && <span className="text-xs text-muted">{issue.date_label}</span>}
      </div>
      <ul className="mt-2 divide-y divide-border-default border-t border-border-default">
        {lines.map((x) => (
          <li key={x.item_id} className="flex items-center gap-2.5 py-1 text-sm text-foreground">
            <span className="min-w-0 flex-1 leading-snug">
              {x.title}
              {x.kind === "ad" && !/\bad\b/i.test(x.title) && <span className="text-xs text-muted"> · Ad</span>}
            </span>
            <a
              href={x.page_url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open page ${x.page_label} in the magazine`}
              className="flex min-h-9 flex-shrink-0 items-center whitespace-nowrap text-xs font-semibold text-accent-strong hover:underline"
            >
              p. {x.page_label} ↗
            </a>
          </li>
        ))}
      </ul>
      {more && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="mt-1 py-1.5 text-xs font-medium text-accent-strong hover:underline"
        >
          {open ? "Show less" : `Show all ${issue.items.length}`}
        </button>
      )}
    </section>
  )
}
