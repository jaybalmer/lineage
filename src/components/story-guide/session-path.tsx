"use client"

// The session path (brief T6, right side), drawn like the archive Path view
// (src/components/fnrad/archive-path.tsx): the person's own row of stories per
// year on top, then sections per type (People, Places, Brands and shops,
// Events, Boards, Stories), one row per thing with its name pinned on the left,
// dots for a year and bars for a run of years on a shared year axis, and a
// "no year" column on the right for anything undated. Repeats of the same thing
// (Westbeach Classic 1990, 1991, ...) share one row. Plain SVG.
//
// Editing on the path (Jay, Dec 4 2026): a row with something they can change
// is a target. Click a year to set it, or drag across years to set a run
// (start to end). The right column has an Active switch for things that last
// (a place, a sponsor, a crew, a board): on runs it to this year. The left
// column is the approve check: review starts from what is checked here. A
// hollow dashed dot is the year its links suggest.

import { useEffect, useMemo, useRef, useState } from "react"
import type { EntityKind } from "@/lib/entity-colors"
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
/** Things that run over years. Events and stories are one year. */
const LASTING = new Set<ItemKind>(["place", "org", "person", "board"])
/** May this item carry an end year from the path? */
const canSpan = (i: DraftItem) => LASTING.has(i.kind) && (i.status === "draft" || (i.status === "live" && editableFields(i).has("end_year")))
/** Something the approve check applies to: a new draft item, a change to the timeline, or a tag to confirm. */
export const approvable = (i: DraftItem) => i.status === "draft" || (i.status === "live" && i.live?.source !== "mention" && (hasChange(i) || unconfirmed(i)))
/** Checked in the approve column. A tag counts once it is confirmed (and not then unchecked). */
export const isApproved = (i: DraftItem) => (i.live?.source === "tag" ? i.match_confirmed && i.approved !== false : i.approved === true)
/** Still going: runs to this year. */
const isActive = (i: DraftItem) => Boolean(i.start_year && i.end_year && i.end_year >= MAX_YEAR)

export const KIND_COLOR: Record<ItemKind, EntityKind> = {
  person: "rider", place: "place", org: "brand", event: "event", board: "board", story: "story", now: "story",
}
/** The entity color for a kind, following the theme: the frame weight on
 *  light, the glow weight on dark (CSS variables in globals.css). Works in
 *  SVG fill and stroke and in inline styles. */
export const colorOf = (k: ItemKind) => `var(--entity-${KIND_COLOR[k]}-ink)`
/** Theme ink for the SVG: text, strokes and the panel ground. */
const INK = "var(--foreground)"
const GROUND = "var(--surface)"
const OK = "var(--sg-ok)"
const WARN = "var(--sg-warn)"
const BAD = "var(--sg-bad)"

const SECTIONS: { key: SectionKey; label: string; kinds: ItemKind[] }[] = [
  { key: "person", label: "People", kinds: ["person"] },
  { key: "place", label: "Places", kinds: ["place"] },
  { key: "org", label: "Brands and shops", kinds: ["org"] },
  { key: "event", label: "Events", kinds: ["event"] },
  { key: "board", label: "Boards", kinds: ["board"] },
  { key: "story", label: "Stories", kinds: ["story", "now"] },
]
/** A path section, named by the first item kind it holds. */
export type SectionKey = "person" | "place" | "org" | "event" | "board" | "story"
export const SECTION_KEYS: SectionKey[] = ["person", "place", "org", "event", "board", "story"]
export const DEFAULT_SECTION_LABELS: Record<SectionKey, string> = Object.fromEntries(SECTIONS.map((s) => [s.key, s.label])) as Record<SectionKey, string>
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

export function SessionPath({ items, touched, me, onSelect, onSetYears, onToggleActive, onToggleApproved, sectionLabels, onRenameSection, collapsed, onToggleSection }: {
  items: DraftItem[]
  touched: string | null
  me: string
  onSelect: (id: string) => void
  /** Set an item's years from a click (one year, end null) or a drag (start to end). */
  onSetYears?: (id: string, start: number, end: number | null) => void
  /** The Active switch: on runs the item to this year, off clears the end. */
  onToggleActive?: (id: string, on: boolean) => void
  /** The approve check on a row: every approvable item in it. */
  onToggleApproved?: (ids: string[], on: boolean) => void
  /** Renamed sections (test mode), by section key. */
  sectionLabels?: Partial<Record<SectionKey, string>>
  /** When set, a section name can be clicked and renamed. */
  onRenameSection?: (key: SectionKey, label: string) => void
  /** Collapsed sections (D14): the header only, no rows. Held by the caller. */
  collapsed?: ReadonlySet<SectionKey>
  /** Open or close one section. */
  onToggleSection?: (key: SectionKey) => void
}) {
  const [renaming, setRenaming] = useState<{ key: SectionKey; y: number; value: string } | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<{ row: string; year: number } | null>(null)
  const [drag, setDrag] = useState<{ row: string; from: number; to: number } | null>(null)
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
      label: sectionLabels?.[s.key] || s.label,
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
  }, [sectionLabels, items])

  if (!model.total) {
    return <p className="px-4 py-16 text-center text-sm text-muted">Your path builds here as you talk.</p>
  }

  // 18px on the left for the approve check column.
  const CHECK = onToggleApproved ? 18 : 0
  const L = (width < 520 ? 120 : 170) + CHECK
  const maxName = width < 520 ? 16 : 24
  const [a, b] = model.range
  const RIGHT = onToggleActive ? 118 : 64
  const cw = Math.max(9, Math.min(22, Math.floor((width - L - RIGHT - 24) / (b - a + 1))))
  const X = (y: number) => L + (y - a + 0.5) * cw
  const W = L + (b - a + 1) * cw + RIGHT
  const rh = 20
  const yearStep = b - a > 40 ? 10 : 5
  const mx = Math.max(1, ...model.ownStories.values())

  let y0 = 64
  const body: React.ReactNode[] = []
  const labels: React.ReactNode[] = []
  const headers: React.ReactNode[] = []
  const guides = new Map<number, number>()

  for (const s of model.sections) {
    const hy = y0
    const shut = collapsed?.has(s.key) ?? false
    const needYear = s.rows.filter((r) => r.undated.length > 0).length
    const summary = `${s.rows.length}${needYear ? ` · ${needYear} ${needYear === 1 ? "needs" : "need"} a year` : ""}`
    // Section headers are HTML over the chart, so the toggle is a real,
    // keyboard-reachable button (D14). In test mode the chevron toggles and the
    // label still renames (D15); otherwise the whole header row toggles.
    const chevron = (
      <svg aria-hidden="true" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={shut ? "" : "rotate-90"}>
        <path d="M9 6l6 6-6 6" />
      </svg>
    )
    const dot = <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(s.kinds[0]) }} />
    const sum = <span className="font-light text-muted">{summary}</span>
    headers.push(
      <div key={`h${s.key}`} className="absolute left-0 z-10 flex h-5 items-center text-[11px]" style={{ top: hy }}>
        {onRenameSection ? (
          <>
            {onToggleSection && (
              <button type="button" aria-expanded={!shut} aria-label={`${shut ? "Expand" : "Collapse"} ${s.label}`} onClick={() => onToggleSection(s.key)} className="mr-1 flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-surface-hover hover:text-foreground">
                {chevron}
              </button>
            )}
            <button type="button" onClick={() => setRenaming({ key: s.key, y: hy, value: s.label })} title="Rename this section" className="flex items-center gap-1.5 font-bold text-muted hover:text-foreground">
              {dot}
              {s.label} <span className="font-normal opacity-60">✎</span>
            </button>
            <span className="ml-2">{sum}</span>
          </>
        ) : (
          <button
            type="button"
            aria-expanded={!shut}
            onClick={() => onToggleSection?.(s.key)}
            disabled={!onToggleSection}
            className="flex items-center gap-1.5 rounded px-0.5 font-bold text-muted hover:text-foreground disabled:cursor-default"
          >
            {onToggleSection && chevron}
            {dot}
            <span>{s.label}</span>
            {sum}
          </button>
        )}
      </div>,
    )
    y0 += 20
    if (shut) {
      y0 += 4
      continue
    }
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
          fill={INK}
          fillOpacity={on ? 1 : rowSaved || rowDoubt ? 0.45 : r.dated.length ? 0.85 : 0.55}
          fontWeight={on ? 700 : 300}
          className="cursor-pointer"
          onClick={() => onSelect(r.items[0].id)}
        >
          {!CHECK && rowSaved && <tspan fill={OK} fillOpacity={0.9}>✓ </tspan>}
          {!CHECK && rowDoubt && <tspan fill={WARN} fillOpacity={0.9}>? </tspan>}
          {name}
          <title>{`${r.items.map((i) => i.name).join(" · ")}${rowSaved ? " (on your timeline)" : rowDoubt ? " (from the archive, not confirmed by you)" : ""}`}</title>
        </text>,
      )
      if (CHECK) {
        const ask = r.items.filter(approvable)
        const all = ask.length > 0 && ask.every(isApproved)
        const no = ask.length > 0 && !all && ask.every((i) => i.approved === false)
        const bx = -4
        if (ask.length) {
          labels.push(
            <g
              key={`c${r.key}`}
              className="cursor-pointer"
              role="checkbox"
              aria-checked={all}
              aria-label={`Approve ${r.name}`}
              onClick={() => onToggleApproved?.(ask.map((i) => i.id), !all)}
            >
              <rect x={bx - 3} y={cy - 9} width={18} height={18} fill="transparent" />
              <rect x={bx} y={cy - 6} width={12} height={12} rx={3} fill={all ? OK : "none"} stroke={all ? OK : no ? BAD : INK} strokeOpacity={all ? 1 : no ? 0.7 : 0.45} strokeWidth={1.5} />
              {all && <path d={`M${bx + 2.5} ${cy} l2.5 2.5 l4.5 -5`} fill="none" stroke={GROUND} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />}
              {no && <path d={`M${bx + 3} ${cy - 3} l6 6 M${bx + 9} ${cy - 3} l-6 6`} stroke={BAD} strokeOpacity={0.8} strokeWidth={1.5} strokeLinecap="round" />}
              <title>{all ? "Approved: review will save it. Click to unapprove." : no ? "Not approved: review will leave it. Click to approve." : "Click to approve, so review saves it."}</title>
            </g>,
          )
        } else if (rowSaved) {
          labels.push(
            <text key={`c${r.key}`} x={bx + 6} y={cy + 1} textAnchor="middle" dominantBaseline="middle" fill={OK} fillOpacity={0.9} fontWeight={700}>
              ✓<title>Already on your timeline</title>
            </text>,
          )
        } else if (rowDoubt) {
          labels.push(
            <text key={`c${r.key}`} x={bx + 6} y={cy + 1} textAnchor="middle" dominantBaseline="middle" fill={WARN} fillOpacity={0.9} fontWeight={700}>
              ?<title>From the archive, not confirmed by you</title>
            </text>,
          )
        }
      }
      // What a click or drag on this row changes: an undated item first, else
      // the one editable item (a row of several editions has no single target).
      const editable = r.items.filter(canPlace)
      const target = onSetYears ? (r.undated.find(canPlace) ?? (editable.length === 1 ? editable[0] : undefined)) : undefined
      const spanOk = target ? canSpan(target) : false
      const activeItem = onToggleActive && target && target.start_year && spanOk ? target : undefined
      const dots = r.dated.filter((i) => !(i.end_year && i.end_year > i.start_year!))
      const spans = r.dated.filter((i) => i.end_year && i.end_year > i.start_year!)
      const pts = dots.map((i) => i.start_year!)
      const guess = target && !target.start_year ? model.suggested.get(target.id) : undefined
      const dg = drag?.row === r.key ? drag : null
      const hv = hover?.row === r.key && !dg ? hover.year : null
      const yearAt = (clientX: number) => {
        const box = svgRef.current?.getBoundingClientRect()
        if (!box) return null
        return Math.max(a, Math.min(b, a + Math.floor((clientX - box.left - L) / cw)))
      }
      body.push(
        <g key={`r${r.key}`}>
          {target && (
            <rect
              x={X(a) - cw / 2}
              y={y0}
              width={(b - a + 1) * cw}
              height={rh}
              fill={INK}
              fillOpacity={hv !== null || dg ? 0.04 : 0}
              className="cursor-crosshair"
              style={{ touchAction: "none" }}
              onPointerDown={(e) => {
                const yr = yearAt(e.clientX)
                if (yr === null) return
                e.currentTarget.setPointerCapture(e.pointerId)
                setHover(null)
                setDrag({ row: r.key, from: yr, to: yr })
              }}
              onPointerMove={(e) => {
                const yr = yearAt(e.clientX)
                if (yr === null) return
                if (dg) {
                  if (spanOk && dg.to !== yr) setDrag({ ...dg, to: yr })
                } else if (hover?.row !== r.key || hover.year !== yr) setHover({ row: r.key, year: yr })
              }}
              onPointerUp={() => {
                if (!dg) return
                setDrag(null)
                const lo = Math.min(dg.from, dg.to)
                const hi = Math.max(dg.from, dg.to)
                onSetYears?.(target.id, lo, hi > lo ? hi : null)
              }}
              onPointerCancel={() => setDrag(null)}
              onMouseLeave={() => setHover(null)}
            >
              <title>{spanOk ? `Click a year for ${target.name}, or drag across years for a run` : `Click a year for ${target.name}`}</title>
            </rect>
          )}
          {dg && (
            <g className="pointer-events-none">
              <rect x={X(Math.min(dg.from, dg.to)) - cw / 2} y={cy - 6} width={(Math.abs(dg.to - dg.from) + 1) * cw} height={12} rx={3} fill={color} fillOpacity={0.5} stroke={INK} strokeWidth={1.5} />
              <text x={X(Math.min(dg.from, dg.to))} y={cy - 9} textAnchor="middle" fill={INK} fontWeight={700} fontSize={10}>{Math.min(dg.from, dg.to)}</text>
              {dg.to !== dg.from && <text x={X(Math.max(dg.from, dg.to))} y={cy - 9} textAnchor="middle" fill={INK} fontWeight={700} fontSize={10}>{Math.max(dg.from, dg.to)}</text>}
            </g>
          )}
          {guess !== undefined && guess >= a && guess <= b && hv === null && (
            <circle cx={X(guess)} cy={cy} r={5} fill="none" stroke={color} strokeWidth={1.5} strokeDasharray="2 2" className="pointer-events-none" />
          )}
          {hv !== null && (
            <g className="pointer-events-none">
              <circle cx={X(hv)} cy={cy} r={5} fill={color} fillOpacity={0.6} stroke={INK} strokeWidth={1.5} />
              <text x={X(hv)} y={cy - 9} textAnchor="middle" fill={INK} fontWeight={700} fontSize={10}>{hv}</text>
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
                stroke={i.id === touched ? INK : color}
                strokeOpacity={i.id === touched ? 1 : 0.6}
                strokeDasharray={(i.approximate || unconfirmed(i)) && i.id !== touched ? "3 3" : undefined}
                opacity={dg ? 0.25 : 1}
                className={i.id === target?.id ? "pointer-events-none" : "cursor-pointer"}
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
                stroke={i.id === touched ? INK : unconfirmed(i) ? color : GROUND}
                strokeWidth={2}
                strokeDasharray={unconfirmed(i) && i.id !== touched ? "2 2" : undefined}
                opacity={dg ? 0.25 : 1}
                className={i.id === target?.id ? "pointer-events-none" : "cursor-pointer"}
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
              fill={INK}
              fillOpacity={r.undated.some((i) => i.id === touched) ? 0.95 : 0.4}
              fontWeight={r.undated.some((i) => i.id === touched) ? 700 : 300}
              className="cursor-pointer"
              onClick={() => onSelect(r.undated[0].id)}
            >
              {r.undated.length > 1 ? `${r.undated.length} no year` : "no year"}
              <title>{`Needs a year: ${r.undated.map((i) => i.name).join(" · ")}`}</title>
            </text>
          )}
          {activeItem && (() => {
            const on = isActive(activeItem)
            const px = W - 52
            return (
              <g className="cursor-pointer" role="switch" aria-checked={on} aria-label={`${activeItem.name} still going`} onClick={() => onToggleActive?.(activeItem.id, !on)}>
                <rect x={px} y={cy - 8} width={46} height={16} rx={8} fill={on ? color : "none"} fillOpacity={on ? 0.85 : 0} stroke={color} strokeOpacity={on ? 1 : 0.5} />
                <text x={px + 23} y={cy + 1} textAnchor="middle" dominantBaseline="middle" fill={on ? GROUND : INK} fillOpacity={on ? 1 : 0.55} fontWeight={on ? 700 : 300} fontSize={10}>
                  Active
                </text>
                <title>{on ? `Still going: runs to ${MAX_YEAR}. Click to end it at ${activeItem.start_year}.` : `Click if ${activeItem.name} is still going: it runs to ${MAX_YEAR}.`}</title>
              </g>
            )
          })()}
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
      <p className="px-1 pb-2 text-xs text-muted">
        {model.undated > 0
          ? `${model.undated} of ${model.total} still need a year. ${onSetYears ? "Click a row at a year to place it, or drag for a run of years; a dashed dot is the year its links suggest." : "Tap any one to add it."}`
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
                <text key={`yl${y}`} x={X(y)} y={12} textAnchor="middle" fill={INK} fillOpacity={0.45}>
                  {y}
                </text>
              ))}
            <line x1={X(a)} x2={X(b)} y1={44} y2={44} stroke={colorOf("person")} strokeWidth={2} />
            {years.map((y) => {
              const v = model.ownStories.get(y) ?? 0
              if (!v) return null
              const bh = 4 + (v / mx) * 20
              return <rect key={`b${y}`} x={X(y) - cw / 2 + 1.5} y={44 - bh} width={cw - 3} height={bh} rx={3} fill={colorOf("person")}><title>{`${y}: ${v} ${v > 1 ? "stories" : "story"}`}</title></rect>
            })}
            <text x={W - RIGHT + 8} y={40} fill={INK} fillOpacity={0.4}>
              no year
            </text>
            {onToggleActive && (
              <text x={W - 29} y={40} textAnchor="middle" fill={INK} fillOpacity={0.4}>
                to now
              </text>
            )}
            {[...guides].map(([y, cy]) => (
              <line key={`g${y}`} x1={X(y)} x2={X(y)} y1={46} y2={cy} stroke={INK} strokeOpacity={0.07} />
            ))}
            {body}
          </svg>
        </div>
        {/* Pinned names, same coordinates as the chart, over its left margin. */}
        <svg width={L + 8} height={H} viewBox={`-8 0 ${L + 8} ${H}`} aria-hidden="true" style={{ fontFamily: FONT, fontSize: 11 }} className="pointer-events-none absolute left-0 top-0 select-none">
          <rect x={-8} y={0} width={L + 2} height={H} fill={GROUND} opacity={0.95} />
          <text x={L - 10} y={42} textAnchor="end" fill={INK} fontWeight={700} fontSize={13}>
            {meName}
          </text>
          {CHECK > 0 && (
            <text x={2} y={58} textAnchor="middle" fill={INK} fillOpacity={0.4} fontSize={9}>
              OK
            </text>
          )}
          <g className="pointer-events-auto">{labels}</g>
        </svg>
        {headers}
        {renaming && onRenameSection && (
          <form
            className="absolute left-0 z-20"
            style={{ top: renaming.y, width: L + 40 }}
            onSubmit={(e) => {
              e.preventDefault()
              const v = renaming.value.replace(/\s+/g, " ").trim().slice(0, 40)
              if (v) onRenameSection(renaming.key, v)
              setRenaming(null)
            }}
          >
            <input
              autoFocus
              value={renaming.value}
              maxLength={40}
              aria-label="Section name"
              onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
              onBlur={(e) => { if (e.currentTarget.isConnected) e.currentTarget.form?.requestSubmit() }}
              onKeyDown={(e) => { if (e.key === "Escape") setRenaming(null) }}
              className="w-full rounded border border-amber-300/60 bg-surface px-1.5 py-0.5 text-[11px] font-bold text-foreground focus:outline-none"
            />
          </form>
        )}
      </div>
      <details className="px-1 pt-1 text-[11px] leading-relaxed text-muted">
        <summary className="cursor-pointer select-none text-muted hover:text-foreground">Path key</summary>
        <p className="pt-1">Click a year on a row to set it, drag across years for a run. Active runs it to now. Check a row on the left to approve it for review. Dots are a year, bars a run of years, dashed when it is a best guess. Faded with a check: already on your timeline. Hollow with a question mark: from the archive, not confirmed by you. Bright: new in this draft, or a change to review. The top row is your stories per year.</p>
      </details>
    </div>
  )
}
