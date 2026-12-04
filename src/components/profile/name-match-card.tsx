"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useLineageStore, isAuthUser } from "@/store/lineage-store"
import { trackEvent } from "@/lib/analytics"
import type { NameMatch } from "@/app/api/me/name-matches/route"

// "Is this you?" card on the owner's timeline. Shown when an unclaimed person
// node shares this member's exact name slug, which usually means the member
// signed up after we had already built a placeholder for them (an FNRad guest,
// say). "That's me" files an ordinary member claim; an editor confirms it in
// /admin/claims and approval folds the node's history into this account.
// "Not me" hides that node for good on this device.

function contextLine(m: NameMatch): string {
  const parts: string[] = []
  if (m.guest_count > 0) parts.push(`${m.guest_count} podcast ${m.guest_count === 1 ? "appearance" : "appearances"}`)
  if (m.mention_count > 0) parts.push(`${m.mention_count} podcast ${m.mention_count === 1 ? "mention" : "mentions"}`)
  if (m.claim_count > 0) parts.push(`${m.claim_count} timeline ${m.claim_count === 1 ? "entry" : "entries"}`)
  return parts.length ? parts.join(", ") : "No history on it yet"
}

export function NameMatchCard() {
  const activePersonId = useLineageStore((s) => s.activePersonId)
  const authReady = useLineageStore((s) => s.authReady)
  const dismissed = useLineageStore((s) => s.triggerPrefs.name_match_dismissed)
  const setTriggerPrefs = useLineageStore((s) => s.setTriggerPrefs)

  const [matches, setMatches] = useState<NameMatch[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!authReady || !isAuthUser(activePersonId)) return
    let cancelled = false
    fetch("/api/me/name-matches")
      .then((r) => (r.ok ? r.json() : { matches: [] }))
      .then((d: { matches?: NameMatch[] }) => {
        if (!cancelled) setMatches(d.matches ?? [])
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [authReady, activePersonId])

  const visible = matches.filter((m) => !(dismissed ?? []).includes(m.id))
  if (visible.length === 0) return null

  async function claim(m: NameMatch) {
    setBusyId(m.id)
    setError(null)
    try {
      const res = await fetch("/api/claim-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          node_id: m.id,
          evidence_notes: "Same-name match suggested on the member's own timeline.",
        }),
      })
      // 409 = already an open claim; either way it is now with an editor.
      if (res.ok || res.status === 409) {
        setMatches((prev) => prev.map((x) => (x.id === m.id ? { ...x, open_claim_status: "pending" } : x)))
        trackEvent("invite", "name_match_claimed", { node_id: m.id }, { actorId: activePersonId ?? undefined })
      } else {
        const d = (await res.json().catch(() => ({}))) as { error?: string }
        setError(d.error ?? "Something went wrong. Try again in a moment.")
      }
    } catch {
      setError("Something went wrong. Try again in a moment.")
    } finally {
      setBusyId(null)
    }
  }

  function dismiss(m: NameMatch) {
    setTriggerPrefs({ name_match_dismissed: [...(dismissed ?? []), m.id] })
    trackEvent("invite", "name_match_dismissed", { node_id: m.id }, { actorId: activePersonId ?? undefined })
  }

  return (
    <div className="space-y-3 mb-6">
      {visible.map((m) => (
        <div
          key={m.id}
          className="rounded-xl border border-violet-700/30 bg-violet-500/10 px-4 py-3"
        >
          {m.open_claim_status ? (
            <div className="text-sm text-foreground">
              <span className="font-semibold">Sent for review.</span>{" "}
              An editor will confirm it&apos;s you, then the history on{" "}
              <Link href={`/people/${m.id}`} className="text-accent-strong hover:underline">
                {m.display_name}
              </Link>{" "}
              moves onto your timeline.
            </div>
          ) : (
            <>
              <div className="text-sm text-foreground">
                <span className="font-semibold">Is this you?</span>{" "}
                There&apos;s an unclaimed profile for{" "}
                <Link href={`/people/${m.id}`} className="text-accent-strong hover:underline">
                  {m.display_name}
                </Link>
                .
              </div>
              <div className="text-xs text-muted mt-0.5">{contextLine(m)}</div>
              <div className="flex items-center gap-2 mt-3">
                <button
                  type="button"
                  onClick={() => claim(m)}
                  disabled={busyId === m.id}
                  className="px-3 py-1.5 rounded-lg bg-accent text-white text-xs font-semibold hover:opacity-90 disabled:opacity-60"
                >
                  {busyId === m.id ? "Sending…" : "That's me"}
                </button>
                <button
                  type="button"
                  onClick={() => dismiss(m)}
                  disabled={busyId === m.id}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-muted hover:text-foreground"
                >
                  Not me
                </button>
              </div>
            </>
          )}
        </div>
      ))}
      {error && <div className="text-xs text-red-600">{error}</div>}
    </div>
  )
}
