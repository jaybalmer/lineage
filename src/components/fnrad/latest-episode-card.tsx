// The FNRad "Latest episode" card. Replaces the old "This week's challenge"
// card on the /fnrad hub and the challenge row inside the brand page's campaign
// module, so both surfaces show one consistent card.
//
// Everything is configured in FNRAD_CHALLENGE (src/lib/fnrad.ts): the guest is
// the challenge spotlight, the episode is the challenge episode's public page.
// The episode itself (thumbnail, title, date, media link) comes from the show's
// live episode cards, matched by public_slug, so a new week is still one edit
// to fnrad.ts and a deploy.
//
// No "use client" and no hooks: it is links only, so the server-rendered hub
// and the client brand page can both mount it. Always dark, like the archive
// card, so it reads the same on the light brand page.

import Link from "next/link"
import { addStoryAboutHref } from "@/lib/fnrad"
import { episodeThumbnailUrl, type EpisodeCardData } from "@/lib/episode-cards"
import { formatSmartDate } from "@/lib/utils"

export interface LatestEpisodeGuest {
  id: string
  display_name: string
  avatar_url: string | null
}

const BG = "#1C1917"
const displayFont = { fontFamily: "var(--font-display)" }

function GuestAvatar({ name, url }: { name: string; url: string | null }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={name} className="h-9 w-9 rounded-full border border-white/15 object-cover" />
  ) : (
    <div className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-violet-600 text-xs font-bold text-white">
      {name[0]?.toUpperCase() ?? "?"}
    </div>
  )
}

export function LatestEpisodeCard({
  guest,
  episode,
  episodeLabel,
  episodeSlug,
  className,
}: {
  /** The challenge guest. Null hides the guest row and the add-story CTA. */
  guest: LatestEpisodeGuest | null
  /** The episode's live card data (thumbnail, title, media link), or null when
   *  the episode is not live yet; the card then falls back to the label. */
  episode: EpisodeCardData | null
  /** What the kicker prints, e.g. "FNRad S12E9". */
  episodeLabel?: string | null
  /** The episode's public_slug, used when `episode` is not loaded. */
  episodeSlug?: string | null
  className?: string
}) {
  if (!guest && !episode) return null

  const slug = episode?.slug ?? episodeSlug ?? null
  const pageHref = slug ? `/t/${slug}` : null
  const mediaHref = episode?.media_url ?? null
  const thumb = episodeThumbnailUrl(mediaHref)
  const watchHref = mediaHref ?? pageHref
  const first = guest?.display_name.split(" ")[0] ?? ""
  const meta = [episodeLabel, episode?.date ? formatSmartDate(episode.date) : episode?.year ? String(episode.year) : null]
    .filter(Boolean)
    .join("  ·  ")

  const thumbInner = (
    <>
      {thumb ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={thumb} alt={episode?.title ?? "Latest episode"} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
      ) : (
        <div className="h-full w-full" style={{ background: "linear-gradient(135deg, #2a211d, #171311)" }} />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" />
      <span className="absolute left-1/2 top-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/95 shadow-lg transition-transform group-hover:scale-110">
        <svg viewBox="0 0 24 24" className="ml-1 h-6 w-6" fill={BG} aria-hidden="true">
          <path d="M8 5v14l11-7z" />
        </svg>
      </span>
      <span className="absolute bottom-3 left-3 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
        {mediaHref ? "Watch or listen" : "Open the episode"}
      </span>
    </>
  )

  return (
    <div className={className}>
      <section
        aria-label="Latest episode"
        className="dark @container h-full overflow-hidden rounded-2xl border border-white/10"
        style={{ background: BG }}
      >
        <div className="grid h-full @[48rem]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          {/* Thumbnail: the way into the episode itself. */}
          {watchHref && (
            mediaHref ? (
              <a href={mediaHref} target="_blank" rel="noopener noreferrer" className="group relative block aspect-video overflow-hidden @[48rem]:aspect-auto @[48rem]:min-h-full">
                {thumbInner}
              </a>
            ) : (
              <Link href={watchHref} className="group relative block aspect-video overflow-hidden @[48rem]:aspect-auto @[48rem]:min-h-full">
                {thumbInner}
              </Link>
            )
          )}

          <div className="flex flex-col p-5 sm:p-6">
            <div className="text-[10px] font-semibold uppercase tracking-widest text-white/45">Latest episode</div>
            {meta && <div className="mt-1 text-xs text-white/55">{meta}</div>}
            {episode?.title && (
              <h2 className="mt-2 text-lg font-bold leading-snug text-white" style={displayFont}>
                {pageHref ? (
                  <Link href={pageHref} className="transition-colors hover:text-white/80">{episode.title}</Link>
                ) : (
                  episode.title
                )}
              </h2>
            )}

            {guest && (
              <>
                <div className="mt-4 flex items-center gap-3">
                  <GuestAvatar name={guest.display_name} url={guest.avatar_url} />
                  <p className="text-sm leading-snug text-white/80">
                    <span className="font-semibold text-white">{guest.display_name}</span> was on this one. Got a photo or a
                    story with {first}? Add it.
                  </p>
                </div>
                <div className="mt-5">
                  <Link
                    href={addStoryAboutHref(guest.id)}
                    className="inline-flex items-center justify-center rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-accent-strong"
                  >
                    Add your story about {first}
                  </Link>
                  <p className="mt-2 text-xs text-white/45">Free account, takes a minute.</p>
                </div>
              </>
            )}

            <div className="mt-auto flex flex-wrap gap-x-4 gap-y-1 pt-4 text-xs font-medium">
              {mediaHref && (
                <a href={mediaHref} target="_blank" rel="noopener noreferrer" className="text-white/65 transition-colors hover:text-white">
                  {thumb ? "Watch on YouTube" : "Listen to the episode"} <span aria-hidden="true">&#8599;</span>
                </a>
              )}
              {pageHref && (
                <Link href={pageHref} className="text-white/65 transition-colors hover:text-white">
                  Who was named in it <span aria-hidden="true">&rarr;</span>
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
