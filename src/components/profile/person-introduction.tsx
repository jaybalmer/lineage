"use client"

// A guest's introduction, in the host's own words, at the top of their page
// (brief fnrad-guest-introductions-brief-v1.md, Phase 3). Its own item: it never
// enters the feed, the mention counts or the year buckets. Earliest episode
// leads (D8). Renders nothing when there is none.

import { useEffect, useState } from "react"
import { CommunityLink } from "@/components/ui/community-link"
import { entityHref } from "@/lib/entity-links"
import { episodeThumbnailUrl } from "@/lib/episode-cards"
import { episodeDisplayLabel, FNRAD_ARCHIVE_MARK_BLACK } from "@/lib/fnrad"
import { formatTimestamp } from "@/lib/mentions"
import { parseYouTubeId } from "@/lib/utils"
import { useLineageStore } from "@/store/lineage-store"
import type { Introduction } from "@/types"

/** Published introductions of a person; empty while loading or on any error. */
export function usePersonIntroductions(personId: string | null): Introduction[] {
  const [loaded, setLoaded] = useState<{ id: string; rows: Introduction[] } | null>(null)
  useEffect(() => {
    if (!personId) return
    let live = true
    fetch(`/api/introductions?subject_id=${encodeURIComponent(personId)}`)
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => [])
      .then((d: unknown) => { if (live) setLoaded({ id: personId, rows: Array.isArray(d) ? (d as Introduction[]) : [] }) })
    return () => { live = false }
  }, [personId])
  // Rows for another rider are stale: the fetch for this one is still in flight.
  return loaded && loaded.id === personId ? loaded.rows : []
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

/** "2018-03-28" to "March 2018", read as text so no time zone can shift it. */
function monthYear(date: string | undefined): string | null {
  const m = date?.match(/^(\d{4})(?:-(\d{2}))?/)
  if (!m) return null
  const month = m[2] ? MONTHS[Number(m[2]) - 1] : undefined
  return month ? `${month} ${m[1]}` : m[1]
}

function IntroductionItem({ intro, name }: { intro: Introduction; name: string }) {
  const catalog = useLineageStore((s) => s.catalog)
  const ep = intro.episode
  const episode = [ep?.show_name, episodeDisplayLabel(ep)].filter(Boolean).join(" ") || ep?.name
  const date = monthYear(ep?.start_date)
  const video = ep?.media_url ? parseYouTubeId(ep.media_url) : null
  const thumb = episodeThumbnailUrl(ep?.media_url)
  const t = intro.timestamp_seconds
  const watchHref = video ? `https://www.youtube.com/watch?v=${video}${t != null ? `&t=${t}s` : ""}` : null
  return (
    <div>
      <p className="text-sm text-foreground leading-relaxed whitespace-pre-line">{intro.excerpt}</p>
      <div className="mt-3 flex items-center gap-3">
        {thumb && watchHref ? (
          // The Watch link below names the action, so the image is a second
          // pointer to it kept out of the tab order and the accessibility tree.
          <a href={watchHref} target="_blank" rel="noopener noreferrer" aria-hidden="true" tabIndex={-1} className="shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={thumb} alt="" loading="lazy" className="w-24 aspect-video rounded-md object-cover border border-border-default" />
          </a>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={FNRAD_ARCHIVE_MARK_BLACK.src}
            width={FNRAD_ARCHIVE_MARK_BLACK.width}
            height={FNRAD_ARCHIVE_MARK_BLACK.height}
            alt="The FNRad Archive"
            className="h-8 w-auto shrink-0"
          />
        )}
        <div className="min-w-0">
          <p className="text-xs text-muted">
            {intro.speaker_name} {intro.subject_kind === "dedicated" ? "on" : "introducing"} {name}
            {ep && episode && (
              <>
                ,{" "}
                <CommunityLink href={entityHref(ep.id, "event", catalog)} className="underline underline-offset-2 hover:text-foreground">
                  {episode}
                </CommunityLink>
              </>
            )}
            {date && `, ${date}`}
          </p>
          {watchHref && (
            <a
              href={watchHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block mt-1 text-xs font-medium text-accent-strong hover:underline"
            >
              {t != null ? `Watch at ${formatTimestamp(t)}` : "Open episode"} ↗
            </a>
          )}
        </div>
      </div>
    </div>
  )
}

export function PersonIntroduction({ introductions, name, className = "" }: { introductions: Introduction[]; name: string; className?: string }) {
  const [open, setOpen] = useState(false)
  if (introductions.length === 0) return null
  const [first, ...more] = introductions
  return (
    <section aria-label={`Introduction of ${name}`} className={className}>
      <div className="postcard bg-surface border border-border-default border-l-4 border-l-violet-700 rounded-xl p-5">
        {/* Every published introduction comes from the FNRad pipeline today. If a
            second show publishes introductions, take the show name from the episode. */}
        <h2 className="text-[10px] font-semibold text-muted uppercase tracking-widest mb-2">FNRad Introduction: {name}</h2>
        <IntroductionItem intro={first} name={name} />
        {more.length > 0 && (
          <>
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className="mt-3 text-xs font-medium text-muted hover:text-foreground transition-colors"
            >
              {open ? "Fewer introductions" : `More introductions (${more.length})`}
            </button>
            {open && (
              <div className="mt-4 space-y-4">
                {more.map((i) => (
                  <div key={i.id} className="pt-4 border-t border-border-default">
                    <IntroductionItem intro={i} name={name} />
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
