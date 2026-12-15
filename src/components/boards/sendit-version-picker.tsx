"use client"
// Send It DB Part B (B3): "Which one exactly?" under a chosen Linestry board.
// Shows the Send It DB record(s) for the board's season as picture cards and
// the colourways as picture chips, with "Not sure" last. Renders nothing at all
// when Send It DB has nothing or is unavailable, so the surface looks exactly
// as it does today (D6, D9).
//
// A card for the same board (same model year, same model once audience words
// are dropped) only sets the pick. Any other card (another season, a "Did you
// mean" model) is picked through POST /api/senditdb/pick, which finds or
// creates that Linestry board, and the parent swaps to it via onSwapBoard.

import { useEffect, useRef, useState } from "react"
import type { Board } from "@/types"
import {
  SENDIT_CREDIT,
  modelYearOfSeason,
  modelsEquivalent,
  senditTargetLabel,
  toSenditSeason,
  type SenditBoard,
} from "@/lib/senditdb-shared"
import { senditLookup, senditPick } from "@/lib/use-sendit"
import { useLineageStore } from "@/store/lineage-store"
import { cn } from "@/lib/utils"

export type SenditPickValue = { senditdb_id: number; variant_key: string | null } | null

function sameBoard(board: Board, m: SenditBoard): boolean {
  return modelYearOfSeason(m.season) === board.model_year && modelsEquivalent(m.model, board.model)
}

function Thumb({ src, alt, className }: { src: string | null; alt: string; className?: string }) {
  const [broken, setBroken] = useState(false)
  if (!src || broken) {
    return (
      <div className={cn("flex items-center justify-center bg-surface-2 text-[10px] text-muted text-center px-1 leading-tight", className)}>
        {alt}
      </div>
    )
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} onError={() => setBroken(true)} className={cn("object-contain bg-white p-1", className)} />
}

export function SendItVersionPicker({
  board,
  value,
  onChange,
  onSwapBoard,
  compact = false,
}: {
  board: Board
  value: SenditPickValue
  onChange: (v: SenditPickValue) => void
  /** Called when the rider picks a record that belongs to another Linestry board. */
  onSwapBoard?: (next: Board, pick: SenditPickValue) => void
  /** Collapse to a one-line summary until opened (several boards selected). */
  compact?: boolean
}) {
  const addSavedBoard = useLineageStore((s) => s.addSavedBoard)
  const awardFeedback = useLineageStore((s) => s.awardFeedback)
  // Lookup state is tagged with the board it belongs to, so a board change shows
  // nothing until its own answer arrives (no stale cards, no reset in the effect).
  const [found, setFound] = useState<{ boardId: string; matches: SenditBoard[]; otherSeasons: number; showingOther: boolean }>(
    { boardId: "", matches: [], otherSeasons: 0, showingOther: false },
  )
  const current = found.boardId === board.id ? found : { boardId: board.id, matches: [], otherSeasons: 0, showingOther: false }
  const { matches, otherSeasons, showingOther } = current
  const [busy, setBusy] = useState<number | null>(null)
  const [open, setOpen] = useState(!compact)
  const valueRef = useRef(value)
  valueRef.current = value
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  // Look up the board's own season whenever the board changes (D2: full season).
  useEffect(() => {
    let live = true
    if (!board.model_year) return
    senditLookup(board.brand, board.model, toSenditSeason(board.model_year)).then((r) => {
      if (!live || r.unavailable) return
      setFound({ boardId: board.id, matches: r.matches, otherSeasons: r.otherSeasons ?? 0, showingOther: false })
      // D10: a single exact match is preselected (only when nothing is chosen yet).
      const exact = r.matches.filter((m) => m.match === "exact" && sameBoard(board, m))
      if (!valueRef.current && exact.length === 1) {
        onChangeRef.current({ senditdb_id: exact[0].id, variant_key: null })
      }
    })
    return () => { live = false }
    // board.id is the identity; brand/model/year follow it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board.id])

  const showOtherSeasons = async () => {
    const r = await senditLookup(board.brand, board.model, null)
    if (r.unavailable) return
    setFound((prev) => {
      const base = prev.boardId === board.id ? prev.matches : []
      const seen = new Set(base.map((m) => m.id))
      return { boardId: board.id, matches: [...base, ...r.matches.filter((m) => !seen.has(m.id))], otherSeasons: prev.otherSeasons, showingOther: true }
    })
  }

  const choose = async (m: SenditBoard) => {
    if (sameBoard(board, m)) {
      onChange({ senditdb_id: m.id, variant_key: value?.senditdb_id === m.id ? value.variant_key : null })
      return
    }
    if (!onSwapBoard) return
    setBusy(m.id)
    const res = await senditPick(m.id)
    setBusy(null)
    if (!res.ok) return
    addSavedBoard(res.board)
    if (res.created) awardFeedback(res.tokens_awarded)
    onSwapBoard(res.board, { senditdb_id: m.id, variant_key: null })
  }

  if (!matches.length && !otherSeasons) return null

  const selected = matches.find((m) => m.id === value?.senditdb_id) ?? null
  const mine = matches.filter((m) => m.match !== "partial" && sameBoard(board, m))
  const others = matches.filter((m) => m.match !== "partial" && !sameBoard(board, m))
  const partials = matches.filter((m) => m.match === "partial")
  const offerSwap = !!onSwapBoard

  if (!open) {
    const variant = selected?.variants.find((v) => v.key === value?.variant_key)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full text-left text-xs text-muted hover:text-foreground border border-border-default rounded-lg px-3 py-2"
      >
        {board.brand} {board.model}: {selected ? (variant ? variant.name : "Not sure which colourway") : "Which one exactly?"}
        <span className="float-right">Change</span>
      </button>
    )
  }

  const card = (m: SenditBoard) => {
    const label = senditTargetLabel(m.target)
    const isSel = m.id === value?.senditdb_id
    return (
      <button
        key={m.id}
        type="button"
        disabled={busy !== null}
        onClick={() => choose(m)}
        className={cn(
          "shrink-0 w-28 rounded-lg border p-1.5 text-left transition-colors",
          isSel ? "border-accent ring-2 ring-accent/40" : "border-border-default hover:border-foreground/40",
          busy === m.id && "opacity-60",
        )}
      >
        <Thumb src={m.thumbUrl} alt={`${m.brand} ${m.model}`} className="w-full h-24 rounded" />
        <div className="mt-1 text-[11px] leading-tight text-foreground line-clamp-2">{m.model}</div>
        <div className="text-[10px] text-muted">
          {m.season || "Season unknown"}{label ? ` · ${label}` : ""}
        </div>
      </button>
    )
  }

  return (
    <div className="rounded-xl border border-border-default bg-surface p-3 space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-foreground">Which one exactly?</div>
          <div className="text-[11px] text-muted">Pictures via Send It DB</div>
        </div>
        {compact && (
          <button type="button" onClick={() => setOpen(false)} className="text-[11px] text-muted hover:text-foreground">
            Done
          </button>
        )}
      </div>

      {mine.length > 0 && <div className="flex gap-2 overflow-x-auto pb-1">{mine.map(card)}</div>}

      {offerSwap && others.length > 0 && (
        <div>
          <div className="text-[11px] text-muted mb-1">Other seasons</div>
          <div className="flex gap-2 overflow-x-auto pb-1">{others.map(card)}</div>
        </div>
      )}

      {offerSwap && partials.length > 0 && (
        <div>
          <div className="text-[11px] text-muted mb-1">Did you mean</div>
          <div className="flex gap-2 overflow-x-auto pb-1">{partials.map(card)}</div>
        </div>
      )}

      {offerSwap && otherSeasons > 0 && !showingOther && (
        <button type="button" onClick={showOtherSeasons} className="text-xs text-accent-strong hover:underline">
          Show other seasons on Send It DB
        </button>
      )}

      {selected && selected.variants.length > 0 && (
        <div>
          <div className="text-[11px] text-muted mb-1">Colourway</div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {selected.variants.map((v) => {
              const on = value?.variant_key === v.key
              return (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => onChange({ senditdb_id: selected.id, variant_key: v.key })}
                  className={cn(
                    "shrink-0 w-20 rounded-lg border p-1 text-center",
                    on ? "border-accent ring-2 ring-accent/40" : "border-border-default hover:border-foreground/40",
                  )}
                >
                  <Thumb src={v.thumbUrl} alt={v.name} className="w-full h-16 rounded" />
                  <div className="mt-1 text-[10px] leading-tight text-foreground line-clamp-2">{v.name}</div>
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => onChange({ senditdb_id: selected.id, variant_key: null })}
              className={cn(
                "shrink-0 w-20 rounded-lg border p-1 flex items-center justify-center text-[11px]",
                value?.variant_key == null ? "border-accent ring-2 ring-accent/40 text-foreground" : "border-border-default text-muted hover:border-foreground/40",
              )}
            >
              Not sure
            </button>
          </div>
        </div>
      )}

      {selected && (
        <a href={selected.url} target="_blank" rel="noopener noreferrer" className="block text-[11px] text-muted hover:text-foreground">
          {SENDIT_CREDIT} ↗
        </a>
      )}
    </div>
  )
}
