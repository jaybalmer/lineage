"use client"

// The session path (brief T6, right side), drawn like the archive Path view
// (src/components/fnrad/archive-path.tsx): the person's own row of stories per
// year on top, then sections per type (People, Places, Brands and shops,
// Events, Boards, Stories), one row per thing with its name pinned on the left,
// dots for a year and bars for a run of years on a shared year axis, and a
// "no year" column on the right for anything undated. Repeats of the same thing
// (Westbeach Classic 1990, 1991, ...) share one row. Plain SVG.
//
// A row with an undated item is a click target: hover shows the year under the
// pointer, a click places the item there (approximate). A hollow dashed dot is
// the year its links suggest; clicking it accepts the guess.

import { useEffect, useMemo, useRef, useState } from "react"
import { ENTITY_COLORS, type EntityKind } from "@/lib/entity-colors"
import { normalise } from "@/lib/story-guide/match"
import { suggestYears } from "@/lib/story-guide/gaps"
import { editableFields, hasChange } from "@/lib/story-guide/history"
import type { DraftItem, ItemKind } from "@/lib/story-guide/types"

/** On their timeline already: saved from a draft, or loaded live and unchanged (Part B). */
const onTimeline = (i: DraftItem) => i.status === "saved" || (i.status === "live" && i.live?.source !== "mention" && (i.live?.source === "self" || i.match_confirmed) && !hasChange(i))
/** Someone else added it, or it is an archive mention, and they have not confirmed it (B3). */
const unconfirmed = (i: DraftItem) => i.status === "live" && i.live?.source !== "self" && !i.match_confirmed
/** An undated item they can place on the path: a draft item, or a live one whose year can change. */
const canPlace = (i: DraftItem) => i.status === "draft" || (i.status === "live" && editableFields(i).has("start_year"))

export const KIND_COLOR: Record<ItemKind, EntityKind> = {
  person: "rider", place: "place", org: "brand", event: "event", board: "board", story: "story", now: "story",
}
export const colorOf = (k: ItemKind) => ENTITY_COLORS[KIND_COLOR[k]].glow

const SECTIONS: { label: string; kinds: ItemKind[] }[] = [
  { label: "People", kinds: ["person"] },
  { label: "Places", kinds: ["place"] },
  { label: "Brands and shops", kinds: ["org"] },
  { label: "Events", kinds: ["event"] },
  { label: "Boards", kinds: ["board"] },
  { label: "Stories", kinds: ["story", "now"] },
]
const FONT = "var(--font-body), system-ui, sans-serif"
const MAX_YEAR = new Date().getFullYear()

type Row = { key: string; name: string; kind: ItemKind; items: DraftItem[]; dated: DraftItem[]; undated: DraftItem[]; first: number }

/** The name without years or asides, for grouping repeats onto one row. */
function bareName(i: DraftItem): string {
  const bare = normalise(i.name.replace(/\([^)]*\)/g, " ").replace(/\b(19|20)\d\d\b/g, " ").replace(/'\d\d\b/g, " "))
  return bare || normalise(i.name)
}

/** Group items of one kind that share a catalog match or a bare name. */
export function groupRows(items: DraftItem[]): DraftItem[][] {
  const parent = items.map((_, k) => k)
  const find = (k: number): number => (parent[k] === k ? k : (parent[k] = find(parent[k])))
  const seen = new Map<string, number>()
  items.forEach((i, k) => {
    const keys = [`n:${i.kind}:${bareName(i)}`]
    if (i.matched_id) keys.push(`m:${i.kind}:${i.matched_id}`)
    for (const key of keys) {
      const prev = seen.get(key)
      if (prev === undefined) seen.set(key, k)
      else parent[find(k)] = find(prev)
    }
  })
  const out = new Map<number, DraftItem[]>()
  items.forEach((i, k) => {
    const r = find(k)
    out.set(r, [...(out.get(r) ?? []), i])
  })
  return [...out.values()]
}

/** The row label: the shortest name in the group, asides trimmed. */
function rowName(items: DraftItem[]): string {
  const clean = items.map((i) => i.name.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim() || i.name)
  return clean.sort((a, b) => a.length - b.length)[0]
}

const tag = (i: DraftItem) => (onTimeline(i) ? " (on your timeline)" : unconfirmed(i) ? " (from the archive, not confirmed)" : i.status === "live" ? " (change to review)" : "")

export function SessionPath({ items, touched, me, onSelect, onPlaceYear }: {
  items: DraftItem[]
  touched: string | null
  me: string
  onSelect: (id: string) => void
  /** Set an undated item's year from a click on its row. */
  onPlaceYear?: (id: string, year: number) => void
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<{ row: string; year: number } | null>(null)
  const [width, setWidth] = useState(560)
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    if (el.clientWidth) setWidth(Math.max(300, Math.round(el.clientWidth)))
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(300, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const model = useMemo(() => {
    const live = items.filter((i) => i.status !== "removed")
    const rows: Row[] = groupRows(live).map((its) => {
      const dated = its.filter((i) => i.start_year)
      return { key: its[0].id, name: rowName(its), kind: its[0].kind, items: its, dated, undated: its.filter((i) => !i.start_year), first: dated.length ? Math.min(...dated.map((i) => i.start_year!)) : 9999 }
    })
    const sections = SECTIONS.map((s) => ({
      ...s,
      // In order of first year; undated rows last, then by name.
      rows: rows.filter((r) => s.kinds.includes(r.kind)).sort((a, b) => a.first - b.first || a.name.localeCompare(b.name)),
    })).filter((s) => s.rows.length)
    const years = live.filter((i) => i.start_year).flatMap((i) => [i.start_year!, Math.min(MAX_YEAR, i.end_year ?? i.start_year!)])
    const undated = live.filter((i) => !i.start_year && i.status !== "saved" && !unconfirmed(i)).length
    // Leave room either side to place an undated item outside the dated range.
    const room = undated ? 3 : 1
    // Snapped to five-year marks so placing a year near the edge does not shift
    // the axis under the pointer between clicks.
    let lo = years.length ? Math.floor((Math.min(...years) - room) / 5) * 5 : MAX_YEAR - 10
    let hi = years.length ? Math.min(MAX_YEAR, Math.ceil((Math.max(...years) + room) / 5) * 5) : MAX_YEAR
    if (hi - lo < 10) {
      const pad = 10 - (hi - lo)
      lo -= Math.floor(pad / 2)
      hi += Math.ceil(pad / 2)
    }
    const ownStories = new Map<number, number>()
    for (const i of live) if (i.kind === "story" && i.start_year) ownStories.set(i.start_year, (ownStories.get(i.start_year) ?? 0) + 1)
    return { sections, range: [lo, hi] as const, ownStories, undated, total: live.length, saved: live.filter(onTimeline).length, unconfirmed: live.filter(unconfirmed).length, suggested: suggestYears(live) }
  }, [items])

  if (!model.total) {
    return <p className="px-4 py-16 text-center text-sm text-white/40">Your path builds here as you talk.</p>
  }

  const L = width < 520 ? 120 : 170
  const maxName = width < 520 ? 16 : 24
  const [a, b] = model.range
  const RIGHT = 64
  const cw = Math.max(9, Math.min(22, Math.floor((width - L - RIGHT - 24) / (b - a + 1))))
  const X = (y: number) => L + (y - a + 0.5) * cw
  const W = L + (b - a + 1) * cw + RIGHT
  const rh = 20
  const yearStep = b - a > 40 ? 10 : 5
  const mx = Math.max(1, ...model.ownStories.values())

  let y0 = 64
  const body: React.ReactNode[] = []
  const labels: React.ReactNode[] = []
  const guides = new Map<number, number>()

  for (const s of model.sections) {
    labels.push(
      <text key={`h${s.label}`} x={0} y={y0 + 13} fill="#ffffff" fillOpacity={0.45} fontWeight={700}>
        {s.label}
      </text>,
    )
    y0 += 20
    for (const r of s.rows) {
      const cy = y0 + rh / 2
      const color = colorOf(r.kind)
      const on = r.items.some((i) => i.id === touched)
      const rowSaved = r.items.every(onTimeline)
      const rowDoubt = r.items.every(unconfirmed)
      const name = r.name.length > maxName ? `${r.name.slice(0, maxName - 1)}…` : r.name
      labels.push(
        <text
          key={`l${r.key}`}
          x={L - 10}
          y={cy + 1}
          textAnchor="end"
          dominantBaseline="middle"
          fill="#ffffff"
          fillOpacity={on ? 1 : rowSaved || rowDoubt ? 0.45 : r.dated.length ? 0.85 : 0.55}
          fontWeight={on ? 700 : 300}
          className="cursor-pointer"
          onClick={() => onSelect(r.items[0].id)}
        >
          {rowSaved && <tspan fill="#4ade80" fillOpacity={0.9}>✓ </tspan>}
          {rowDoubt && <tspan fill="#fbbf24" fillOpacity={0.9}>? </tspan>}
          {name}
          <title>{`${r.items.map((i) => i.name).join(" · ")}${rowSaved ? " (on your timeline)" : rowDoubt ? " (from the archive, not confirmed by you)" : ""}`}</title>
        </text>,
      )
      const dots = r.dated.filter((i) => !(i.end_year && i.end_year > i.start_year!))
      const spans = r.dated.filter((i) => i.end_year && i.end_year > i.start_year!)
      const pts = dots.map((i) => i.start_year!)
      const target = onPlaceYear ? r.undated.find(canPlace) : undefined
      const guess = target ? model.suggested.get(target.id) : undefined
      const hv = hover?.row === r.key ? hover.year : null
      body.push(
        <g key={`r${r.key}`}>
          {target && (
            <rect
              x={X(a) - cw / 2}
              y={y0}
              width={(b - a + 1) * cw}
              height={rh}
              fill="#ffffff"
              fillOpacity={hv !== null ? 0.04 : 0}
              className="cursor-crosshair"
              onMouseMove={(e) => {
                const box = svgRef.current?.getBoundingClientRect()
                if (!box) return
                const yr = Math.max(a, Math.min(b, a + Math.floor((e.clientX - box.left - L) / cw)))
                if (hover?.row !== r.key || hover.year !== yr) setHover({ row: r.key, year: yr })
              }}
              onMouseLeave={() => setHover(null)}
              onClick={(e) => {
                const box = svgRef.current?.getBoundingClientRect()
                if (!box) return
                const yr = Math.max(a, Math.min(b, a + Math.floor((e.clientX - box.left - L) / cw)))
                setHover(null)
                onPlaceYear?.(target.id, yr)
              }}
            >
              <title>{`Click a year to place ${target.name}`}</title>
            </rect>
          )}
          {guess !== undefined && guess >= a && guess <= b && hv === null && (
            <circle cx={X(guess)} cy={cy} r={5} fill="none" stroke={color} strokeWidth={1.5} strokeDasharray="2 2" className="pointer-events-none" />
          )}
          {hv !== null && (
            <g className="pointer-events-none">
              <circle cx={X(hv)} cy={cy} r={5} fill={color} fillOpacity={0.6} stroke="#ffffff" strokeWidth={1.5} />
              <text x={X(hv)} y={cy - 9} textAnchor="middle" fill="#ffffff" fontWeight={700} fontSize={10}>{hv}</text>
            </g>
          )}
          {pts.length > 1 && <line x1={X(Math.min(...pts))} x2={X(Math.max(...pts))} y1={cy} y2={cy} stroke={color} strokeWidth={2} opacity={0.4} />}
          {spans.map((i) => {
            const p = i.start_year!
            const q = Math.min(MAX_YEAR, i.end_year!)
            guides.set(p, Math.max(guides.get(p) ?? 0, cy))
            return (
              <rect
                key={i.id}
                x={X(p) - cw / 2}
                y={cy - 6}
                width={(q - p + 1) * cw}
                height={12}
                rx={3}
                fill={color}
                fillOpacity={i.id === touched ? 0.5 : onTimeline(i) || unconfirmed(i) ? 0.12 : 0.28}
                stroke={i.id === touched ? "#ffffff" : color}
                strokeOpacity={i.id === touched ? 1 : 0.6}
                strokeDasharray={(i.approximate || unconfirmed(i)) && i.id !== touched ? "3 3" : undefined}
                className="cursor-pointer"
                onClick={() => onSelect(i.id)}
              >
                <title>{`${i.name}: ${i.approximate ? "about " : ""}${p} to ${q}${tag(i)}`}</title>
              </rect>
            )
          })}
          {dots.map((i) => {
            const y = i.start_year!
            guides.set(y, Math.max(guides.get(y) ?? 0, cy))
            return (
              <circle
                key={i.id}
                cx={X(y)}
                cy={cy}
                r={i.id === touched ? 6.5 : 5}
                fill={unconfirmed(i) ? "none" : color}
                fillOpacity={onTimeline(i) && i.id !== touched ? 0.35 : 1}
                stroke={i.id === touched ? "#ffffff" : unconfirmed(i) ? color : "#1C1917"}
                strokeWidth={2}
                strokeDasharray={unconfirmed(i) && i.id !== touched ? "2 2" : undefined}
                className="cursor-pointer"
                onClick={() => onSelect(i.id)}
              >
                <title>{`${i.name}: ${i.approximate ? "about " : ""}${y}${tag(i)}`}</title>
              </circle>
            )
          })}
          {r.undated.length > 0 && (
            <text
              x={W - RIGHT + 8}
              y={cy + 1}
              dominantBaseline="middle"
              fill="#ffffff"
              fillOpacity={r.undated.some((i) => i.id === touched) ? 0.95 : 0.4}
              fontWeight={r.undated.some((i) => i.id === touched) ? 700 : 300}
              className="cursor-pointer"
              onClick={() => onSelect(r.undated[0].id)}
            >
              {r.undated.length > 1 ? `${r.undated.length} no year` : "no year"}
              <title>{`Needs a year: ${r.undated.map((i) => i.name).join(" · ")}`}</title>
            </text>
          )}
        </g>,
      )
      y0 += rh
    }
    y0 += 8
  }

  const years: number[] = []
  for (let y = a; y <= b; y++) years.push(y)
  const H = y0 + 10
  const meName = me.length > maxName ? `${me.slice(0, maxName - 1)}…` : me

  return (
    <div ref={wrapRef} className="w-full">
      <p className="px-1 pb-2 text-xs text-white/50">
        {model.undated > 0
          ? `${model.undated} of ${model.total} still need a year. ${onPlaceYear ? "Click a row at a year to place it; a dashed dot is the year its links suggest." : "Tap any one to add it."}`
          : `All ${model.total} have a year.`}
        {model.saved > 0 ? ` ${model.saved} already on your timeline (checked).` : ""}
        {model.unconfirmed > 0 ? ` ${model.unconfirmed} from the archive to confirm (?).` : ""}
      </p>
      <div className="relative">
        <div className="overflow-x-auto pb-2">
          <svg ref={svgRef} width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Your path: ${model.total} items`} style={{ fontFamily: FONT, fontSize: 11 }} className="block select-none">
            {years
              .filter((y) => y % yearStep === 0 && X(y) - L >= 14)
              .map((y) => (
                <text key={`yl${y}`} x={X(y)} y={12} textAnchor="middle" fill="#ffffff" fillOpacity={0.45}>
                  {y}
                </text>
              ))}
            <line x1={X(a)} x2={X(b)} y1={44} y2={44} stroke={ENTITY_COLORS.rider.glow} strokeWidth={2} />
            {years.map((y) => {
              const v = model.ownStories.get(y) ?? 0
              if (!v) return null
              const bh = 4 + (v / mx) * 20
              return <rect key={`b${y}`} x={X(y) - cw / 2 + 1.5} y={44 - bh} width={cw - 3} height={bh} rx={3} fill={ENTITY_COLORS.rider.glow}><title>{`${y}: ${v} ${v > 1 ? "stories" : "story"}`}</title></rect>
            })}
            <text x={W - RIGHT + 8} y={40} fill="#ffffff" fillOpacity={0.4}>
              no year
            </text>
            {[...guides].map(([y, cy]) => (
              <line key={`g${y}`} x1={X(y)} x2={X(y)} y1={46} y2={cy} stroke="#ffffff" strokeOpacity={0.07} />
            ))}
            {body}
          </svg>
        </div>
        {/* Pinned names, same coordinates as the chart, over its left margin. */}
        <svg width={L + 8} height={H} viewBox={`-8 0 ${L + 8} ${H}`} aria-hidden="true" style={{ fontFamily: FONT, fontSize: 11 }} className="pointer-events-none absolute left-0 top-0 select-none">
          <rect x={-8} y={0} width={L + 2} height={H} fill="#161413" opacity={0.95} />
          <text x={L - 10} y={42} textAnchor="end" fill="#ffffff" fontWeight={700} fontSize={13}>
            {meName}
          </text>
          <g className="pointer-events-auto">{labels}</g>
        </svg>
      </div>
      <p className="px-1 pt-1 text-[11px] leading-relaxed text-white/40">
        Dots are a year, bars a run of years, dashed when it is a best guess. Faded with a check: already on your timeline. Hollow with a question mark: from the archive, not confirmed by you. Bright: new in this draft, or a change to review. The top row is your stories per year.
      </p>
    </div>
  )
}
