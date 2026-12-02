// Podcast archive staging: shared presentational pieces (server components).
//
// Server components. Filters and paging are plain links and a GET form, so
// every view is a URL the server renders from SQL. The Phase 2 decision
// controls are client islands from ./staging-actions, dropped into these cards.

import Link from "next/link"
import type { ReactNode } from "react"
import { Nav } from "@/components/ui/nav"
import { cn } from "@/lib/utils"
import { formatTimestamp } from "@/lib/mentions"
import {
  FLAG_LABEL,
  RESOLUTION_LABEL,
  TYPE_LABEL,
  videoLink,
} from "@/lib/podcast-staging"
import type { NodeDecision, NodeFlag, NodeResolution, StagingSubjectType, StoryDecision } from "@/lib/podcast-staging"
import type { EpisodeNode, StoryCardData } from "@/lib/podcast-staging-queries"
import { CastChipControl, EpisodeApproveMatches, EpisodeNodeActions, StoryActions } from "./staging-actions"

export const BASE = "/admin/podcast/staging"

export type StagingTab = "nodes" | "episodes" | "stories" | "intros" | "sketches"

const TABS: { id: StagingTab; label: string; href: string }[] = [
  { id: "nodes", label: "By person or node", href: BASE },
  { id: "episodes", label: "By episode", href: `${BASE}?tab=episodes` },
  { id: "stories", label: "All stories", href: `${BASE}?tab=stories` },
  { id: "intros", label: "Introductions", href: `${BASE}?tab=intros` },
  { id: "sketches", label: "Sketches", href: `${BASE}?tab=sketches` },
]

export function StagingShell({ tab, children }: { tab: StagingTab; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <Nav />
      {/* The sketches are a full-width workbench; the list views keep the reading width. */}
      <div className={cn("mx-auto px-4 py-8 pb-32", tab === "sketches" ? "max-w-[1600px]" : "max-w-5xl")}>
        <div className="mb-6">
          <Link href="/admin" className="text-xs text-muted hover:text-foreground transition-colors">
            &larr; Dataset Editor
          </Link>
          <h1 className="text-2xl font-bold text-foreground mt-2">Podcast archive staging</h1>
          <p className="text-sm text-muted mt-1 max-w-2xl">
            Nothing on this page is public. Approve stories and nodes here, then publish by episode.
          </p>
        </div>
        <nav className="flex items-center gap-1 mb-6 border-b border-border-default overflow-x-auto" aria-label="Staging views">
          {TABS.map((t) => (
            <Link
              key={t.id}
              href={t.href}
              aria-current={t.id === tab ? "page" : undefined}
              className={cn(
                "shrink-0 px-4 py-2.5 text-sm font-medium transition-colors -mb-px border-b-2",
                t.id === tab
                  ? "border-[var(--accent)] text-foreground"
                  : "border-transparent text-muted hover:text-foreground",
              )}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        {children}
      </div>
    </div>
  )
}

// ── badges and chips ────────────────────────────────────────────────────────

const RESOLUTION_TONE: Record<NodeResolution, string> = {
  matched: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/40",
  ambiguous: "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/40",
  review: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/40",
  new: "bg-surface-2 text-foreground border-border-default",
  needs_detail: "bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/40",
  unresolved: "bg-surface-2 text-muted border-border-default",
}

export function ResolutionBadge({ resolution }: { resolution: NodeResolution }) {
  return (
    <span className={cn("inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap", RESOLUTION_TONE[resolution])}>
      {RESOLUTION_LABEL[resolution]}
    </span>
  )
}

export function FlagList({ flags }: { flags: NodeFlag[] }) {
  if (!flags?.length) return null
  return (
    <span className="flex flex-wrap gap-1">
      {flags.map((f) => (
        <span key={f} className="inline-flex px-1.5 py-0.5 rounded border border-border-default bg-surface-2 text-[10px] text-muted whitespace-nowrap">
          {FLAG_LABEL[f] ?? f}
        </span>
      ))}
    </span>
  )
}

export function TypeLabel({ type }: { type: StagingSubjectType }) {
  return <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">{TYPE_LABEL[type]}</span>
}

const NODE_DECISION_TONE: Record<NodeDecision, string> = {
  pending: "text-muted",
  approved: "text-emerald-700 dark:text-emerald-300",
  hold: "text-amber-700 dark:text-amber-300",
  rejected: "text-red-700 dark:text-red-300",
}

const NODE_DECISION_LABEL: Record<NodeDecision, string> = {
  pending: "Pending", approved: "Approved", hold: "On hold", rejected: "Rejected",
}

export function NodeDecisionLabel({ decision }: { decision: NodeDecision }) {
  return <span className={cn("text-[11px] font-semibold", NODE_DECISION_TONE[decision])}>{NODE_DECISION_LABEL[decision]}</span>
}

const DECISION_LABEL: Record<StoryDecision, string> = {
  pending: "Pending",
  approved: "Approved",
  trimmed: "Trimmed",
  hold_sensitive: "Held as sensitive",
}

const DECISION_TONE: Record<StoryDecision, string> = {
  pending: "text-muted",
  approved: "text-emerald-700 dark:text-emerald-300",
  trimmed: "text-muted",
  hold_sensitive: "text-amber-700 dark:text-amber-300",
}

/** One story: timestamped video link, excerpt, full cast, decision controls. */
export function StoryCard({ story, showEpisode, currentNodeId }: { story: StoryCardData; showEpisode?: boolean; currentNodeId?: string }) {
  const trimmed = story.decision === "trimmed"
  return (
    <article className={cn(
      "rounded-xl border bg-surface p-4",
      story.decision === "approved" ? "border-emerald-500/40" : story.decision === "hold_sensitive" ? "border-amber-500/50" : "border-border-default",
    )}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {story.episode ? (
          <a
            href={videoLink(story.episode.video_id, story.timestamp_seconds)}
            target="_blank"
            rel="noreferrer"
            className="font-mono text-xs text-[var(--accent-strong)] hover:underline"
          >
            {formatTimestamp(story.timestamp_seconds)}
          </a>
        ) : (
          <span className="font-mono text-xs text-muted">{formatTimestamp(story.timestamp_seconds)}</span>
        )}
        <h3 className="text-sm font-semibold text-foreground">{story.title}</h3>
        {story.decision !== "pending" && (
          <span className={cn("text-[11px] font-semibold", DECISION_TONE[story.decision])}>{DECISION_LABEL[story.decision]}</span>
        )}
      </div>
      {showEpisode && story.episode && (
        <Link href={`${BASE}/episodes/${story.episode.id}`} className="block mt-1 text-xs text-muted hover:text-foreground">
          {story.episode.archive_label ? `${story.episode.archive_label} · ` : ""}
          {story.episode.guest ?? story.episode.episode_name}
          {story.episode.air_date ? ` · ${story.episode.air_date.slice(0, 4)}` : ""}
        </Link>
      )}
      <p className={cn("mt-2 text-sm text-foreground/90 leading-relaxed", trimmed && "opacity-60")}>{story.excerpt}</p>
      {trimmed && (story.activity || story.skip_reason) && (
        <p className="mt-1 text-xs text-muted">
          Trimmed{story.activity ? ` (${story.activity})` : ""}{story.skip_reason ? `: ${story.skip_reason}` : ""}
        </p>
      )}
      {story.cast.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {story.cast.map((c) => (
            <CastChipControl key={c.mention_id} chip={c} current={c.node_id === currentNodeId} />
          ))}
        </div>
      )}
      <StoryActions story={story} />
    </article>
  )
}

/**
 * Every node this episode names, once each, with its catalog match and what
 * is holding its mentions back. Undecided nodes sit open at the top; approved,
 * held and rejected ones fold away underneath.
 */
export function EpisodeNodesPanel({ nodes }: { nodes: EpisodeNode[] }) {
  if (!nodes.length) return null
  const open = nodes.filter((n) => n.decision === "pending" && n.kept_story_count > 0)
  const rest = nodes.filter((n) => !open.includes(n))
  const waiting = open.reduce((t, n) => t + n.waiting_count, 0)
  const quick = open
    .filter((n) => n.resolution === "matched" && !n.blocker && !n.flags.includes("all_inferred"))
    .map((n) => n.id)
  return (
    <section className="mb-6 rounded-xl border border-border-default bg-surface p-4" aria-labelledby="episode-nodes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id="episode-nodes" className="text-sm font-semibold text-foreground">Nodes in this episode</h3>
          <p className="text-xs text-muted mt-0.5">
            {nodes.length} {nodes.length === 1 ? "node" : "nodes"}: {open.length} need a decision
            {waiting > 0 && `, holding back ${waiting} ${waiting === 1 ? "mention" : "mentions"} on approved stories`}.
            {" "}A mention publishes only when its story and its node are both approved.
          </p>
        </div>
        <EpisodeApproveMatches ids={quick} />
      </div>
      {open.length > 0 ? (
        <ul className="mt-3 divide-y divide-border-default rounded-lg border border-border-default overflow-hidden">
          {open.map((n) => <EpisodeNodeRow key={n.id} node={n} />)}
        </ul>
      ) : (
        <p className="mt-3 text-xs text-muted">Every node with a kept story here is decided.</p>
      )}
      {rest.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-muted hover:text-foreground">
            {rest.length} decided or only in trimmed stories
          </summary>
          <ul className="mt-2 divide-y divide-border-default rounded-lg border border-border-default overflow-hidden">
            {rest.map((n) => <EpisodeNodeRow key={n.id} node={n} />)}
          </ul>
        </details>
      )}
    </section>
  )
}

function EpisodeNodeRow({ node: n }: { node: EpisodeNode }) {
  const counts = [
    `${n.kept_story_count} kept ${n.kept_story_count === 1 ? "story" : "stories"}`,
    n.waiting_count > 0 && `${n.waiting_count} waiting on this node`,
    n.ready_count > 0 && `${n.ready_count} ready to publish`,
    n.published_count > 0 && `${n.published_count} published`,
  ].filter(Boolean)
  return (
    <li className="bg-background px-3 py-2 flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`${BASE}/nodes/${n.id}`} className="text-sm font-medium text-foreground hover:underline">
            {n.name}
          </Link>
          <TypeLabel type={n.subject_type} />
          <ResolutionBadge resolution={n.resolution} />
          <NodeDecisionLabel decision={n.decision} />
          {n.inferred && <span className="text-[11px] text-muted" title="Name inferred in at least one mention here">name inferred</span>}
        </div>
        <p className="text-xs text-muted mt-0.5">
          {n.catalog_label ? <>Catalog: <span className="text-foreground">{n.catalog_label}</span> · </> : n.resolution === "new" ? "New catalog node on publish · " : ""}
          {counts.join(" · ")}
          {n.heard_as.length > 0 && <> · heard as {n.heard_as.map((h) => `"${h}"`).join(", ")}</>}
        </p>
        {n.blocker && n.decision !== "approved" && <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">{n.blocker} Open the node to fix it.</p>}
      </div>
      <EpisodeNodeActions id={n.id} decision={n.decision} blocker={n.blocker} />
    </li>
  )
}

/** Previous / next links that keep the current filters. */
export function FilterChip({ href, active, children }: { href: string; active: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={cn(
        "shrink-0 px-2.5 py-1 rounded-full border text-xs transition-colors",
        active
          ? "bg-surface-active border-foreground/30 text-foreground font-semibold"
          : "bg-surface border-border-default text-muted hover:text-foreground hover:bg-surface-hover",
      )}
    >
      {children}
    </Link>
  )
}

export function Pager({
  page, pageSize, total, hrefFor,
}: { page: number; pageSize: number; total: number; hrefFor: (page: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (pages <= 1) return null
  const linkCls = "px-3 py-1.5 rounded-lg border border-border-default bg-surface text-xs text-foreground hover:bg-surface-hover"
  return (
    <div className="flex items-center justify-between gap-3 mt-4 text-xs text-muted">
      <span>Page {page} of {pages}</span>
      <span className="flex gap-2">
        {page > 1 && <Link href={hrefFor(page - 1)} className={linkCls}>Previous</Link>}
        {page < pages && <Link href={hrefFor(page + 1)} className={linkCls}>Next</Link>}
      </span>
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-border-default p-8 text-center text-sm text-muted">{children}</div>
}
