"use client"

// The Path view, on the FNRad Archive and the Collective (ported from the podcast Sketches Path, admin
// sketch-engine.ts drawPath). One node, year by year: the top row is the
// node's own stories per year; below it, each row is someone or something told
// in the same stories, starting at the first year they are told together. A
// dot is a year with shared stories; a faint bar is a story dated across more
// than SPAN_YEARS years. Plain SVG, no d3.
//
// On the Collective, claimed years sit behind the stories: a flat bar for a span
// (rode at, sponsored by), a hollow dot for a point (contest, board). A claim
// with no shared story gets a row of its own, structure only.

import { useEffect, useMemo, useRef, useState } from "react"
import { ENTITY_COLORS } from "@/lib/entity-colors"
import { CLAIM_POINTS, SPAN_YEARS, TYPE_LABELS } from "@/lib/story-graph-shared"
import type { GraphClaimMark, GraphIndex, GraphStructure } from "@/lib/story-graph-shared"
import type { ExplorerStory } from "@/lib/graph-surface"
import { PREDICATE_LABELS } from "@/lib/utils"

const KIND = ["rider", "place", "brand", "event", "board"] as const
const color = (t: number) => ENTITY_COLORS[KIND[t]].glow
/** Rows shown per type, in ARCHIVE_TYPES order (the Sketches K). */
const ROWS = [12, 9, 9, 6, 5]
/** Structure-only rows shown per type: the rest are counted, not drawn. */
const CLAIM_ROWS = [6, 4, 4, 6, 4]
const MIN_YEAR = 1960
const MAX_YEAR = new Date().getFullYear()
const FONT = "var(--font-body), system-ui, sans-serif"

type Co = { key: string; j: number | null; name: string; href: string | null; marks: GraphClaimMark[]; total: number; dated: number; y: Map<number, number>; spans: [number, number][]; first: number; last: number }

/** The years a story is drawn at, or a span for a wide range. */
function storyYears(s: ExplorerStory): { ys: number[]; span: [number, number] | null } {
  const { start: a, end: b } = s
  if (a == null) return { ys: [], span: null }
  const end = b ?? a
  if (a < MIN_YEAR || a > MAX_YEAR) return { ys: [], span: null }
  if (end - a > SPAN_YEARS) return { ys: [], span: [a, Math.min(end, MAX_YEAR)] }
  const ys: number[] = []
  for (let y = a; y <= Math.min(end, MAX_YEAR); y++) ys.push(y)
  return { ys, span: null }
}

export function ArchivePath({
  label,
  index,
  sel,
  stories,
  structure,
  keyToIndex,
  types,
  pair,
  year,
  onPair,
  onYear,
  onOpen,
}: {
  /** Text alternative for the drawing. */
  label: string
  index: GraphIndex
  sel: number
  stories: ExplorerStory[]
  /** Claimed years. Absent on the FNRad surface. */
  structure?: GraphStructure
  keyToIndex: Map<string, number>
  types: boolean[]
  pair: number | null
  year: number | null
  onPair: (j: number, year: number | null) => void
  onYear: (y: number) => void
  /** Open another node (structure-only rows share no story to pair on). */
  onOpen: (j: number) => void
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(900)
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(320, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const n = index.nodes[sel]
  const model = useMemo(() => {
    const own = new Map<number, number>()
    const ownSpans: [number, number][] = []
    const co = new Map<string, Co>()
    const row = (key: string, j: number | null, name: string, href: string | null): Co => ({ key, j, name, href, marks: [], total: 0, dated: 0, y: new Map(), spans: [], first: 9999, last: 0 })
    let dated = 0
    for (const s of stories) {
      const { ys, span } = storyYears(s)
      if (ys.length || span) dated++
      ys.forEach((y) => own.set(y, (own.get(y) ?? 0) + 1))
      if (span) ownSpans.push(span)
      for (const key of s.others) {
        const j = keyToIndex.get(key)
        if (j == null) continue
        let c = co.get(key)
        if (!c) {
          c = row(key, j, index.nodes[j][2], null)
          co.set(key, c)
        }
        c.total++
        if (ys.length || span) c.dated++
        ys.forEach((y) => c!.y.set(y, (c!.y.get(y) ?? 0) + 1))
        if (span) c.spans.push(span)
      }
    }
    for (const mark of structure?.marks ?? []) {
      const [key, , from, to] = mark
      if (from < MIN_YEAR || from > MAX_YEAR) continue
      let c = co.get(key)
      if (!c) {
        const j = keyToIndex.get(key) ?? null
        const named = structure!.nodes[key]
        c = row(key, j, j != null ? index.nodes[j][2] : named.name, named.href)
        co.set(key, c)
      }
      c.marks.push([key, mark[1], from, Math.min(to, MAX_YEAR), mark[4]])
    }

    // Rows: per type, the most shared, plus a few that only have claimed years.
    const sections: { t: number; rows: Co[]; hidden: number }[] = []
    TYPE_LABELS.forEach((_, t) => {
      if (!types[t]) return
      const ofType = [...co.values()].filter((c) => c.key.startsWith(`${t}:`) && !(c.j != null && index.nodes[c.j][6]))
      const told = ofType
        .filter((c) => c.total > 0)
        .sort((p, q) => q.total - p.total)
        .slice(0, ROWS[t])
      const claimed = ofType.filter((c) => c.total === 0).sort((p, q) => claimedYears(q) - claimedYears(p) || firstClaim(p) - firstClaim(q) || p.name.localeCompare(q.name))
      const rows = [...told, ...claimed.slice(0, CLAIM_ROWS[t])]
      if (rows.length) sections.push({ t, rows, hidden: Math.max(0, claimed.length - CLAIM_ROWS[t]) })
    })
    // Claimed years widen the chart only for rows that are drawn.
    const all = [...own.keys(), ...ownSpans.flat(), ...sections.flatMap((s) => s.rows.flatMap((c) => c.marks.flatMap((m) => [m[2], m[3]])))]
    return { own, ownSpans, sections, dated, range: all.length ? [Math.min(...all) - 1, Math.max(...all) + 1] : null }
  }, [stories, structure, keyToIndex, types, index])

  // Narrow screens: a slimmer name column, and open scrolled to the busiest year.
  const L = width < 600 ? 118 : 200
  const maxName = width < 600 ? 16 : 28
  const peakYear = useMemo(() => {
    let best: number | null = null
    for (const [y, v] of model.own) if (best == null || v > (model.own.get(best) ?? 0)) best = y
    return best
  }, [model])
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !model.range || peakYear == null || el.scrollWidth <= el.clientWidth) return
    const [a0, b0] = model.range
    const cw0 = Math.max(13, Math.min(22, Math.floor((width - L - 90) / (b0 - a0 + 1))))
    // Centre the peak in the part of the chart the pinned names leave visible.
    el.scrollLeft = Math.max(0, L + (peakYear - a0 + 0.5) * cw0 - (L + el.clientWidth) / 2)
  }, [peakYear, model.range, width, L])

  if (!stories.length && !model.range) return <Note>No stories with a moment yet for {n[2]}.</Note>
  if (!model.range) return <Note>None of the stories about {n[2]} have a year yet, so there is no path to draw. They are all listed below.</Note>

  const [a, b] = model.range
  const clampY = (y: number) => Math.max(a, Math.min(b, y))
  const cw = Math.max(13, Math.min(22, Math.floor((width - L - 90) / (b - a + 1))))
  const X = (y: number) => L + (y - a + 0.5) * cw
  const W = L + (b - a + 1) * cw + 80
  const rh = 20
  const top = n[0]
  const mx = Math.max(1, ...model.own.values())

  // Rows ordered by the first year they share, told or claimed.
  const sections = model.sections.map(({ t, rows, hidden }) => ({
    t,
    hidden,
    rows: rows
      .map((c): Co => {
        const d = [...c.y.keys()].filter((y) => y >= a && y <= b)
        const ends = c.spans.flat().map(clampY)
        return { ...c, first: d.length || ends.length ? Math.min(...d, ...ends) : 9999, last: d.length ? Math.max(...d) : 0 }
      })
      .sort((p, q) => Math.min(p.first, firstClaim(p)) - Math.min(q.first, firstClaim(q)) || q.total - p.total),
  }))
  const hasMarks = sections.some((s) => s.rows.some((c) => c.marks.length))

  let y0 = 74
  const body: React.ReactNode[] = []
  // Names sit in their own pinned layer so they stay put while the years scroll.
  const labels: React.ReactNode[] = []
  const active = new Map<number, number>()
  for (const { t, rows, hidden } of sections) {
    labels.push(
      <text key={`h${t}`} x={0} y={y0 + 13} fill="#ffffff" fillOpacity={0.45} fontWeight={700}>
        {TYPE_LABELS[t]}
        {hidden > 0 && (
          <tspan fontWeight={300}>
            {" "}
            · {hidden.toLocaleString("en-US")} more claimed
          </tspan>
        )}
      </text>,
    )
    y0 += 20
    for (const c of rows) {
      const told = c.total > 0
      // A story row opens its pair; a structure-only row opens the other node.
      const open = () => {
        if (told) onPair(c.j!, null)
        else if (c.j != null) onOpen(c.j)
      }
      const cy = y0 + rh / 2
      const mxc = Math.max(1, ...c.y.values())
      const ds = [...c.y.keys()].filter((y) => y >= a && y <= b)
      const und = c.total - c.dated
      const on = c.j != null && pair === c.j
      const label = (
        <text
            key={`l${c.key}`}
            x={L - 10}
            y={cy + 1}
            textAnchor="end"
            dominantBaseline="middle"
            fill="#ffffff"
            fillOpacity={on ? 1 : told ? 0.8 : 0.55}
            fontWeight={on ? 700 : 300}
            className="cursor-pointer"
            onClick={open}
          >
            {c.name.length > maxName ? `${c.name.slice(0, maxName - 1)}…` : c.name}
            <title>{told ? `${c.name}: ${c.total} shared ${c.total === 1 ? "story" : "stories"}` : `${c.name}: claimed, no shared story yet`}</title>
          </text>
      )
      // Claimed but in no story anywhere: the name links to its page instead.
      labels.push(
        c.j == null && c.href ? (
          <a key={`a${c.key}`} href={c.href}>
            {label}
          </a>
        ) : (
          label
        ),
      )
      body.push(
        <g key={`r${c.key}`}>
          {c.marks
            .filter((m) => !isPoint(m))
            .map(([, predicate, p, q, approx], k) => (
              <rect
                key={`c${k}`}
                x={X(p) - cw / 2}
                y={cy - 7}
                width={(q - p + 1) * cw}
                height={14}
                rx={2}
                fill={color(t)}
                fillOpacity={0.14}
                stroke={color(t)}
                strokeOpacity={0.35}
                strokeDasharray={approx ? "3 3" : undefined}
                className={told || c.j != null ? "cursor-pointer" : undefined}
                onClick={open}
              >
                <title>{claimTitle(c.name, predicate, p, q, approx)}</title>
              </rect>
            ))}
          {c.spans.map(([p, q], k) => (
            <rect
              key={`s${k}`}
              x={X(clampY(p)) - cw / 2}
              y={cy - 4}
              width={(clampY(q) - clampY(p) + 1) * cw}
              height={8}
              rx={4}
              fill={color(t)}
              opacity={0.16}
              className="cursor-pointer"
              onClick={open}
            >
              <title>{`${n[2]} and ${c.name}: a story dated ${p} to ${q}`}</title>
            </rect>
          ))}
          {ds.length > 0 && (
            <line x1={X(c.first)} x2={X(c.last)} y1={cy} y2={cy} stroke={color(t)} strokeWidth={2} opacity={0.45} />
          )}
          {ds.map((y) => {
            active.set(y, Math.max(active.get(y) ?? 0, cy))
            const v = c.y.get(y)!
            const hit = on && year === y
            return (
              <circle
                key={y}
                cx={X(y)}
                cy={cy}
                r={3.5 + (3.5 * v) / mxc}
                fill={color(t)}
                stroke={hit ? "#ffffff" : "#1C1917"}
                strokeWidth={2}
                className="cursor-pointer"
                onClick={() => onPair(c.j!, y)}
              >
                <title>{`${n[2]} and ${c.name}, ${y}: ${v} ${v > 1 ? "stories" : "story"}`}</title>
              </circle>
            )
          })}
          {c.marks.filter(isPoint).map(([, predicate, p, , approx], k) => {
            const v = c.y.get(p)
            return (
              <circle
                key={`p${k}`}
                cx={X(p)}
                cy={cy}
                r={v ? 6.5 + (3.5 * v) / mxc : 5}
                fill="transparent"
                // A ring around a dot must not take the dot's click.
                pointerEvents={v ? "none" : undefined}
                stroke={color(t)}
                strokeOpacity={0.8}
                strokeWidth={1.5}
                strokeDasharray={approx ? "2 2" : undefined}
                className={told || c.j != null ? "cursor-pointer" : undefined}
                onClick={open}
              >
                <title>{claimTitle(c.name, predicate, p, p, approx)}</title>
              </circle>
            )
          })}
          {und > 0 && (
            <text x={W - 70} y={cy + 1} dominantBaseline="middle" fill="#ffffff" fillOpacity={0.4} className="cursor-pointer" onClick={open}>
              {und} more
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

  return (
    <div ref={wrapRef} className="w-full">
      <div className="relative">
      <div ref={scrollRef} className="overflow-x-auto px-4 pb-2 pt-4">
        <svg
          width={W}
          height={y0 + 10}
          viewBox={`0 0 ${W} ${y0 + 10}`}
          role="img"
          aria-label={label}
          style={{ fontFamily: FONT, fontSize: 11 }}
          className="block select-none"
        >
          {model.ownSpans.map(([p, q], k) => (
            <rect key={`os${k}`} x={X(clampY(p)) - cw / 2} y={44} width={(clampY(q) - clampY(p) + 1) * cw} height={6} rx={3} fill={color(top)} opacity={0.16}>
              <title>{`A story about ${n[2]} dated ${p} to ${q}`}</title>
            </rect>
          ))}
          {years
            .filter((y) => y % 5 === 0)
            .map((y) => (
              <text key={`yl${y}`} x={X(y)} y={12} textAnchor="middle" fill="#ffffff" fillOpacity={0.45}>
                {y}
              </text>
            ))}
          <line x1={X(a)} x2={X(b)} y1={50} y2={50} stroke={color(top)} strokeWidth={2} />
          {years.map((y) => {
            const v = model.own.get(y) ?? 0
            if (!v) return null
            const bh = 4 + (v / mx) * 26
            return (
              <rect
                key={`b${y}`}
                x={X(y) - cw / 2 + 1.5}
                y={50 - bh}
                width={cw - 3}
                height={bh}
                rx={3}
                fill={color(top)}
                stroke={year === y && pair == null ? "#ffffff" : "none"}
                className="cursor-pointer"
                onClick={() => onYear(y)}
              >
                <title>{`${y}: ${v} ${v > 1 ? "stories" : "story"} about ${n[2]}`}</title>
              </rect>
            )
          })}
          <text x={W - 70} y={46} fill="#ffffff" fillOpacity={0.4}>
            no year
          </text>
          {[...active].map(([y, cy]) => (
            <line key={`w${y}`} x1={X(y)} x2={X(y)} y1={52} y2={cy} stroke="#ffffff" strokeOpacity={0.08} />
          ))}
          {body}
        </svg>
      </div>
      {/* Pinned names: same coordinates as the chart, over its left margin. */}
      <svg
        width={L + 16}
        height={y0 + 10}
        viewBox={`-16 0 ${L + 16} ${y0 + 10}`}
        aria-hidden="true"
        style={{ fontFamily: FONT, fontSize: 11 }}
        className="pointer-events-none absolute left-0 top-4 select-none"
      >
        <rect x={-16} y={0} width={L + 10} height={y0 + 10} fill="#171412" opacity={0.94} />
        <text x={L - 10} y={46} textAnchor="end" fill="#ffffff" fontWeight={700} fontSize={13}>
          {n[2].length > maxName ? `${n[2].slice(0, maxName - 1)}…` : n[2]}
        </text>
        <g className="pointer-events-auto">{labels}</g>
      </svg>
      </div>
      <p className="px-4 pb-4 text-xs font-light leading-relaxed text-white/45">
        The top row is {n[2]}: stories per year. Each line below is someone or something told in the same stories, starting the
        first year they are told together. Click a dot, a name or a year to read those stories. {model.dated.toLocaleString("en-US")} of{" "}
        {stories.length.toLocaleString("en-US")}{" "}
        stories have a year; &ldquo;more&rdquo; counts shared stories without one.
        {hasMarks && (
          <span className="mt-1 block">Bars are claimed years. Dots are stories. Hollow dots are claimed contests and boards.</span>
        )}
      </p>
    </div>
  )
}

const isPoint = (m: GraphClaimMark) => (CLAIM_POINTS as readonly string[]).includes(m[1])
const firstClaim = (c: Co) => Math.min(9999, ...c.marks.map((m) => m[2]))

/** Distinct years claimed, for ranking structure-only rows. */
function claimedYears(c: Co): number {
  const ys = new Set<number>()
  for (const [, , p, q] of c.marks) for (let y = p; y <= q; y++) ys.add(y)
  return ys.size
}

function claimTitle(name: string, predicate: string, p: number, q: number, approx: boolean): string {
  const label = (PREDICATE_LABELS as Record<string, string>)[predicate] ?? predicate.replace(/_/g, " ")
  return `${name}: ${label.toLowerCase()}, ${p === q ? p : `${p} to ${q}`}${approx ? ", approximate" : ""} (claimed)`
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="px-5 py-10 text-sm font-light leading-relaxed text-white/60">{children}</p>
}
