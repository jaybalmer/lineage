// Partner campaign module (FNRad Surface Reconciliation brief, 3c).
//
// Renders on the light brand-page ground in place of the generic curated
// contribute module when a founding-tier media org has a PARTNER_CAMPAIGNS
// entry. Client-safe leaf: links plus one callback (Contribute a story, wired to
// the page's existing handleContribute), no fetch. The challenge moved out to
// the shared LatestEpisodeCard (2026-12-02), so this is now the small
// "Season 12, presented by Linestry" card.

import Link from "next/link"
import type { PartnerCampaign } from "@/lib/partner-campaigns"

export function PartnerCampaignModule({
  campaign,
  brandColor,
  onContribute,
}: {
  campaign: PartnerCampaign
  brandColor: string
  onContribute: () => void
}) {
  return (
    <section className="h-full rounded-2xl p-5 sm:p-6 bg-surface border" style={{ borderColor: `${brandColor}40` }}>
      {/* Kicker */}
      <p className="text-[10px] font-semibold uppercase tracking-widest mb-2" style={{ color: brandColor }}>
        {campaign.kicker}
      </p>

      {/* Headline */}
      <h2 className="text-lg text-foreground mb-1.5" style={{ fontFamily: "var(--font-wordmark)" }}>
        {campaign.headline}
      </h2>

      {/* Body */}
      <p className="text-sm text-muted font-light max-w-xl mb-4 leading-relaxed">
        {campaign.body}
      </p>

      {/* Link row */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <Link href={campaign.hubHref} className="font-medium hover:opacity-80 transition-opacity" style={{ color: brandColor }}>
          {campaign.hubLabel} <span aria-hidden="true">&rarr;</span>
        </Link>
        {campaign.archiveHref && (
          <Link href={campaign.archiveHref} className="font-medium hover:opacity-80 transition-opacity" style={{ color: brandColor }}>
            {campaign.archiveLabel ?? "Explore the archive"} <span aria-hidden="true">&rarr;</span>
          </Link>
        )}
        <a
          href={campaign.listenHref}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-muted hover:text-foreground transition-colors"
        >
          {campaign.listenLabel} <span aria-hidden="true">&rarr;</span>
        </a>
        <button
          onClick={onContribute}
          className="font-medium text-muted hover:text-foreground transition-colors"
        >
          Contribute a story
        </button>
      </div>
    </section>
  )
}
