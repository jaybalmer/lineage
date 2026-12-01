"use client"

// One introduction: a table row that opens to the text, the notes, any staged
// stories it overlaps (read only) and the decision controls.

import Link from "next/link"
import { useState } from "react"
import { cn } from "@/lib/utils"
import { formatTimestamp } from "@/lib/mentions"
import { videoLink } from "@/lib/podcast-staging"
import type { IntroDecision, IntroListRow } from "@/lib/podcast-staging-intros"
import { ErrorLine, NodePicker, btnNeutral, btnPrimary, input, useAction } from "../staging-actions"

const BASE = "/admin/podcast/staging"
const DECISION: Record<IntroDecision, string> = { pending: "Pending", approved: "Approved", trimmed: "Trimmed" }
const STORY_DECISION = { pending: "Pending", approved: "Approved", trimmed: "Trimmed", hold_sensitive: "Held as sensitive" } as const

const pill = "inline-flex px-1.5 py-0.5 rounded border border-border-default bg-surface-2 text-[10px] text-muted whitespace-nowrap"

export function IntroRow({ row, defaultOpen }: { row: IntroListRow; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  const found = row.status === "found"
  const label = row.guest_name ?? row.episode_guest ?? row.episode_name
  return (
    <>
      <tr className="bg-surface hover:bg-surface-hover align-top">
        <td className="px-3 py-2">
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="text-left font-medium text-foreground hover:underline">
            {label}
          </button>
          <div className="text-[11px] text-muted mt-0.5 sm:hidden">
            {[row.archive_label, row.air_date].filter(Boolean).join(" \u00b7 ")}
          </div>
          <div className="flex flex-wrap gap-1 mt-1">
            {!row.guest_name && <span className={pill}>No single guest</span>}
            {found && !row.guest_node_id && <span className={pill}>Guest unresolved</span>}
            {row.subject_kind === "dedicated" && <span className={pill}>Dedicated</span>}
            {row.overlap_count > 0 && <span className={pill}>{row.overlap_count} overlapping {row.overlap_count === 1 ? "story" : "stories"}</span>}
            {row.outside_window && <span className={pill}>Past the opening</span>}
            {row.revision_pending && <span className={pill}>New seed text</span>}
          </div>
        </td>
        <td className="px-3 py-2 text-xs text-muted hidden sm:table-cell">
          <Link href={`${BASE}/episodes/${row.episode_id}`} className="hover:text-foreground hover:underline">
            {row.archive_label ?? row.episode_guest ?? row.episode_name}
          </Link>
        </td>
        <td className="px-3 py-2 text-xs text-muted tabular-nums whitespace-nowrap hidden sm:table-cell">{row.air_date}</td>
        <td className="px-3 py-2 text-xs text-muted hidden md:table-cell">{row.speaker_name}</td>
        <td className="px-3 py-2 text-xs hidden sm:table-cell">
          <span className={row.confidence === "low" ? "text-amber-600 font-semibold" : "text-muted"}>
            {found ? (row.confidence === "low" ? "Low" : "High") : "None found"}
          </span>
        </td>
        <td className="px-3 py-2 text-xs">
          <span className={cn(row.decision === "approved" ? "text-emerald-700 dark:text-emerald-300 font-semibold" : "text-muted")}>
            {found ? (row.published_intro_id ? "Published" : DECISION[row.decision]) : "\u2013"}
          </span>
        </td>
      </tr>
      {open && (
        <tr className="bg-surface">
          <td colSpan={6} className="px-3 pb-4 pt-1">
            <IntroDetail row={row} />
          </td>
        </tr>
      )}
    </>
  )
}

function IntroDetail({ row }: { row: IntroListRow }) {
  const { run, busy, error } = useAction()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState("")
  const [picking, setPicking] = useState(false)
  const act = (action: string, extra: Record<string, unknown> = {}) =>
    run(`/api/admin/podcast-staging/intros/${row.id}`, "PATCH", { action, ...extra })
  const found = row.status === "found"
  const rev = row.revision_pending

  return (
    <div className="max-w-3xl">
      {found && row.timestamp_seconds !== null && row.end_seconds !== null && (
        <p className="text-xs text-muted">
          <a href={videoLink(row.video_id, row.timestamp_seconds)} target="_blank" rel="noreferrer" className="font-mono text-[var(--accent-strong)] hover:underline">
            {formatTimestamp(row.timestamp_seconds)}
          </a>{" "}
          to <span className="font-mono">{formatTimestamp(row.end_seconds)}</span> &middot; {row.speaker_name}{" "}
          {row.subject_kind === "dedicated" ? "on" : "introducing"} {row.guest_name}
        </p>
      )}
      {!found && <p className="text-sm text-foreground">{row.reason}</p>}

      {rev && (
        <div className="my-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
          <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">A newer seed changed this introduction after it was decided.</p>
          <p className="text-sm text-foreground mt-1">{rev.status === "found" ? rev.excerpt : `None found: ${rev.reason}`}</p>
          {rev.timestamp_seconds !== null && rev.end_seconds !== null && (
            <p className="text-xs text-muted mt-1">{formatTimestamp(rev.timestamp_seconds)} to {formatTimestamp(rev.end_seconds)}, {rev.speaker_name}, {rev.confidence} confidence</p>
          )}
          <div className="flex gap-2 mt-2">
            <button type="button" disabled={busy} onClick={() => act("accept_revision")} className={btnNeutral}>Use the new version</button>
            <button type="button" disabled={busy} onClick={() => act("dismiss_revision")} className={btnNeutral}>Keep the current one</button>
          </div>
        </div>
      )}

      {found && (editing ? (
        <form
          className="mt-2"
          onSubmit={async (e) => {
            e.preventDefault()
            if (await act("edit", { excerpt: draft })) setEditing(false)
          }}
        >
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={6} maxLength={4000} aria-label="Introduction text" className={cn(input, "w-full leading-relaxed")} />
          <div className="flex gap-2 mt-2">
            <button type="submit" disabled={busy || !draft.trim()} className={btnPrimary}>Save text</button>
            <button type="button" onClick={() => setEditing(false)} className={btnNeutral}>Cancel</button>
          </div>
        </form>
      ) : (
        <p className={cn("mt-2 text-sm text-foreground/90 leading-relaxed whitespace-pre-line", row.decision === "trimmed" && "opacity-60")}>{row.excerpt}</p>
      ))}

      {row.alternates.map((a, i) => (
        <div key={i} className="mt-3 border-l-2 border-border-default pl-3">
          <p className="text-xs text-muted">
            Alternate,{" "}
            <a href={videoLink(row.video_id, a.timestamp_seconds)} target="_blank" rel="noreferrer" className="font-mono text-[var(--accent-strong)] hover:underline">{formatTimestamp(a.timestamp_seconds)}</a>, {a.speaker}
          </p>
          <p className="text-sm text-muted mt-1">{a.excerpt}</p>
        </div>
      ))}

      {row.notes && <p className="mt-2 text-xs text-muted whitespace-pre-line">Notes: {row.notes}</p>}

      {found && (
        <div className="mt-2 text-xs text-muted">
          {row.guest_node_id ? (
            <>
              Guest:{" "}
              <Link href={`${BASE}/nodes/${row.guest_node_id}`} className="text-[var(--accent-strong)] hover:underline">{row.node_name}</Link>
              {row.node_decision !== "approved" && ` (node ${row.node_decision === "hold" ? "on hold" : row.node_decision})`}
              {row.node_decision === "approved" && !row.node_subject_id && " (not in the catalog yet)"}
              {row.guest_picked && ", picked by hand"}
            </>
          ) : (
            "Guest: unresolved, pick the person."
          )}{" "}
          {!row.published_intro_id && <button type="button" onClick={() => setPicking((p) => !p)} aria-expanded={picking} className="text-[var(--accent-strong)] hover:underline">
            {picking ? "Cancel" : row.guest_node_id ? "Change" : "Pick guest"}
          </button>}
          {picking && (
            <div className="mt-1 max-w-sm">
              <NodePicker
                type="person"
                placeholder="Search staged people"
                onPick={async (h) => { if (await act("pick_guest", { node_id: h.id })) setPicking(false) }}
              />
            </div>
          )}
        </div>
      )}

      {row.overlaps.length > 0 && (
        <div className="mt-3 rounded-lg border border-border-default p-3">
          <p className="text-xs font-semibold text-foreground">Staged stories in this window</p>
          <ul className="mt-1 space-y-2">
            {row.overlaps.map((s) => (
              <li key={s.id} className="text-xs text-muted">
                <span className="font-mono">{formatTimestamp(s.timestamp_seconds)}</span>{" "}
                <span className="text-foreground">{s.title}</span> <span className={pill}>{STORY_DECISION[s.decision]}</span>
                <p className="mt-0.5">{s.excerpt}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {row.published_intro_id && (
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <span className={pill}>Published</span>
          <button type="button" disabled={busy} onClick={() => act("unpublish")} className={btnNeutral}>Unpublish</button>
        </div>
      )}

      {found && !editing && !row.published_intro_id && (
        <div className="flex flex-wrap items-center gap-2 mt-3">
          {row.decision === "approved" ? <span className={pill}>Approved</span> : (
            <button type="button" disabled={busy} onClick={() => act("approve")} className={btnPrimary}>Approve</button>
          )}
          {row.decision === "trimmed" ? <span className={pill}>Trimmed</span> : (
            <button type="button" disabled={busy} onClick={() => act("trim")} className={btnNeutral}>Trim</button>
          )}
          <button type="button" disabled={busy} onClick={() => { setDraft(row.excerpt ?? ""); setEditing(true) }} className={btnNeutral}>Edit text</button>
          {row.decision !== "pending" && (
            <button type="button" disabled={busy} onClick={() => act("restore")} className={btnNeutral}>Restore</button>
          )}
        </div>
      )}
      <ErrorLine error={error} />
    </div>
  )
}
