"use client"

import { useCallback, useEffect, useState } from "react"
import { cn, formatSmartDate } from "@/lib/utils"
import type { InvitedRow } from "@/lib/story-guide-invited"

// Invited tab on /admin/users (Story Guide first testers brief, Piece D).
// One row per invited person who has not signed up, with Resend, Copy link and
// a Gift Story Guide toggle, plus an "Invite someone" box. No em dashes.

const thCls = "px-3 py-2 text-left text-[11px] font-semibold text-muted uppercase tracking-widest"
const cellCls = "px-3 py-2 text-sm"

type NodeHit = { id: string; display_name: string; node_status: string; invite_email: string | null }

const KIND_LABEL: Record<InvitedRow["kind"], string> = {
  admin: "Admin invite",
  member: "Member invite",
  gift: "Gift only",
}

function copyLinkFor(row: InvitedRow, origin: string): string {
  // Gifted people go straight to the guide page: signed out, it shows its own
  // sign-in card rather than sending them through onboarding.
  if (row.gifted) return `${origin}/me/story-guide`
  if (row.claim_token) return `${origin}/claim/${row.claim_token}`
  if (row.person_id) return `${origin}/people/${row.person_id}`
  return `${origin}/onboarding`
}

export function InvitedTab() {
  const [rows, setRows] = useState<InvitedRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ key: string; text: string; ok: boolean } | null>(null)

  const fetchRows = useCallback(async (): Promise<{ rows?: InvitedRow[]; error?: string }> => {
    const res = await fetch("/api/admin/invited")
    return res.json()
  }, [])

  const apply = useCallback((d: { rows?: InvitedRow[]; error?: string }) => {
    if (d.error) setLoadError(d.error)
    else setRows(d.rows ?? [])
    setLoading(false)
  }, [])

  const load = useCallback(() => {
    setLoadError(null)
    return fetchRows().then(apply)
  }, [fetchRows, apply])

  useEffect(() => {
    let cancelled = false
    fetchRows().then((d) => { if (!cancelled) apply(d) })
    return () => { cancelled = true }
  }, [fetchRows, apply])

  function flash(key: string, text: string, ok: boolean) {
    setMsg({ key, text, ok })
    setTimeout(() => setMsg((m) => (m?.key === key ? null : m)), 3000)
  }

  async function post(url: string, body: unknown): Promise<{ ok?: boolean; error?: string }> {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    return res.json().catch(() => ({ error: "Error" }))
  }

  async function resend(row: InvitedRow) {
    if (!row.person_id) return
    setBusyKey(row.key)
    const d = await post("/api/admin/invite-node", { node_id: row.person_id, email: row.email, gift_story_guide: row.gifted })
    setBusyKey(null)
    flash(row.key, d.ok ? "✓ Sent" : d.error ?? "Error", !!d.ok)
  }

  async function toggleGift(row: InvitedRow) {
    setBusyKey(row.key)
    const d = await post("/api/admin/story-guide-gift", { email: row.email, person_id: row.person_id, enabled: !row.gifted })
    setBusyKey(null)
    flash(row.key, d.ok ? (row.gifted ? "✓ Gift removed" : "✓ Gifted") : d.error ?? "Error", !!d.ok)
    if (d.ok) void load()
  }

  async function copy(row: InvitedRow) {
    try {
      await navigator.clipboard.writeText(copyLinkFor(row, window.location.origin))
      flash(row.key, "✓ Link copied", true)
    } catch {
      flash(row.key, "Copy failed", false)
    }
  }

  return (
    <div>
      <InviteBox onDone={load} post={post} />

      {loading ? (
        <div className="py-12 text-center text-muted text-sm">Loading invites…</div>
      ) : loadError ? (
        <div className="py-12 text-center space-y-2">
          <p className="text-red-400 text-sm">Error loading invites</p>
          <p className="text-muted text-xs">{loadError}</p>
          <button onClick={load} className="text-blue-400 text-xs underline mt-2">Retry</button>
        </div>
      ) : (
        <div className="rounded-xl border border-border-default overflow-hidden">
          <table className="w-full">
            <thead className="bg-surface border-b border-border-default">
              <tr>
                <th className={thCls}>Name</th>
                <th className={thCls}>Invited by</th>
                <th className={thCls}>Invited on</th>
                <th className={thCls}>Story Guide</th>
                <th className={cn(thCls, "text-right")}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const rowMsg = msg?.key === r.key ? msg : null
                const busy = busyKey === r.key
                return (
                  <tr key={r.key} className={cn("border-b border-border-default last:border-0", i % 2 === 0 ? "bg-background" : "bg-surface/40")}>
                    <td className={cellCls}>
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-foreground">{r.name ?? "No archive entry"}</span>
                        <span className="text-[9px] px-1.5 py-0.5 rounded-full border border-border-default text-muted">{KIND_LABEL[r.kind]}</span>
                        {r.expired && <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-red-900/30 border border-red-700/40 text-red-400">Expired</span>}
                      </div>
                      <div className="text-[11px] text-muted">{r.email}</div>
                    </td>
                    <td className={cn(cellCls, "text-muted text-xs")}>{r.invited_by ?? "Unknown"}</td>
                    <td className={cn(cellCls, "text-muted text-xs")}>{r.invited_on ? formatSmartDate(r.invited_on.slice(0, 10)) : "Unknown"}</td>
                    <td className={cellCls}>
                      <button
                        onClick={() => toggleGift(r)}
                        disabled={busy}
                        title={r.gifted ? "Take the Story Guide gift back" : "Gift the Story Guide to this email"}
                        className={cn(
                          "px-2 py-0.5 rounded border text-[10px] transition-colors disabled:opacity-40",
                          r.gifted
                            ? "border-violet-700/50 text-violet-400 hover:bg-red-900/20 hover:text-red-400 hover:border-red-700/50"
                            : "border-border-default text-muted hover:border-violet-700/50 hover:text-violet-400",
                        )}
                      >
                        {r.gifted ? "✓ Gifted" : "+ Gift"}
                      </button>
                    </td>
                    <td className={cn(cellCls, "text-right")}>
                      {rowMsg ? (
                        <span className={cn("text-xs", rowMsg.ok ? "text-green-400" : "text-red-400")}>{rowMsg.text}</span>
                      ) : (
                        <div className="flex items-center gap-1 justify-end">
                          {r.kind === "admin" && (
                            <button
                              onClick={() => resend(r)}
                              disabled={busy}
                              className="px-2.5 py-1 text-[11px] rounded border border-border-default text-muted hover:text-foreground hover:bg-surface-hover transition-colors disabled:opacity-40"
                            >
                              {busy ? "…" : "Resend"}
                            </button>
                          )}
                          <button
                            onClick={() => copy(r)}
                            className="px-2.5 py-1 text-[11px] rounded border border-border-default text-muted hover:text-foreground hover:bg-surface-hover transition-colors"
                          >
                            Copy link
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-10 text-center text-sm text-muted">Nobody is waiting on an invite.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-4 text-[10px] text-muted">
        Resend is for admin invites. Member invites keep their own claim link: use Copy link. A gifted person opens the guide as soon as they sign in with the gifted email.
      </p>
    </div>
  )
}

function InviteBox({ onDone, post }: {
  onDone: () => void
  post: (url: string, body: unknown) => Promise<{ ok?: boolean; error?: string }>
}) {
  const [q, setQ] = useState("")
  const [hits, setHits] = useState<NodeHit[]>([])
  const [picked, setPicked] = useState<NodeHit | null>(null)
  const [email, setEmail] = useState("")
  const [gift, setGift] = useState(true)
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null)

  useEffect(() => {
    if (picked || q.trim().length < 2) return
    let cancelled = false
    const t = setTimeout(() => {
      fetch(`/api/admin/invite-node?q=${encodeURIComponent(q.trim())}`)
        .then((r) => r.json())
        .then((d: NodeHit[] | { error?: string }) => { if (!cancelled) setHits(Array.isArray(d) ? d : []) })
        .catch(() => {})
    }, 250)
    return () => { cancelled = true; clearTimeout(t) }
  }, [q, picked])

  function pick(h: NodeHit) {
    setPicked(h)
    setHits([])
    setQ(h.display_name)
    if (h.invite_email && !email) setEmail(h.invite_email)
  }

  async function send() {
    const e = email.trim().toLowerCase()
    if (!e.includes("@")) { setResult({ text: "Add a valid email.", ok: false }); return }
    if (!picked && !gift) { setResult({ text: "Pick an archive entry, or tick Gift Story Guide for an email-only gift.", ok: false }); return }
    setSending(true)
    setResult(null)
    const d = picked
      ? await post("/api/admin/invite-node", { node_id: picked.id, email: e, gift_story_guide: gift })
      : await post("/api/admin/story-guide-gift", { email: e, enabled: true })
    setSending(false)
    if (!d.ok) { setResult({ text: d.error ?? "Error", ok: false }); return }
    setResult({
      text: picked
        ? `✓ Invite sent to ${e}${gift ? " with the Story Guide" : ""}.`
        : `✓ Story Guide gifted to ${e}. No email sent: send them the link yourself.`,
      ok: true,
    })
    setPicked(null); setQ(""); setEmail("")
    onDone()
  }

  return (
    <div className="mb-5 rounded-xl border border-border-default bg-surface p-4">
      <div className="text-xs font-semibold text-foreground mb-2">Invite someone</div>
      <div className="flex flex-wrap items-start gap-2">
        <div className="relative">
          <input
            value={q}
            onChange={(e) => { setQ(e.target.value); setPicked(null); if (e.target.value.trim().length < 2) setHits([]) }}
            placeholder="Archive name (optional)"
            className="bg-background border border-border-default rounded-lg px-3 py-2 text-sm text-foreground placeholder-zinc-600 focus:outline-none focus:border-blue-500 w-56"
          />
          {hits.length > 0 && (
            <div className="absolute z-20 mt-1 w-72 rounded-lg border border-border-default bg-background shadow-lg max-h-64 overflow-auto">
              {hits.map((h) => (
                <button key={h.id} onClick={() => pick(h)} className="block w-full px-3 py-2 text-left text-sm hover:bg-surface-hover">
                  <span className="text-foreground">{h.display_name}</span>
                  {h.invite_email && <span className="ml-2 text-[10px] text-muted">invited: {h.invite_email}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email"
          type="email"
          className="bg-background border border-border-default rounded-lg px-3 py-2 text-sm text-foreground placeholder-zinc-600 focus:outline-none focus:border-blue-500 w-60"
        />
        <label className="flex items-center gap-1.5 text-xs text-muted cursor-pointer select-none py-2">
          <input type="checkbox" checked={gift} onChange={(e) => setGift(e.target.checked)} className="accent-blue-500" />
          Gift Story Guide
        </label>
        <button
          onClick={send}
          disabled={sending}
          className="px-3 py-2 rounded-lg bg-accent text-white text-sm font-semibold hover:bg-accent-strong disabled:opacity-50"
        >
          {sending ? "Sending…" : "Send"}
        </button>
      </div>
      <p className="mt-2 text-[10px] text-muted">
        {picked ? `Inviting ${picked.display_name}. The email links straight to ${gift ? "the Story Guide" : "their profile"}.` : "No archive entry picked: ticking Gift Story Guide gifts the email only and sends nothing."}
      </p>
      {result && <p className={cn("mt-2 text-xs", result.ok ? "text-green-400" : "text-red-400")}>{result.text}</p>}
    </div>
  )
}
