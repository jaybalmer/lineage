"use client"

// The Story Guide as a podcast episode page (episode page brief, Part A): the
// cover tile, the episode title and notes (Guest, Topic, Host, Sources) before
// a session, and the slim one-row version of the same during one. Follows the
// member's theme; only the cover tile is brand blue in both themes.

/** The episode topic (D3). Becomes the community name when the guide runs for
 *  a second community. */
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

/** A 220px brand-blue square (D7), the same in both themes. */
export function CoverTile() {
  return (
    <div
      aria-hidden="true"
      className="flex h-[180px] w-[180px] shrink-0 flex-col justify-between rounded-2xl bg-[#2563EB] p-5 text-white shadow-sm sm:h-[220px] sm:w-[220px]"
    >
      <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-white/85">Linestry</span>
      <svg viewBox="0 0 180 56" className="w-full" fill="none" stroke="#FFFFFF" strokeWidth="5" strokeLinecap="round">
        <path d="M4 28v0M18 18v20M32 8v40M46 20v16M60 12v32M74 24v8M88 4v48M102 16v24M116 22v12M130 10v36M144 20v16M158 26v4M172 28v0" />
      </svg>
      <span className="text-2xl font-extrabold leading-tight" style={{ fontFamily: "var(--font-display)" }}>
        Story
        <br />
        Guide
      </span>
    </div>
  )
}

/** Title and notes beside the cover tile (D1, D2). */
export function EpisodeTitle({ name, topic, sources }: { name: string; topic: string; sources: SourceCounts | null }) {
  const showSources = sources && (sources.archive > 0 || sources.profile > 0)
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-widest text-accent-strong">Linestry Story Guide</span>
        <span className="rounded-full border border-border-default px-2 py-0.5 text-[11px] text-muted">Private episode</span>
      </div>
      <h1 className="mt-2 text-3xl font-extrabold leading-tight text-foreground sm:text-4xl" style={{ fontFamily: "var(--font-display)" }}>
        A chat with {name}
      </h1>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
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
