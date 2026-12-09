"use client"

// The Story Guide as a podcast episode page (episode page brief, Part A): the
// cover tile, the episode title and notes (Guest, Topic, Host, Sources) before
// a session, and the slim one-row version of the same during one. Follows the
// member's theme; only the cover tile is brand blue in both themes.

/** The episode topic (D3). Becomes the community name when the guide runs for
 *  a second community. */
import { BrandMark } from "@/components/ui/brand-mark"

export const EPISODE_TOPIC = "Snowboarding"

export type SourceCounts = { archive: number; profile: number }

/** "14 FNRad archive, 62 Linestry profile", leaving out a zero part. */
function SourcesValue({ sources, links }: { sources: SourceCounts; links: boolean }) {
  const parts: { href: string; text: string }[] = []
  if (sources.archive > 0) parts.push({ href: "#sources-archive", text: `${sources.archive} FNRad archive` })
  if (sources.profile > 0) parts.push({ href: "#sources-profile", text: `${sources.profile} Linestry profile` })
  return (
    <>
      {parts.map((p, k) => (
        <span key={p.href}>
          {k > 0 && ", "}
          {links ? (
            <a href={p.href} className="text-accent-strong underline-offset-2 hover:underline">{p.text}</a>
          ) : (
            p.text
          )}
        </span>
      ))}
    </>
  )
}

/** The brand-blue cover square (D7), the same in both themes: the Linestry
 *  mark in white over the "Story Guide" name. */
export function CoverTile() {
  return (
    <div
      aria-hidden="true"
      className="flex h-[150px] w-[150px] shrink-0 flex-col justify-between rounded-2xl bg-[#2563EB] p-4 text-white shadow-sm sm:h-[180px] sm:w-[180px]"
    >
      <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white/85">Linestry</span>
      <div className="flex justify-center">
        <BrandMark size={72} color="#FFFFFF" knockout />
      </div>
      <span className="text-xl font-extrabold leading-tight sm:text-2xl" style={{ fontFamily: "var(--font-display)" }}>
        Story Guide
      </span>
    </div>
  )
}

/** The episode notes beside the cover tile (D2). The page title is visually
 *  hidden: the cover and notes say it. Children (the start buttons) sit
 *  under the notes in the same column. */
export function EpisodeTitle({ name, topic, sources, children }: { name: string; topic: string; sources: SourceCounts | null; children?: React.ReactNode }) {
  const showSources = sources && (sources.archive > 0 || sources.profile > 0)
  return (
    <div className="min-w-0">
      <h1 className="sr-only">Story Guide: a chat with {name}</h1>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">Guest</dt>
        <dd className="font-medium text-foreground">{name}</dd>
        <dt className="text-muted">Topic</dt>
        <dd className="font-medium text-foreground">{topic}</dd>
        <dt className="text-muted">Host</dt>
        <dd className="font-medium text-foreground">
          The Linestry Guide <span className="font-light text-muted">(an AI chatbot)</span>
        </dd>
        {showSources && (
          <>
            <dt className="text-muted">Sources</dt>
            <dd className="font-medium text-foreground">
              <SourcesValue sources={sources} links />
            </dd>
          </>
        )}
      </dl>
      {children}
    </div>
  )
}

/** One row above the chat card while a session is live (A5). */
export function SlimHeader({ name, topic, sources }: { name: string; topic: string; sources: SourceCounts | null }) {
  const showSources = sources && (sources.archive > 0 || sources.profile > 0)
  return (
    <header className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
      <h1 className="mr-1 text-xl font-extrabold text-foreground" style={{ fontFamily: "var(--font-display)" }}>
        A chat with {name}
      </h1>
      <span className="text-sm">
        <span className="text-muted">Guest</span> <strong className="font-medium text-foreground">{name}</strong>
      </span>
      <span className="text-sm">
        <span className="text-muted">Topic</span> <strong className="font-medium text-foreground">{topic}</strong>
      </span>
      {showSources && (
        <span className="text-sm">
          <span className="text-muted">Sources</span>{" "}
          <strong className="font-medium text-foreground">
            <SourcesValue sources={sources} links={false} />
          </strong>
        </span>
      )}
    </header>
  )
}
