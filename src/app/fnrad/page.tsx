// FNRad Listener Landing (features/fnrad-listener-landing-brief.md), T6.
//
// The public listener hub at /fnrad: FNRad's landing page on Linestry.
// Order (Jay, 2026-12-02): title, the big archive card, then the latest
// episode beside the shared pool, then a small Linestry card and the Episodes
// card. The full episode list lives on /fnrad/episodes only. Server-rendered,
// minimal chrome (no Nav), force-dark like the /t/ family (D2). Degrades
// gracefully: if the show slug does not resolve, the cards that do not need
// it still render (D3, A10).

import type { Metadata } from "next"
import Link from "next/link"
import { BrandMark } from "@/components/ui/brand-mark"
import { ArchiveCard } from "@/components/fnrad/archive-card"
import { LatestEpisodeCard } from "@/components/fnrad/latest-episode-card"
import { SharedPoolCard } from "@/components/fnrad/shared-pool-card"
import { readOrgStack, readChallengeGuest } from "@/lib/public-timeline-read"
import { FNRAD_SHOW_SLUG, FNRAD_HUB_REF, FNRAD_CHALLENGE, FNRAD_ARCHIVE_HREF, FNRAD_BRAND_HREF, fnradEpisodesHref } from "@/lib/fnrad"
import { getArchiveCardData, readArchiveIndex } from "@/lib/fnrad-archive"

const META_DESCRIPTION =
  "Every rider, hill, contest and board named on the FNRad snowboarding podcast, written down on a shared timeline of snowboarding. Linestry is the Season 12 presenting sponsor."

export const metadata: Metadata = {
  title: "FNRad on Linestry",
  description: META_DESCRIPTION,
  alternates: { canonical: "/fnrad" },
  openGraph: {
    type: "website",
    url: "/fnrad",
    siteName: "Linestry",
    title: "FNRad on Linestry",
    description: META_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: "FNRad on Linestry",
    description: META_DESCRIPTION,
  },
}

const displayFont = { fontFamily: "var(--font-display)" }
const ONBOARDING_HREF = `/onboarding?ref=${FNRAD_HUB_REF}`
export default async function FnradHubPage() {
  const [show, challengeGuest, archive, archiveCard] = await Promise.all([
    readOrgStack({ slug: FNRAD_SHOW_SLUG, requireEnabled: true }).catch(() => null),
    readChallengeGuest(),
    readArchiveIndex(),
    getArchiveCardData(),
  ])
  const showLogo = show?.owner.avatar_url ?? null
  const archiveEpisodes = archive.totals.episodes
  // The challenge episode's live card (thumbnail, title, media link), matched by
  // public_slug. Null until that episode's page is live.
  const latestEpisode =
    (FNRAD_CHALLENGE.episodeSlug && show?.episodeCards.find((e) => e.slug === FNRAD_CHALLENGE.episodeSlug)) || null
  // Prefer the episode's own guest row (it carries a member avatar when there is one).
  const latestGuest =
    latestEpisode?.guests.find((g) => g.id === FNRAD_CHALLENGE.guestId) ?? challengeGuest ?? null

  return (
    <div className="dark min-h-screen w-full" style={{ background: "#1C1917" }}>
      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
        {/* Header */}
        <header className="mb-8 flex items-center justify-between gap-4">
          <Link
            href="/"
            aria-label="Linestry home"
            className="inline-flex items-center gap-2 text-white/80 hover:text-white transition-colors"
          >
            <BrandMark size={22} color="#ffffff" />
            <span className="text-sm font-bold" style={displayFont}>
              Linestry
            </span>
          </Link>
          {/* The show's own logo, linking to its brand page (D7). Text lockup when
              the org has no logo or the read degraded. */}
          <Link
            href={FNRAD_BRAND_HREF}
            aria-label="FNRad Podcast on Linestry"
            className="inline-flex items-center gap-2 text-sm font-semibold text-white/80 hover:text-white transition-colors"
          >
            {showLogo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={showLogo} alt="FNRad Podcast" className="h-9 w-9 rounded-lg object-cover ring-1 ring-white/15" />
            ) : (
              "FNRad Podcast"
            )}
          </Link>
        </header>

        {/* Title */}
        <h1
          className="text-4xl sm:text-6xl font-extrabold tracking-tight text-white leading-[1.05]"
          style={displayFont}
        >
          FNRad Season 12
          <span className="mt-1 block text-2xl sm:text-3xl font-bold text-white/55">presented by Linestry</span>
        </h1>

        {/* The FNRad Archive: the big card. Absent when the archive is empty. */}
        <ArchiveCard placement="fnrad" data={archiveCard} className="mt-8" />

        {/* Latest episode + the shared pool */}
        <div className="mt-6 grid gap-6 lg:grid-cols-5">
          <LatestEpisodeCard
            className="lg:col-span-3"
            guest={latestGuest}
            episode={latestEpisode}
            episodeLabel={FNRAD_CHALLENGE.episodeLabel}
            episodeSlug={FNRAD_CHALLENGE.episodeSlug}
          />
          <SharedPoolCard className="lg:col-span-2" actionHref={ONBOARDING_HREF} actionLabel="Start adding stories" />
        </div>

        {/* Linestry promo + every episode */}
        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <section className="flex flex-col rounded-2xl border border-white/10 bg-white/5 p-5 sm:p-6">
            <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-widest text-white/45">
              <BrandMark size={14} color="#ffffff" dotColor="#ffffff" title="" />
              Linestry
            </div>
            <h2 className="mt-3 text-lg font-bold leading-snug text-white" style={displayFont}>
              You were there too. Connect your stories.
            </h2>
            <p className="mt-2 text-sm font-light leading-relaxed text-white/75">
              FNRad guests have been calling out the riders, hills, brands and sessions they were part of. Linestry
              connects those stories, and it is where you add yours to a shared timeline of snowboarding.
            </p>
            <div className="mt-auto pt-5">
              <Link
                href={ONBOARDING_HREF}
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-accent-strong"
              >
                Start your timeline <span aria-hidden="true">&rarr;</span>
              </Link>
            </div>
          </section>

          {/* Every episode lives on /fnrad/episodes; this card is its door. */}
          <section className="flex flex-col rounded-2xl border border-white/10 bg-white/5 p-5 sm:p-6">
            <div className="text-[10px] font-semibold uppercase tracking-widest text-white/45">Episodes</div>
            <h2 className="mt-3 text-lg font-bold leading-snug text-white" style={displayFont}>
              Every episode, mapped
            </h2>
            <p className="mt-2 text-sm font-light leading-relaxed text-white/75">
              {archiveEpisodes > 0 ? `${archiveEpisodes.toLocaleString("en-US")} episodes` : "Every episode"}, each one
              mapped to the riders, places and brands in its stories. Find one by guest, season or year.
            </p>
            <div className="mt-auto pt-5">
              <Link
                href={fnradEpisodesHref("hub")}
                className="inline-flex items-center gap-2 rounded-xl border border-white/20 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:border-white/40 hover:bg-white/5"
              >
                Browse all episodes <span aria-hidden="true">&rarr;</span>
              </Link>
            </div>
          </section>
        </div>

        {/* Footer */}
        <footer className="mt-12 pt-6 border-t border-white/10 flex flex-col items-center gap-3 text-center">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-white/55 hover:text-white transition-colors"
            aria-label="Linestry home"
          >
            <BrandMark size={18} color="#ffffff" />
            <span className="text-xs font-medium">Powered by Linestry</span>
          </Link>
          <Link href="/word" className="text-xs text-white/60 hover:text-white transition-colors">
            linestry, noun. Read the definition.
          </Link>
          <Link href={FNRAD_ARCHIVE_HREF} className="text-xs text-white/60 hover:text-white transition-colors">
            FNRad archive
          </Link>
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-white/40">
            <Link href="/privacy" className="hover:text-white/70 transition-colors">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-white/70 transition-colors">
              Terms
            </Link>
            <Link href="/data-deletion" className="hover:text-white/70 transition-colors">
              Data deletion
            </Link>
          </div>
          <p className="text-[11px] text-white/35">Lineage Community Technologies Inc.</p>
        </footer>
      </main>
    </div>
  )
}
