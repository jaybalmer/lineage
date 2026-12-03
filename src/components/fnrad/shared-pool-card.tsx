// The shared pool card. One strong, simple message: add stories, earn a share
// of the pool, it closes on the snapshot date. Built as a near-square poster
// (big number, one line, one date) so it doubles as the reference for the
// Instagram posts.
//
// Reads the equity constants, never a literal count or date. No "use client":
// the server hub passes an href, the client brand page may pass onAction.

import Link from "next/link"
import { BrandMark } from "@/components/ui/brand-mark"
import { EQUITY_POOL_SHARES, EQUITY_SNAPSHOT_LABEL } from "@/lib/equity-offer"

const displayFont = { fontFamily: "var(--font-display)" }

export function SharedPoolCard({
  actionLabel = "Add a story",
  actionHref,
  onAction,
  className,
}: {
  actionLabel?: string
  /** Where the primary button goes. Ignored when onAction is set. */
  actionHref?: string
  /** Client callers only: run this instead of navigating. */
  onAction?: () => void
  className?: string
}) {
  const btn =
    "inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-[#1E3A8A] transition-opacity hover:opacity-90"

  return (
    <div className={className}>
      <section
        aria-label="The shared pool"
        className="relative isolate flex h-full min-h-[340px] flex-col overflow-hidden rounded-2xl p-6 text-white sm:p-7"
        style={{ background: "linear-gradient(155deg, #3B82F6 0%, #2563EB 50%, #1E3A8A 100%)" }}
      >
        {/* Watermark */}
        <div className="pointer-events-none absolute -bottom-10 -right-8 -z-10 opacity-[0.14]" aria-hidden="true">
          <BrandMark size={220} color="#ffffff" dotColor="#ffffff" title="" />
        </div>

        <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-white/75">The shared pool</div>

        <div className="mt-4 leading-none" style={displayFont}>
          <span className="block text-6xl font-extrabold tracking-tight sm:text-7xl">
            {EQUITY_POOL_SHARES.toLocaleString("en-US")}
          </span>
          <span className="mt-1 block text-2xl font-extrabold tracking-tight text-white/85">shares</span>
        </div>

        <p className="mt-5 max-w-[22ch] text-xl font-bold leading-snug" style={displayFont}>
          Earn a share of the pool by adding stories.
        </p>

        <div className="mt-auto pt-6">
          <div className="mb-5 inline-flex items-baseline gap-2 rounded-full bg-black/20 px-3.5 py-1.5">
            <span className="text-[10px] font-bold uppercase tracking-widest text-white/70">Closes</span>
            <span className="text-sm font-bold">{EQUITY_SNAPSHOT_LABEL}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {onAction ? (
              <button type="button" onClick={onAction} className={btn}>
                {actionLabel} <span aria-hidden="true">&rarr;</span>
              </button>
            ) : actionHref ? (
              <Link href={actionHref} className={btn}>
                {actionLabel} <span aria-hidden="true">&rarr;</span>
              </Link>
            ) : null}
            <Link href="/equity" className="text-sm font-semibold text-white/80 transition-colors hover:text-white">
              How it works
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
