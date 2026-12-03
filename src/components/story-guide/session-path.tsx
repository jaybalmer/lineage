"use client"

// The session path (brief T6, right side): dated claims as spans or points on a
// year axis, stories on top, and a "Needs a year" tray for undated items. Uses
// the same span and point vocabulary as the archive path (CLAIM_SPANS,
// CLAIM_POINTS) and the shared entity palette.

import { useMemo } from "react"
import { cn } from "@/lib/utils"
import { ENTITY_COLORS, type EntityKind } from "@/lib/entity-colors"
import { CLAIM_POINTS } from "@/lib/story-graph-shared"
import type { DraftItem, ItemKind } from "@/lib/story-guide/types"

export const KIND_COLOR: Record<ItemKind, EntityKind> = {
  person: "rider", place: "place", org: "brand", event: "event", board: "board", story: "story", now: "story",
}
export const colorOf = (k: ItemKind) => ENTITY_COLORS[KIND_COLOR[k]].glow

const POINTS = new Set<string>(CLAIM_POINTS)

/** Keep a centred chip inside the axis near either edge. */
const anchor = (p: number) =>
  p < 12 ? { left: `${Math.max(0, p - 2)}%` } : p > 88 ? { right: `${Math.max(0, 100 - p - 2)}%` } : { left: `${p}%`, transform: "translateX(-50%)" }

type Props = {
  items: DraftItem[]
  touched: string | null
  onSelect: (id: string) => void
}

export function SessionPath({ items, touched, onSelect }: Props) {
  const now = new Date().getFullYear()
  const { undated, stories, rows, min, max } = useMemo(() => {
    const live = items.filter((i) => i.status !== "removed")
    const undated = live.filter((i) => !i.start_year)
    const dated = live.filter((i) => i.start_year)
    const stories = dated.filter((i) => i.kind === "story")
    const rows = dated.filter((i) => i.kind !== "story").sort((a, b) => a.start_year! - b.start_year! || (a.end_year ?? 0) - (b.end_year ?? 0))
    const years = dated.flatMap((i) => [i.start_year!, i.end_year ?? i.start_year!])
    const lo = years.length ? Math.min(...years) - 1 : now - 10
    const hi = years.length ? Math.max(...years) + 1 : now
    // At least a decade wide so a single point does not fill the axis.
    const pad = Math.max(0, 10 - (hi - lo))
    return { undated, stories, rows, min: lo - Math.floor(pad / 2), max: hi + Math.ceil(pad / 2) }
  }, [items, now])

  const pct = (y: number) => ((y - min) / (max - min)) * 100
  const step = max - min > 30 ? 10 : 5
  const ticks: number[] = []
  for (let y = Math.ceil(min / step) * step; y <= max; y += step) ticks.push(y)

  return (
    <div className="flex h-full flex-col gap-3">
      {/* Needs a year */}
      <div className="rounded-xl border border-dashed border-white/25 p-3">
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-white/70">
          Needs a year
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white/80">{undated.length}</span>
        </div>
        {undated.length ? (
          <div className="flex flex-wrap gap-1.5">
            {undated.map((i) => (
              <button
                key={i.id}
                onClick={() => onSelect(i.id)}
                className={cn(
                  "rounded-full border border-dashed px-2.5 py-1 text-xs text-white/90 transition",
                  touched === i.id ? "ring-2 ring-white" : "hover:bg-white/10"
                )}
                style={{ borderColor: colorOf(i.kind) }}
              >
                {i.name}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-xs text-white/40">Anything without a year lands here.</p>
        )}
      </div>

      {/* The axis */}
      <div className="relative flex-1 overflow-y-auto overflow-x-hidden rounded-xl bg-white/[0.03] p-3">
        {rows.length === 0 && stories.length === 0 ? (
          <p className="py-10 text-center text-sm text-white/40">Your path builds here as you talk.</p>
        ) : (
          <div className="relative pb-6">
            {/* Stories lane */}
            <div className="relative mb-3 h-8">
              {stories.map((s) => (
                <button
                  key={s.id}
                  onClick={() => onSelect(s.id)}
                  title={s.name}
                  className={cn(
                    "absolute top-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-white whitespace-nowrap max-w-[9rem] truncate transition",
                    touched === s.id && "ring-2 ring-white"
                  )}
                  style={{ ...anchor(pct(s.start_year! + 0.5)), background: ENTITY_COLORS.story.frame }}
                >
                  {s.name}
                </button>
              ))}
            </div>
            {/* Claim rows */}
            <div className="space-y-1.5">
              {rows.map((r) => {
                const start = r.start_year!
                const end = r.end_year && r.end_year > start ? r.end_year : null
                const point = POINTS.has(r.predicate ?? "") || r.kind === "event" || r.kind === "board" || !end
                const color = colorOf(r.kind)
                const startPct = pct(point ? start + 0.5 : start)
                const endPct = point ? startPct : pct(end! + 1)
                // Label to the right of the mark, else to the left of it, else inside the bar.
                const inside = endPct > 62 && endPct - startPct >= 26
                const labelPos =
                  endPct <= 62 ? { left: `calc(${endPct}% + 10px)` }
                    : inside ? { left: `calc(${startPct}% + 8px)` }
                      : { right: `calc(${100 - startPct}% + 10px)` }
                return (
                  <button
                    key={r.id}
                    onClick={() => onSelect(r.id)}
                    className={cn("relative block h-6 w-full rounded text-left transition", touched === r.id ? "bg-white/10" : "hover:bg-white/5")}
                  >
                    {point ? (
                      <span
                        className={cn("absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full", touched === r.id && "ring-2 ring-white")}
                        style={{ left: `${pct(start + 0.5)}%`, background: color }}
                      />
                    ) : (
                      <span
                        className={cn("absolute top-1/2 -translate-y-1/2 rounded-full", inside ? "h-4" : "h-2.5", r.approximate && "opacity-80", touched === r.id && "ring-2 ring-white")}
                        style={{ left: `${pct(start)}%`, width: `${Math.max(1.5, pct(end! + 1) - pct(start))}%`, background: color }}
                      />
                    )}
                    <span
                      className={cn("absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[11px]", inside ? "font-semibold text-[#161413]" : "text-white/85")}
                      style={labelPos}
                    >
                      {r.name}
                      <span className={cn("ml-1", inside ? "text-[#161413]/60" : "text-white/45")}>
                        {r.approximate ? "c. " : ""}
                        {start}
                        {end ? `-${end}` : ""}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
            {/* Ticks */}
            <div className="absolute inset-x-0 bottom-0 h-5 border-t border-white/15">
              {ticks.map((t) => (
                <span key={t} className="absolute top-1 -translate-x-1/2 text-[10px] text-white/45" style={{ left: `${pct(t)}%` }}>
                  {t}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
