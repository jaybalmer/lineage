"use client"

// Podcast pass Session B: one mention, rendered two ways.
//
// A mention is an "audio memory": someone was talked about on an episode, at a
// moment, and here is the line. The same row serves two surfaces, so it carries
// a `context` prop rather than being forked into two components:
//
//   context="episode"   the episode page. The SUBJECT leads ("Ken Achenbach"),
//                       because the reader already knows the episode. Editors
//                       additionally get the draft badge, edit, and remove.
//   context="timeline"  a person's timeline. The EPISODE leads ("Mentioned on
//                       FNRad #142"), because the reader already knows who.
//                       A mention of the signed-in member gets a small check
//                       ("That's me") and "Not me" (episode page brief,
//                       follow-up 1), through POST /api/me/mentions/[id].
//
// Compact row, deliberately NOT a .postcard: mentions are third-party pointers,
// not authored moments, and should read lighter than a story card.

import { useState } from "react"
import Link from "next/link"
import { CommunityLink } from "@/components/ui/community-link"
import { EntityChip } from "@/components/feed/entity-chip"
import { useLineageStore } from "@/store/lineage-store"
import { usePersonHref } from "@/lib/use-person-href"
import { formatTimestamp } from "@/lib/mentions"
import { parseYouTubeId, formatSmartDate } from "@/lib/utils"
import { entityHref } from "@/lib/entity-links"
import type { Mention } from "@/types"
import { episodeDisplayLabel } from "@/lib/fnrad"

/**
 * Link to the episode media, deep-linked to the mentioned moment when we can.
 *
 * `seeks` is what the label keys on, and it is deliberately NOT the same as
 * "there is a timestamp": plenty of episodes are Apple Podcasts links, and
 * only YouTube takes a `t=` offset. Promising "Watch at 12:34" on a link that
 * opens at 0:00 is a lie the reader catches immediately, so a non-YouTube
 * media_url degrades to a plain "Open episode".
 */
function watchLink(mention: Mention): { href: string; seeks: boolean } | null {
  const url = mention.episode?.media_url
  if (!url) return null
  const id = parseYouTubeId(url)
  if (!id) return { href: url, seeks: false }
  return mention.timestamp_seconds != null
    ? { href: `https://www.youtube.com/watch?v=${id}&t=${mention.timestamp_seconds}s`, seeks: true }
    : { href: `https://www.youtube.com/watch?v=${id}`, seeks: false }
}

/** "FNRad S10 E15" when both are known, degrading to whatever we do have. The
 *  show's own label, never the internal episode_number (FNRad Archive, Part C). */
export function episodeLabel(mention: Mention): string {
  const ep = mention.episode
  if (!ep) return "an episode"
  const show = ep.show_name
  const num = episodeDisplayLabel(ep)
  if (show && num) return `${show} ${num}`
  if (show) return show
  return ep.name
}

export function MentionRow({
  mention,
  context,
  isEditor = false,
  nested = false,
  openSignal,
  onEdit,
  onRemove,
}: {
  mention: Mention
  context: "episode" | "timeline"
  isEditor?: boolean
  /**
   * BUG-172: rendered as a line inside a MentionEpisodeGroup. Drops the
   * episode-leading header (the group already named the episode) and the outer
   * card chrome, so it reads as a line in one card rather than a card in a card.
   * Un-nested rows render byte-identically to before.
   */
  nested?: boolean
  /** Group-level "Expand all" / "Collapse all" driver; only used when nested. */
  openSignal?: { open: boolean; n: number }
  onEdit?: (mention: Mention) => void
  onRemove?: (mention: Mention) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const catalog = useLineageStore((s) => s.catalog)
  const activePersonId = useLineageStore((s) => s.activePersonId)
  const personHref = usePersonHref()
  // Owner actions: a published timeline mention of the signed-in member.
  const isOwn =
    context === "timeline" && mention.subject_type === "person" && mention.status === "published" &&
    Boolean(activePersonId) && mention.subject_id === activePersonId

  // Sync to the group's Expand all / Collapse all during render (not in an
  // effect) to stay clear of react-hooks/set-state-in-effect, matching the
  // prev-state pattern used elsewhere. The row keeps its own toggle below, so a
  // reader can still open or close one line after a group action.
  const [prevSignalN, setPrevSignalN] = useState(openSignal?.n)
  if (nested && openSignal && openSignal.n !== prevSignalN) {
    setPrevSignalN(openSignal.n)
    setExpanded(openSignal.open)
  }

  const stamp = mention.timestamp_seconds != null ? formatTimestamp(mention.timestamp_seconds) : null
  const watch = watchLink(mention)
  const hasDetail = Boolean(mention.excerpt) || Boolean(watch)

  const subject =
    mention.subject_type === "person"
      ? catalog.people.find((p) => p.id === mention.subject_id)
      : null
  const subjectName =
    mention.subject_type === "person"
      ? subject?.display_name ?? "Someone"
      : resolveEntityName(catalog, mention)

  return (
    <div className={nested ? "px-1 py-2" : "rounded-xl border border-border-default bg-surface px-4 py-3 mb-2"}>
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          onClick={() => hasDetail && setExpanded((v) => !v)}
          className={`flex-1 text-left min-w-0 ${hasDetail ? "cursor-pointer" : "cursor-default"}`}
          aria-expanded={hasDetail ? expanded : undefined}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-fuchsia-500" aria-hidden>🎙</span>

            {nested ? (
              // The group header already named the episode. Lead with what this
              // particular mention is: its story title, else a clamped excerpt.
              <span className="text-sm text-foreground line-clamp-1">
                {mention.story_title ? (
                  <span className="font-semibold">{mention.story_title}</span>
                ) : mention.excerpt ? (
                  mention.excerpt
                ) : (
                  "Mentioned"
                )}
              </span>
            ) : context === "timeline" ? (
              <span className="text-sm text-foreground">
                Mentioned on <span className="font-semibold">{episodeLabel(mention)}</span>
              </span>
            ) : mention.subject_type === "person" ? (
              <span className="text-sm font-semibold text-foreground">{subjectName}</span>
            ) : (
              <EntityChip id={mention.subject_id} type={mention.subject_type} name={subjectName} />
            )}

            {stamp && (
              <span className="text-[10px] tabular-nums px-1.5 py-0.5 rounded-full bg-surface-hover border border-border-default text-muted">
                {stamp}
              </span>
            )}
            {mention.status === "draft" && isEditor && (
              <span
                title="Only editors can see this"
                className="text-[10px] px-1.5 py-0.5 rounded-full bg-surface-hover border border-border-default text-muted"
              >
                Draft
              </span>
            )}
          </div>

          {!nested && context === "timeline" ? (
            <>
              {mention.story_title && (
                <p className="text-sm font-semibold text-foreground mt-1 leading-snug">{mention.story_title}</p>
              )}
              <p className="text-xs text-muted mt-1 truncate">
                {mention.episode?.name}
                {mention.episode?.start_date ? ` · ${formatSmartDate(mention.episode.start_date)}` : ""}
              </p>
            </>
          ) : null}

          {hasDetail && !expanded && (
            <p className="text-[11px] text-muted mt-1">{mention.excerpt ? "Read the line" : "Listen"} →</p>
          )}
        </button>

        {isOwn && <OwnMentionActions mention={mention} />}

        {context === "episode" && isEditor && (
          <div className="flex items-center gap-2 flex-shrink-0">
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(mention)}
                className="text-[11px] text-muted hover:text-foreground transition-colors"
              >
                Edit
              </button>
            )}
            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(mention)}
                className="text-[11px] text-muted hover:text-red-500 transition-colors"
              >
                Remove
              </button>
            )}
          </div>
        )}
      </div>

      {expanded && (
        <div className="mt-3 pt-3 border-t border-border-default">
          {mention.excerpt && (
            <blockquote className="text-sm text-foreground leading-relaxed border-l-2 border-fuchsia-500 pl-3 italic">
              {mention.excerpt}
            </blockquote>
          )}
          <div className="flex flex-wrap items-center gap-3 mt-3">
            {watch && (
              <a
                href={watch.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-medium text-accent-strong hover:underline"
              >
                {watch.seeks && stamp ? `Watch at ${stamp}` : "Open episode"} ↗
              </a>
            )}
            {mention.episode && (
              <CommunityLink
                href={entityHref(mention.episode.id, "event", catalog)}
                className="text-xs text-muted hover:text-foreground transition-colors"
              >
                Episode page
              </CommunityLink>
            )}
            {context === "episode" && mention.subject_type === "person" && subject && (
              <Link
                href={personHref(subject)}
                className="text-xs text-muted hover:text-foreground transition-colors"
              >
                View rider
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

type OwnState = "open" | "confirmed" | "refuted"

/**
 * "That's me" and "Not me" on your own mention, kept small so the row still
 * reads as a pointer. Not me takes it off your record everywhere (the row goes
 * to draft); naming who it really is happens on the Story Guide page.
 * Optimistic, with rollback and a short error on failure.
 */
function OwnMentionActions({ mention }: { mention: Mention }) {
  const [state, setState] = useState<OwnState>(mention.confirmed_at ? "confirmed" : "open")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const act = async (action: "confirm" | "refute" | "undo") => {
    const before = state
    setState(action === "confirm" ? "confirmed" : action === "refute" ? "refuted" : "open")
    setBusy(true)
    setError(null)
    const res = await fetch(`/api/me/mentions/${mention.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    }).catch(() => null)
    setBusy(false)
    if (!res?.ok) {
      const d = (await res?.json().catch(() => null)) as { error?: string } | null
      setState(before)
      setError(d?.error ?? "That did not go through.")
    }
  }

  const small = "text-[11px] transition-colors disabled:opacity-40"
  return (
    <div className="flex flex-shrink-0 flex-col items-end gap-1">
      <div className="flex items-center gap-2">
        {state === "open" && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => act("confirm")}
              title="This is me"
              className={`${small} inline-flex items-center gap-1 text-muted hover:text-foreground`}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>
              That&rsquo;s me
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => act("refute")}
              title="Not me: takes this off your record everywhere"
              className={`${small} text-muted hover:text-foreground`}
            >
              Not me
            </button>
          </>
        )}
        {state !== "open" && (
          <>
            <span className={`text-[11px] ${state === "confirmed" ? "text-sg-ok" : "text-muted"}`}>
              {state === "confirmed" ? "✓ Confirmed" : "Not you, back to unclaimed"}
            </span>
            <button type="button" disabled={busy} onClick={() => act("undo")} className={`${small} text-accent-strong hover:underline`}>
              Undo
            </button>
          </>
        )}
      </div>
      {error && <span className="text-[11px] text-sg-bad" role="alert">{error}</span>}
    </div>
  )
}

/** Name lookup for non-person subjects, falling back to the raw id. */
function resolveEntityName(
  catalog: ReturnType<typeof useLineageStore.getState>["catalog"],
  mention: Mention,
): string {
  const { subject_type: type, subject_id: id } = mention
  const list =
    type === "place" ? catalog.places
      : type === "org" ? catalog.orgs
      : type === "event" ? catalog.events
      : type === "board" ? catalog.boards
      : []
  const hit = (list as { id: string; name?: string; model?: string; brand?: string }[]).find((e) => e.id === id)
  if (!hit) return id
  if (type === "board") return [hit.brand, hit.model].filter(Boolean).join(" ") || id
  return hit.name ?? id
}
