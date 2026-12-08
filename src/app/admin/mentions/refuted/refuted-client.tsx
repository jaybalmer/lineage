"use client"

import { useState } from "react"
import { CommunityLink } from "@/components/ui/community-link"
import { entityHref } from "@/lib/entity-links"
import { SearchPicker } from "@/components/ui/search-picker"
import { useLineageStore } from "@/store/lineage-store"
import { formatTimestamp } from "@/lib/mentions"
import { cn } from "@/lib/utils"

export type RefutedRow = {
  id: string
  episode_event_id: string
  episode: string
  seconds: number | null
  story_title: string | null
  excerpt: string | null
  year: number | null
  subject_id: string
  /** The member who said "Not me". */
  subject: string
  refuted_at: string
  /** The copy handed on to the rider it really is, if any. */
  copy: { id: string; subject_id: string; name: string; confirmed: boolean; published: boolean } | null
}

type Local = { busy?: boolean; error?: string; note?: string; republished?: boolean; copyName?: string }

const day = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" })

export function RefutedMentionsClient({ rows }: { rows: RefutedRow[] }) {
  const [show, setShow] = useState<"unclaimed" | "all">("unclaimed")
  const [local, setLocal] = useState<Record<string, Local>>({})
  const [picking, setPicking] = useState<string | null>(null)
  const { catalog, catalogLoaded } = useLineageStore()
  const patch = (id: string, p: Local) => setLocal((l) => ({ ...l, [id]: { ...l[id], ...p } }))

  const handed = (r: RefutedRow) => Boolean(r.copy || local[r.id]?.copyName)
  const unclaimedN = rows.filter((r) => !handed(r) && !local[r.id]?.republished).length
  const shown = show === "all" ? rows : rows.filter((r) => !r.copy)

  const post = async (r: RefutedRow, body: Record<string, unknown>) => {
    patch(r.id, { busy: true, error: undefined, note: undefined })
    const res = await fetch("/api/admin/mentions/refuted", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: r.id, ...body }),
    }).catch(() => null)
    const d = ((await res?.json().catch(() => null)) ?? {}) as { error?: string; handed_on?: "sent" | "already_there"; handed_to?: string; republished?: boolean }
    if (!res?.ok) {
      patch(r.id, { busy: false, error: d.error ?? "That did not go through." })
      return
    }
    if (d.republished) patch(r.id, { busy: false, republished: true, note: `Published again on ${r.subject}'s record.` })
    else if (d.handed_on === "sent") patch(r.id, { busy: false, copyName: d.handed_to, note: `Sent on to ${d.handed_to}.` })
    else patch(r.id, { busy: false, note: `${d.handed_to} is already on this moment. Nothing was added.` })
  }

  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Which refuted mentions to show">
        {(["unclaimed", "all"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={show === k}
            onClick={() => setShow(k)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs",
              show === k ? "border-accent bg-accent-tint text-foreground" : "border-border-default text-foreground hover:bg-surface-hover",
            )}
          >
            {k === "unclaimed" ? `Unclaimed ${unclaimedN}` : `All ${rows.length}`}
          </button>
        ))}
        <span className="text-xs text-muted">{unclaimedN} still need a rider</span>
      </div>

      {shown.length === 0 ? (
        <p className="mt-8 text-sm text-muted">{rows.length ? "Every refuted mention has been handed on." : "No member has said “Not me” yet."}</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {shown.map((r) => {
            const l = local[r.id] ?? {}
            const copyName = r.copy?.name ?? l.copyName
            return (
              <li key={r.id} className={cn("rounded-xl border border-border-default bg-surface p-4", l.republished && "opacity-60")}>
                <p className="text-xs text-muted">
                  <CommunityLink href={entityHref(r.episode_event_id, "event", catalog)} className="hover:text-foreground hover:underline">{r.episode}</CommunityLink>
                  {r.seconds !== null ? `, at ${formatTimestamp(r.seconds)}` : ""}
                  {` · ${r.year ?? "no year"}`}
                </p>
                {r.story_title && <p className="mt-0.5 text-sm font-semibold text-foreground">{r.story_title}</p>}
                {r.excerpt && <p className="mt-0.5 text-xs leading-relaxed text-foreground">{r.excerpt}</p>}
                <p className="mt-2 text-xs text-muted">
                  <span className="font-medium text-foreground">{r.subject}</span> said not me on {day(r.refuted_at)}.{" "}
                  {copyName ? (
                    <span>
                      Handed on to <span className="font-medium text-foreground">{copyName}</span>
                      {r.copy?.confirmed ? ", who confirmed it" : ""}
                      {r.copy && !r.copy.published ? " (that copy is now draft)" : ""}.
                    </span>
                  ) : (
                    <span>Unclaimed.</span>
                  )}
                </p>
                {!l.republished && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {!copyName && (
                      <button
                        type="button"
                        disabled={l.busy}
                        onClick={() => setPicking(picking === r.id ? null : r.id)}
                        className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40"
                      >
                        Reassign
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={l.busy}
                      onClick={() => {
                        if (confirm(`Publish this mention on ${r.subject}'s record again? Use this only if the refute was a mistake.`)) void post(r, { action: "republish" })
                      }}
                      className="rounded-lg border border-border-default px-3 py-1.5 text-xs text-foreground hover:bg-surface-hover disabled:opacity-40"
                    >
                      Re-publish to {r.subject}
                    </button>
                  </div>
                )}
                {picking === r.id && !copyName && (
                  <div className="mt-3 max-w-sm">
                    <SearchPicker
                      items={catalog.people.filter((p) => p.id !== r.subject_id).map((p) => ({ id: p.id, label: p.display_name }))}
                      selected={[]}
                      single
                      onToggle={(pid) => {
                        setPicking(null)
                        void post(r, { action: "reassign", person_id: pid })
                      }}
                      getLabel={(p) => p.label}
                      placeholder="Search riders"
                      loading={!catalogLoaded}
                    />
                  </div>
                )}
                {l.note && <p className="mt-2 text-xs text-foreground" role="status">{l.note}</p>}
                {l.error && <p className="mt-2 text-xs text-red-600" role="alert">{l.error}</p>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
