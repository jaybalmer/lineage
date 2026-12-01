import Link from "next/link"
import type { getServiceClient } from "@/lib/auth"
import { cn } from "@/lib/utils"
import { introFacetCounts, listIntros, parseIntroFilters } from "@/lib/podcast-staging-intros"
import type { IntroFilter, IntroFilters, IntroSort } from "@/lib/podcast-staging-intros"
import { BASE, Empty, FilterChip, Pager } from "../staging-ui"
import { IntrosBulkApprove, IntrosPublish } from "../staging-actions"
import { IntroRow } from "./intro-row"

// Guest introductions review (brief fnrad-guest-introductions-brief-v1.md,
// Phase 2). Filters, sorting and paging are links, rendered from SQL. Each row
// opens in place to the text and its controls.

const FILTER_LABEL: [IntroFilter, string][] = [
  ["all", "All"],
  ["pending", "Pending"],
  ["low", "Low confidence"],
  ["unresolved", "Guest unresolved"],
  ["overlap", "Has overlap"],
  ["dedicated", "Dedicated"],
  ["none_found", "None found"],
  ["approved", "Approved"],
  ["trimmed", "Trimmed"],
  ["published", "Published"],
]

function href(f: IntroFilters, patch: Partial<IntroFilters>): string {
  const next = { ...f, page: 1, ...patch }
  const p = new URLSearchParams({ tab: "intros" })
  if (next.filter !== "all") p.set("filter", next.filter)
  if (next.q) p.set("q", next.q)
  if (next.sort !== "date") p.set("sort", next.sort)
  if (next.dir !== "asc") p.set("dir", next.dir)
  if (next.open) p.set("open", "1")
  if (next.page > 1) p.set("page", String(next.page))
  return `${BASE}?${p.toString()}`
}

function Th({ f, col, label, className }: { f: IntroFilters; col: IntroSort; label: string; className?: string }) {
  const active = f.sort === col
  return (
    <th
      scope="col"
      aria-sort={active ? (f.dir === "asc" ? "ascending" : "descending") : undefined}
      className={cn("text-left font-semibold px-3 py-2", className)}
    >
      <Link
        href={href(f, { sort: col, dir: active && f.dir === "asc" ? "desc" : "asc" })}
        className={cn("inline-flex items-center gap-0.5 hover:text-foreground", active && "text-foreground")}
      >
        {label}
        {active && <span aria-hidden="true">{f.dir === "asc" ? "\u2191" : "\u2193"}</span>}
      </Link>
    </th>
  )
}

export async function IntrosTab({ db, sp }: { db: ReturnType<typeof getServiceClient>; sp: Record<string, string | string[] | undefined> }) {
  const f = parseIntroFilters(sp)
  const [list, counts] = await Promise.all([listIntros(db, f), introFacetCounts(db)])
  return (
    <section>
      <form action={BASE} method="get" className="flex gap-2 mb-3">
        <input type="hidden" name="tab" value="intros" />
        {f.filter !== "all" && <input type="hidden" name="filter" value={f.filter} />}
        {f.sort !== "date" && <input type="hidden" name="sort" value={f.sort} />}
        {f.dir !== "asc" && <input type="hidden" name="dir" value={f.dir} />}
        {f.open && <input type="hidden" name="open" value="1" />}
        <label htmlFor="intro-search" className="sr-only">Search introductions</label>
        <input
          id="intro-search"
          name="q"
          defaultValue={f.q ?? ""}
          placeholder="Search guest, label or text"
          className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-border-default bg-surface text-sm text-foreground placeholder:text-muted"
        />
        <button type="submit" className="px-3 py-2 rounded-lg bg-[var(--accent)] text-white text-sm font-medium">Search</button>
      </form>
      <div className="flex flex-wrap gap-1.5 pb-3">
        {FILTER_LABEL.map(([id, label]) => (
          <FilterChip key={id} href={href(f, { filter: id })} active={f.filter === id}>{label} {counts[id]}</FilterChip>
        ))}
      </div>
      <div className="flex flex-wrap items-start gap-3 mb-3">
        <IntrosBulkApprove />
        <IntrosPublish />
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <p className="text-xs text-muted">{list.total} {list.total === 1 ? "introduction" : "introductions"}</p>
        <FilterChip href={href(f, { open: !f.open, page: f.page })} active={f.open}>Show all text</FilterChip>
        {f.q && <FilterChip href={href(f, { q: null })} active={false}>Clear search</FilterChip>}
      </div>
      {list.rows.length === 0 ? (
        <Empty>No introductions match.</Empty>
      ) : (
        <div className="rounded-xl border border-border-default overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-surface-2 text-[11px] uppercase tracking-wide text-muted">
              <tr>
                <Th f={f} col="guest" label="Guest" />
                <Th f={f} col="episode" label="Episode" className="hidden sm:table-cell" />
                <Th f={f} col="date" label="Aired" className="hidden sm:table-cell" />
                <Th f={f} col="speaker" label="Speaker" className="hidden md:table-cell" />
                <Th f={f} col="confidence" label="Confidence" className="hidden sm:table-cell" />
                <Th f={f} col="decision" label="Decision" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {list.rows.map((r) => <IntroRow key={`${r.id}-${f.open}`} row={r} defaultOpen={f.open} />)}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={list.page} pageSize={list.pageSize} total={list.total} hrefFor={(p) => href(f, { page: p })} />
    </section>
  )
}
