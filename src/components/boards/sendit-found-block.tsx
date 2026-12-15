"use client"
// Send It DB Part B (B4): "Found on Send It DB" inside the Add a new board
// form. As the rider types brand and model (and year), look them up (300 ms
// after the last keystroke, bare year as typed) and show picture cards. Tapping
// one finds or creates the Linestry board on the server (POST
// /api/senditdb/pick) and hands its id back like the manual path does.
// Renders nothing when Send It DB has nothing or is unavailable.

import { useEffect, useState } from "react"
import { useLineageStore } from "@/store/lineage-store"
import { senditLookup, senditPick } from "@/lib/use-sendit"
import { SENDIT_CREDIT, senditTargetLabel, type SenditBoard } from "@/lib/senditdb-shared"
import { cn } from "@/lib/utils"

export function SenditFoundBlock({
  brand,
  model,
  year,
  onPicked,
}: {
  brand: string
  model: string
  year: number | null
  onPicked: (boardId: string) => void
}) {
  const addSavedBoard = useLineageStore((s) => s.addSavedBoard)
  const awardFeedback = useLineageStore((s) => s.awardFeedback)
  const [matches, setMatches] = useState<SenditBoard[]>([])
  const [busy, setBusy] = useState<number | null>(null)
  const [needsYear, setNeedsYear] = useState<number | null>(null)

  useEffect(() => {
    let live = true
    const t = setTimeout(() => {
      if (brand.trim().length < 2 || model.trim().length < 2) {
        setMatches([]); setNeedsYear(null)
        return
      }
      senditLookup(brand, model, year ? String(year) : null).then((r) => {
        if (!live) return
        setMatches(r.unavailable ? [] : r.matches)
        setNeedsYear(null)
      })
    }, 300)
    return () => { live = false; clearTimeout(t) }
  }, [brand, model, year])

  if (!matches.length) return null

  const pick = async (m: SenditBoard) => {
    setBusy(m.id)
    const res = await senditPick(m.id)
    setBusy(null)
    if (!res.ok) {
      // D18: Send It DB does not know the season; the rider adds it by hand.
      if (res.reason === "season_unknown") setNeedsYear(m.id)
      return
    }
    addSavedBoard(res.board)
    if (res.created) awardFeedback(res.tokens_awarded)
    onPicked(res.board.id)
  }

  const exact = matches.filter((m) => m.match !== "partial")
  const partial = matches.filter((m) => m.match === "partial")

  const card = (m: SenditBoard) => {
    const label = senditTargetLabel(m.target)
    return (
      <button
        key={m.id}
        type="button"
        disabled={busy !== null}
        onClick={() => pick(m)}
        className={cn(
          "shrink-0 w-28 rounded-lg border border-border-default hover:border-foreground/40 p-1.5 text-left",
          busy === m.id && "opacity-60",
        )}
      >
        {m.thumbUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={m.thumbUrl} alt={`${m.brand} ${m.model}`} className="w-full h-24 rounded object-contain bg-white p-1"
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden" }} />
        ) : (
          <div className="w-full h-24 rounded bg-surface-2" />
        )}
        <div className="mt-1 text-[11px] leading-tight text-foreground line-clamp-2">{m.brand} {m.model}</div>
        <div className="text-[10px] text-muted">
          {m.season || "Season unknown on Send It DB"}{label ? ` · ${label}` : ""}
        </div>
        {needsYear === m.id && (
          <div className="text-[10px] text-amber-700 mt-0.5">Add it below with a year</div>
        )}
      </button>
    )
  }

  return (
    <div className="rounded-xl border border-border-default bg-surface p-3 space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-sm font-semibold text-foreground">Found on Send It DB</div>
        <span className="text-[11px] text-muted">{SENDIT_CREDIT}</span>
      </div>
      {exact.length > 0 && <div className="flex gap-2 overflow-x-auto pb-1">{exact.map(card)}</div>}
      {partial.length > 0 && (
        <div>
          <div className="text-[11px] text-muted mb-1">Did you mean</div>
          <div className="flex gap-2 overflow-x-auto pb-1">{partial.map(card)}</div>
        </div>
      )}
      <div className="text-[11px] text-muted pt-1">Not on Send It DB? Add it yourself below.</div>
    </div>
  )
}
