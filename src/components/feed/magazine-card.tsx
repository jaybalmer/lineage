"use client"

// One person in one magazine issue, on their timeline. Every line links to the
// page in the publisher's own flipbook; no page images are shown here.
// Compact like MentionRow, not a .postcard: a pointer, not an authored moment.

import { useState } from "react"
import Link from "next/link"
import { CommunityLink } from "@/components/ui/community-link"
import { useLineageStore } from "@/store/lineage-store"
import { usePersonHref } from "@/lib/use-person-href"
import { creditLead, leadItem, summarizeCredits } from "@/lib/magazine-credits"
import type { MagazineCredit, MagazineIssueCredits } from "@/lib/magazine-credits"

/** Lines shown before "Show all": enough to see the credit without a click. */
const PREVIEW = 3

type OwnState = "open" | "confirmed" | "refuted"

export function MagazineCard({ entry, isOwn = false }: { entry: MagazineIssueCredits; isOwn?: boolean }) {
  const [open, setOpen] = useState(false)
  // Kept here, not in OwnCardActions, so the answer survives closing the card.
  const [own, setOwn] = useState<OwnState>(entry.confirmed ? "confirmed" : "open")
  const lead = leadItem(entry.credits)
  const more = entry.credits.length > PREVIEW
  const lines = open || !more ? entry.credits : entry.credits.slice(0, PREVIEW)
  return (
    <section className="rounded-xl border border-border-default bg-surface px-4 py-3 mb-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" className="flex-shrink-0 text-fuchsia-500">
          <path d="M12 6c-2-1.5-5-2-9-2v14c4 0 7 .5 9 2 2-1.5 5-2 9-2V4c-4 0-7 .5-9 2zM12 6v14" />
        </svg>
        {entry.href ? (
          <CommunityLink href={entry.href} className="font-semibold text-foreground hover:underline">{entry.title}</CommunityLink>
        ) : (
          <span className="font-semibold text-foreground">{entry.title}</span>
        )}
        <span className="text-xs text-muted">{entry.date_label}</span>
      </div>
      <h3 className="mt-1.5 text-base font-bold leading-snug text-foreground">{lead.item_title}</h3>
      <p className="mt-0.5 text-xs text-muted">{summarizeCredits(entry.credits)}</p>

      <ul className="mt-2 divide-y divide-border-default border-t border-border-default">
        {lines.map((c) => (
          <CreditLine key={c.id} credit={c} leadItemId={lead.item_id} />
        ))}
      </ul>
      {more && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="mt-1 py-1.5 text-xs font-medium text-accent-strong hover:underline"
        >
          {open ? "Show less" : `Show all ${entry.credits.length}`}
        </button>
      )}
      {isOwn && <OwnCardActions slug={entry.slug} state={own} setState={setOwn} />}
    </section>
  )
}

function CreditLine({ credit: c, leadItemId }: { credit: MagazineCredit; leadItemId: string }) {
  const personHref = usePersonHref()
  const people = useLineageStore((s) => s.catalog.people)
  const linked = c.with_person_id !== null && people.some((p) => p.id === c.with_person_id)
  const photo = c.role === "in_photo" || c.role === "took_photo"
  // Only name the article when it is not the one in the card's heading.
  const where = c.item_id === leadItemId ? null : c.item_title
  return (
    <li className="flex items-center gap-2.5 py-1 text-sm text-foreground">
      <span aria-hidden="true" className="flex-shrink-0 text-muted">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {photo ? (
            <>
              <path d="M3 8h4l2-3h6l2 3h4v11H3z" />
              <circle cx="12" cy="13" r="3.5" />
            </>
          ) : (
            <path d="M5 4h14v16H5zM9 9h6M9 13h6" />
          )}
        </svg>
      </span>
      <span className="min-w-0 flex-1 leading-snug">
        {creditLead(c)}
        {c.with_name && (
          <>
            {" "}
            {linked ? (
              <Link href={personHref(c.with_person_id!)} className="font-semibold text-accent-strong hover:underline">
                {c.with_name}
              </Link>
            ) : (
              <span className="font-semibold">{c.with_name}</span>
            )}
          </>
        )}
        {c.taken_year && <> <span className="whitespace-nowrap text-xs text-muted">taken {c.taken_year}</span></>}
        {where && <span className="text-xs text-muted"> · {where}</span>}
      </span>
      <a
        href={c.page_url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open page ${c.page_label} in the magazine`}
        className="flex min-h-9 flex-shrink-0 items-center whitespace-nowrap text-xs font-semibold text-accent-strong hover:underline"
      >
        p. {c.page_label} ↗
      </a>
    </li>
  )
}

function OwnCardActions({ slug, state, setState }: { slug: string; state: OwnState; setState: (s: OwnState) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const act = async (action: "confirm" | "refute" | "undo") => {
    const before = state
    setState(action === "confirm" ? "confirmed" : action === "refute" ? "refuted" : "open")
    setBusy(true)
    setError(null)
    const res = await fetch("/api/me/magazine-credits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ issue_slug: slug, action }),
    }).catch(() => null)
    setBusy(false)
    if (!res?.ok) {
      setState(before)
      setError("That did not go through.")
    }
  }

  const button = "min-h-9 rounded-lg border border-border-default bg-background px-3 text-xs font-semibold text-foreground hover:bg-surface-hover disabled:opacity-40"
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border-default pt-2.5">
      <span className="flex-1 text-xs text-muted" role="status">
        {state === "open" ? "Is this you?" : state === "confirmed" ? "✓ Confirmed" : "Taken off your profile"}
      </span>
      {state === "open" ? (
        <>
          <button type="button" disabled={busy} onClick={() => act("confirm")} className={button}>That&rsquo;s me</button>
          <button type="button" disabled={busy} onClick={() => act("refute")} className={button}>Not me</button>
        </>
      ) : (
        <button type="button" disabled={busy} onClick={() => act("undo")} className={button}>Undo</button>
      )}
      {error && <span className="w-full text-xs text-sg-bad" role="alert">{error}</span>}
    </div>
  )
}
