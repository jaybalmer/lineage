// FNRad guest introductions, Phase 2: load, list and decide
// (brief fnrad-guest-introductions-brief-v1.md).
//
// Introductions are their own item. They are never stories or mentions, so they
// never move anyone's staged counts (D3). Writes touch ONLY
// podcast_staging_intros; staged stories are read for the overlap flag (D12)
// and nothing about them changes.
//
// Shared by scripts/load-podcast-staging.mjs --intros (bare Node type
// stripping: no enums, no parameter properties, type-only imports marked) and
// the /admin/podcast/staging?tab=intros routes. The client is a parameter.

import type { SupabaseClient } from "@supabase/supabase-js"
import { readTimestamp } from "@/lib/mention-import"
import { reasonsLine, stagingKey } from "@/lib/podcast-staging"
import type { NodeDecision, StoryDecision } from "@/lib/podcast-staging"
import { selectAll } from "@/lib/podcast-staging-server"
import type { ActionResult, BulkPreview } from "@/lib/podcast-staging-actions"

const TABLE = "podcast_staging_intros"
const LIST = "podcast_staging_intro_list"

/** D12: an introduction story is often stamped a line or two before the passage.
 *  The same margin is in the podcast_staging_intro_list view. */
export const OVERLAP_MARGIN_SECONDS = 10

// ── load ────────────────────────────────────────────────────────────────────

type SeedIntro = {
  status?: string
  speaker?: string
  subject_kind?: string
  guests?: string[]
  timestamp_start?: string
  timestamp_end?: string
  excerpt?: string
  confidence?: string
  notes?: string
  reason?: string
  outside_window?: boolean
  /** The name fits more than one real person: leave it for a person to pick. */
  ambiguous_guest?: boolean
  alternates?: { speaker?: string; timestamp_start?: string; timestamp_end?: string; excerpt?: string }[]
}

/** One seed file: <folder>/intros/<slug>.json */
export type IntrosFile = {
  file: string
  episode?: { slug?: string; video_id?: string; guest?: string; air_date?: string }
  intros?: SeedIntro[]
}

export type IntroAlternate = { speaker: string; timestamp_seconds: number; end_seconds: number; excerpt: string }

/** The columns a seed owns. */
export type IntroContent = {
  subject_kind: "guest" | "dedicated"
  speaker_name: string
  status: "found" | "none_found"
  timestamp_seconds: number | null
  end_seconds: number | null
  excerpt: string | null
  confidence: "high" | "low" | null
  notes: string | null
  reason: string | null
  alternates: IntroAlternate[]
  outside_window: boolean
  ambiguous_guest: boolean
}

type StoredIntro = {
  id: string
  episode_id: string
  guest_name: string | null
  guest_node_id: string | null
  guest_picked: boolean
  decision: IntroDecision
  decided_by: string | null
  seed: IntroContent
  revision_pending: IntroContent | null
}

export type IntroLoadReport = {
  files: number
  found: number
  none_found: number
  resolved: number
  unresolved: string[]
  low: number
  dedicated: number
  overlap: number
  to_insert: number
  to_update: number
  to_revise: number
  unchanged: number
  written: number
  refusals: { where: string; why: string }[]
}

const trimmed = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null)

function readSpan(a: string | undefined, b: string | undefined): [number, number] | string {
  const start = readTimestamp(a)
  const end = readTimestamp(b)
  if (start == null || end == null) return `unreadable times "${a ?? ""}" to "${b ?? ""}"`
  if (end <= start) return `end ${b} is not after start ${a}`
  return [start, end]
}

function toContent(i: SeedIntro): IntroContent | string {
  if (i.status !== "found" && i.status !== "none_found") return `unknown status "${i.status ?? ""}"`
  const kind = i.subject_kind ?? "guest"
  if (kind !== "guest" && kind !== "dedicated") return `unknown subject_kind "${kind}"`
  const base = {
    subject_kind: kind as IntroContent["subject_kind"],
    speaker_name: trimmed(i.speaker) ?? "Erik Traulsen",
    notes: trimmed(i.notes),
    outside_window: i.outside_window === true,
    ambiguous_guest: i.ambiguous_guest === true,
  }
  if (i.status === "none_found") {
    if (!trimmed(i.reason)) return "none_found without a reason"
    return { ...base, status: "none_found", timestamp_seconds: null, end_seconds: null, excerpt: null, confidence: null, reason: trimmed(i.reason), alternates: [] }
  }
  const excerpt = trimmed(i.excerpt)
  if (!excerpt) return "found without an excerpt"
  if (i.confidence !== "high" && i.confidence !== "low") return `unknown confidence "${i.confidence ?? ""}"`
  const span = readSpan(i.timestamp_start, i.timestamp_end)
  if (typeof span === "string") return span
  const alternates: IntroAlternate[] = []
  for (const a of i.alternates ?? []) {
    const s = readSpan(a.timestamp_start, a.timestamp_end)
    const text = trimmed(a.excerpt)
    if (typeof s === "string" || !text) return `bad alternate: ${typeof s === "string" ? s : "no excerpt"}`
    alternates.push({ speaker: trimmed(a.speaker) ?? "Erik Traulsen", timestamp_seconds: s[0], end_seconds: s[1], excerpt: text })
  }
  return { ...base, status: "found", timestamp_seconds: span[0], end_seconds: span[1], excerpt, confidence: i.confidence, reason: null, alternates }
}

/** jsonb does not keep key order, so compare on a sorted form. */
function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  )
}

/** The table columns for one seed row (ambiguous_guest lives in seed only). */
function columns(c: IntroContent): Omit<IntroContent, "ambiguous_guest"> {
  const { ambiguous_guest: _drop, ...cols } = c
  void _drop
  return cols
}

type NodeRow = { id: string; normalized_name: string; merged_into: string | null; decision: NodeDecision }

/**
 * Seed name to person node: one match on the staging key, following merges.
 * Keys fold accents, the rule the nodes themselves were keyed with.
 */
function guestResolver(nodes: NodeRow[]): (name: string) => string | null {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const byKey = new Map<string, Set<string>>()
  for (const n of nodes) {
    let cur: NodeRow | undefined = n
    for (let hops = 0; cur?.merged_into && hops < 10; hops++) cur = byId.get(cur.merged_into)
    if (!cur || cur.merged_into || cur.decision === "rejected") continue
    if (!byKey.has(n.normalized_name)) byKey.set(n.normalized_name, new Set())
    byKey.get(n.normalized_name)!.add(cur.id)
  }
  return (name) => {
    const hits = byKey.get(stagingKey(name))
    return hits?.size === 1 ? [...hits][0] : null
  }
}

export async function loadIntros(db: SupabaseClient, files: IntrosFile[], opts: { apply: boolean }): Promise<IntroLoadReport> {
  const [eps, people, stored, stories] = await Promise.all([
    selectAll<{ id: string; video_id: string }>(db, "podcast_staging_episodes", "id, video_id"),
    selectAll<NodeRow & { subject_type: string }>(db, "podcast_staging_nodes", "id, subject_type, normalized_name, merged_into, decision"),
    selectAll<StoredIntro>(db, TABLE, "id, episode_id, guest_name, guest_node_id, guest_picked, decision, decided_by, seed, revision_pending"),
    selectAll<{ id: string; episode_id: string; timestamp_seconds: number }>(db, "podcast_staging_stories", "id, episode_id, timestamp_seconds"),
  ])
  const epByVideo = new Map(eps.map((e) => [e.video_id, e.id]))
  const resolveGuest = guestResolver(people.filter((n) => n.subject_type === "person"))
  const key = (epId: string, guest: string | null) => `${epId}|${guest ?? ""}`
  const byKey = new Map(stored.map((r) => [key(r.episode_id, r.guest_name), r]))
  const storyTimes = new Map<string, number[]>()
  for (const s of stories) {
    if (!storyTimes.has(s.episode_id)) storyTimes.set(s.episode_id, [])
    storyTimes.get(s.episode_id)!.push(s.timestamp_seconds)
  }

  const report: IntroLoadReport = {
    files: files.length, found: 0, none_found: 0, resolved: 0, unresolved: [], low: 0, dedicated: 0, overlap: 0,
    to_insert: 0, to_update: 0, to_revise: 0, unchanged: 0, written: 0, refusals: [],
  }
  const inserts: Record<string, unknown>[] = []
  const updates: { id: string; guard: boolean; patch: Record<string, unknown> }[] = []
  const seen = new Set<string>()
  const now = new Date().toISOString()

  for (const f of files) {
    const epId = f.episode?.video_id ? epByVideo.get(f.episode.video_id) : undefined
    if (!epId) {
      report.refusals.push({ where: f.file, why: `no staged episode for video ${f.episode?.video_id ?? "(none)"}` })
      continue
    }
    for (const intro of f.intros ?? []) {
      const names = intro.guests ?? []
      const where = `${f.file} ${names.join(", ") || "(no guest)"}`
      const content = toContent(intro)
      if (typeof content === "string") { report.refusals.push({ where, why: content }); continue }
      if (names.length > 1 || (content.status === "found" && names.length !== 1)) {
        report.refusals.push({ where, why: "one intro names one guest" })
        continue
      }
      const guest = trimmed(names[0])
      const k = key(epId, guest)
      if (seen.has(k)) { report.refusals.push({ where, why: "a second row for the same episode and guest; first one kept" }); continue }
      seen.add(k)

      const existing = byKey.get(k)
      const resolved = guest && !content.ambiguous_guest ? resolveGuest(guest) : null
      const nodeId = existing?.guest_picked ? existing.guest_node_id : resolved
      if (content.subject_kind === "dedicated") report.dedicated++
      if (content.status === "found") {
        report.found++
        if (content.confidence === "low") report.low++
        if (nodeId) report.resolved++
        else report.unresolved.push(`${guest} (${f.episode?.slug ?? f.file})`)
        const times = storyTimes.get(epId) ?? []
        if (times.some((t) => t >= content.timestamp_seconds! - OVERLAP_MARGIN_SECONDS && t < content.end_seconds!)) report.overlap++
      } else report.none_found++

      if (!existing) {
        report.to_insert++
        inserts.push({ episode_id: epId, guest_name: guest, guest_node_id: nodeId, ...columns(content), seed: content })
        continue
      }
      const seedChanged = canonical(existing.seed) !== canonical(content)
      // Any action by a person, including a hand edit, protects the row.
      const touched = existing.decision !== "pending" || existing.decided_by !== null
      if (touched) {
        if (seedChanged) {
          report.to_revise++
          updates.push({ id: existing.id, guard: false, patch: { revision_pending: content, seed: content, updated_at: now } })
        } else report.unchanged++
        continue
      }
      if (seedChanged || nodeId !== existing.guest_node_id) {
        report.to_update++
        updates.push({ id: existing.id, guard: true, patch: { ...columns(content), seed: content, guest_node_id: nodeId, updated_at: now } })
      } else report.unchanged++
    }
  }

  if (opts.apply) {
    for (let i = 0; i < inserts.length; i += 100) {
      const { error } = await db.from(TABLE).insert(inserts.slice(i, i + 100))
      if (error) throw new Error(`insert intros: ${error.message}`)
      report.written += Math.min(100, inserts.length - i)
    }
    for (const u of updates) {
      let q = db.from(TABLE).update(u.patch).eq("id", u.id)
      // Still untouched at write time, or leave it for the next run.
      if (u.guard) q = q.eq("decision", "pending").is("decided_by", null)
      const { data, error } = await q.select("id")
      if (error) throw new Error(`update intro: ${error.message}`)
      report.written += data?.length ?? 0
    }
  }
  return report
}

// ── list ────────────────────────────────────────────────────────────────────

export type IntroDecision = "pending" | "approved" | "trimmed"

export type IntroOverlap = { id: string; timestamp_seconds: number; title: string; excerpt: string; decision: StoryDecision }

export type IntroListRow = {
  id: string
  episode_id: string
  guest_node_id: string | null
  guest_picked: boolean
  guest_name: string | null
  subject_kind: "guest" | "dedicated"
  speaker_name: string
  status: "found" | "none_found"
  timestamp_seconds: number | null
  end_seconds: number | null
  excerpt: string | null
  confidence: "high" | "low" | null
  notes: string | null
  reason: string | null
  alternates: IntroAlternate[]
  outside_window: boolean
  decision: IntroDecision
  revision_pending: IntroContent | null
  published_intro_id: string | null
  archive_label: string | null
  episode_guest: string | null
  episode_name: string
  air_date: string | null
  video_id: string
  episode_event_id: string | null
  node_name: string | null
  node_decision: NodeDecision | null
  node_subject_id: string | null
  overlap_count: number
  overlaps: IntroOverlap[]
}

export const INTRO_SORTS = {
  guest: "guest_name",
  episode: "archive_label",
  date: "air_date",
  speaker: "speaker_name",
  confidence: "confidence",
  decision: "decision",
} as const
export type IntroSort = keyof typeof INTRO_SORTS

export const INTRO_FILTERS = ["all", "pending", "low", "unresolved", "none_found", "dedicated", "overlap", "approved", "trimmed", "published"] as const
export type IntroFilter = (typeof INTRO_FILTERS)[number]

export type IntroFilters = { filter: IntroFilter; q: string | null; sort: IntroSort; dir: "asc" | "desc"; page: number; open: boolean }

export const INTRO_PAGE_SIZE = 50

export function parseIntroFilters(sp: Record<string, string | string[] | undefined>): IntroFilters {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]?.[0] : sp[k]) as string | undefined
  const filter = one("filter")
  const sort = one("sort")
  return {
    filter: (INTRO_FILTERS as readonly string[]).includes(filter ?? "") ? (filter as IntroFilter) : "all",
    q: one("q")?.trim().slice(0, 100) || null,
    sort: sort && Object.hasOwn(INTRO_SORTS, sort) ? (sort as IntroSort) : "date",
    dir: one("dir") === "desc" ? "desc" : "asc",
    page: Math.max(1, Math.floor(Number(one("page")) || 1)),
    open: one("open") === "1",
  }
}

const COLS =
  "id, episode_id, guest_node_id, guest_picked, guest_name, subject_kind, speaker_name, status, timestamp_seconds, end_seconds, excerpt, confidence, notes, reason, alternates, outside_window, decision, revision_pending, published_intro_id, archive_label, episode_guest, episode_name, air_date, video_id, episode_event_id, node_name, node_decision, node_subject_id, overlap_count"

/** A filter as [column, operator, value] conditions on the list view. */
const CONDITIONS: Record<IntroFilter, [string, string, unknown][]> = {
  all: [],
  pending: [["decision", "eq", "pending"], ["status", "eq", "found"]],
  low: [["confidence", "eq", "low"]],
  unresolved: [["guest_node_id", "is", null], ["status", "eq", "found"]],
  none_found: [["status", "eq", "none_found"]],
  dedicated: [["subject_kind", "eq", "dedicated"]],
  overlap: [["overlap_count", "gt", 0]],
  approved: [["decision", "eq", "approved"]],
  trimmed: [["decision", "eq", "trimmed"]],
  published: [["published_intro_id", "not.is", null]],
}

const like = (q: string) => `%${q.replace(/([%_\\])/g, "\\$1").replace(/[,()"]/g, " ")}%`

export async function listIntros(db: SupabaseClient, f: IntroFilters): Promise<{ rows: IntroListRow[]; total: number; page: number; pageSize: number }> {
  let q = db.from(LIST).select(COLS, { count: "exact" })
  for (const [col, op, value] of CONDITIONS[f.filter]) q = q.filter(col, op, value)
  if (f.q) {
    const t = like(f.q)
    q = q.or(`guest_name.ilike.${t},episode_guest.ilike.${t},archive_label.ilike.${t},excerpt.ilike.${t}`)
  }
  q = q.order(INTRO_SORTS[f.sort], { ascending: f.dir === "asc", nullsFirst: false })
  if (f.sort !== "date") q = q.order("air_date", { ascending: true, nullsFirst: false })
  const from = (f.page - 1) * INTRO_PAGE_SIZE
  const { data, count, error } = await q
    .order("timestamp_seconds", { ascending: true, nullsFirst: false })
    .order("id")
    .range(from, from + INTRO_PAGE_SIZE - 1)
  if (error) throw new Error(`list intros: ${error.message}`)
  const rows = ((data ?? []) as unknown as IntroListRow[]).map((r) => ({ ...r, overlaps: [] as IntroOverlap[] }))

  // The stories behind each overlap flag, read only (D12).
  const flagged = rows.filter((r) => r.overlap_count > 0)
  if (flagged.length) {
    const { data: st, error: sErr } = await db
      .from("podcast_staging_stories")
      .select("id, episode_id, timestamp_seconds, title, excerpt, decision")
      .in("episode_id", [...new Set(flagged.map((r) => r.episode_id))])
      .lt("timestamp_seconds", Math.max(...flagged.map((r) => r.end_seconds ?? 0)))
      .order("timestamp_seconds")
      .range(0, 999)
    if (sErr) throw new Error(`intro overlaps: ${sErr.message}`)
    for (const s of (st ?? []) as (IntroOverlap & { episode_id: string })[]) {
      for (const r of flagged) {
        if (r.episode_id !== s.episode_id) continue
        if (s.timestamp_seconds >= (r.timestamp_seconds ?? 0) - OVERLAP_MARGIN_SECONDS && s.timestamp_seconds < (r.end_seconds ?? 0)) {
          r.overlaps.push({ id: s.id, timestamp_seconds: s.timestamp_seconds, title: s.title, excerpt: s.excerpt, decision: s.decision })
        }
      }
    }
  }
  return { rows, total: count ?? 0, page: f.page, pageSize: INTRO_PAGE_SIZE }
}

export async function introFacetCounts(db: SupabaseClient): Promise<Record<IntroFilter, number>> {
  const counts = await Promise.all(
    INTRO_FILTERS.map(async (name) => {
      let q = db.from(LIST).select("id", { count: "exact", head: true })
      for (const [col, op, value] of CONDITIONS[name]) q = q.filter(col, op, value)
      const { count, error } = await q
      if (error) throw new Error(`intro facets: ${error.message}`)
      return count ?? 0
    }),
  )
  return Object.fromEntries(INTRO_FILTERS.map((name, i) => [name, counts[i]])) as Record<IntroFilter, number>
}

// ── decide ──────────────────────────────────────────────────────────────────

const fail = (status: number, error: string): ActionResult<never> => ({ ok: false, status, error })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type IntroAction = "approve" | "trim" | "restore" | "edit" | "pick_guest" | "accept_revision" | "dismiss_revision"

export async function decideIntro(
  db: SupabaseClient,
  actorId: string,
  id: string,
  body: { action?: unknown; excerpt?: unknown; node_id?: unknown },
): Promise<ActionResult<{ decision: IntroDecision }>> {
  const { data, error: readErr } = await db
    .from(TABLE)
    .select("id, status, excerpt, decision, revision_pending, published_intro_id")
    .eq("id", id)
    .maybeSingle()
  if (readErr) return fail(500, readErr.message)
  const row = data as { status: string; excerpt: string | null; decision: IntroDecision; revision_pending: IntroContent | null; published_intro_id: string | null } | null
  if (!row) return fail(404, "Introduction not found")
  if (row.published_intro_id) return fail(409, "This introduction is published. Unpublish it first.")

  let patch: Record<string, unknown>
  switch (body.action as IntroAction) {
    case "approve":
      if (row.status !== "found" || !row.excerpt) return fail(409, "No introduction was found here, so there is nothing to approve.")
      patch = { decision: "approved" }
      break
    case "trim":
      if (row.status !== "found") return fail(409, "No introduction was found here, so there is nothing to trim.")
      patch = { decision: "trimmed" }
      break
    case "restore":
      patch = { decision: "pending" }
      break
    case "edit": {
      if (row.status !== "found") return fail(409, "No introduction was found here, so there is no text to edit.")
      const excerpt = typeof body.excerpt === "string" ? body.excerpt.trim() : ""
      if (!excerpt) return fail(400, "The introduction needs some text.")
      if (excerpt.length > 4000) return fail(400, "That is too long for an introduction.")
      patch = { excerpt }
      break
    }
    case "pick_guest": {
      if (typeof body.node_id !== "string" || !UUID.test(body.node_id)) return fail(400, "node_id must be a person node")
      const { data: n } = await db.from("podcast_staging_nodes").select("id, subject_type, merged_into").eq("id", body.node_id).maybeSingle()
      const node = n as { id: string; subject_type: string; merged_into: string | null } | null
      if (!node || node.merged_into) return fail(404, "Node not found")
      if (node.subject_type !== "person") return fail(400, "A guest must be a person node.")
      patch = { guest_node_id: node.id, guest_picked: true }
      break
    }
    case "accept_revision": {
      const rev = row.revision_pending
      if (!rev) return fail(400, "This introduction has no pending revision.")
      patch = { ...columns(rev), revision_pending: null }
      // A revision that takes the passage away also takes its decision away.
      if (rev.status === "none_found") patch.decision = "pending"
      break
    }
    case "dismiss_revision":
      patch = { revision_pending: null }
      break
    default:
      return fail(400, "action must be approve, trim, restore, edit, pick_guest, accept_revision or dismiss_revision")
  }

  const now = new Date().toISOString()
  const { data: updated, error } = await db
    .from(TABLE)
    .update({ ...patch, decided_by: actorId, decided_at: now, updated_at: now })
    .eq("id", id)
    .select("decision")
    .maybeSingle()
  if (error) return fail(500, error.message)
  if (!updated) return fail(404, "Introduction not found")
  return { ok: true, decision: (updated as { decision: IntroDecision }).decision }
}

/**
 * "Approve high-confidence intros". Only untouched, found, high-confidence rows
 * with a resolved guest and no overlapping staged story: everything else has
 * something for a person to look at. Dry run unless apply.
 */
export async function bulkApproveIntros(db: SupabaseClient, actorId: string, apply: boolean): Promise<ActionResult<BulkPreview>> {
  type Row = Pick<IntroListRow, "id" | "confidence" | "guest_node_id" | "overlap_count" | "node_decision"> & { decided_by: string | null; revision_pending: unknown }
  const rows: Row[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from(LIST)
      .select("id, confidence, guest_node_id, overlap_count, node_decision, decided_by, revision_pending")
      .eq("decision", "pending")
      .eq("status", "found")
      .order("id")
      .range(from, from + 999)
    if (error) return fail(500, error.message)
    rows.push(...((data ?? []) as Row[]))
    if ((data ?? []).length < 1000) break
  }
  const tally = { touched: 0, low: 0, unresolved: 0, node: 0, overlap: 0 }
  const eligible: string[] = []
  for (const r of rows) {
    if (r.decided_by || r.revision_pending) tally.touched++
    else if (r.confidence !== "high") tally.low++
    else if (!r.guest_node_id) tally.unresolved++
    else if (r.node_decision !== "approved") tally.node++
    else if (r.overlap_count > 0) tally.overlap++
    else eligible.push(r.id)
  }
  let count = eligible.length
  if (apply && eligible.length) {
    count = 0
    const now = new Date().toISOString()
    for (let i = 0; i < eligible.length; i += 200) {
      const { data, error } = await db
        .from(TABLE)
        .update({ decision: "approved", decided_by: actorId, decided_at: now, updated_at: now })
        .in("id", eligible.slice(i, i + 200))
        .eq("decision", "pending")
        .is("decided_by", null)
        .select("id")
      if (error) return fail(500, error.message)
      count += data?.length ?? 0
    }
  }
  return {
    ok: true,
    count,
    left_out: rows.length - eligible.length,
    reasons: reasonsLine([
      [tally.low, "low confidence", "low confidence"],
      [tally.unresolved, "guest unresolved", "guests unresolved"],
      [tally.node, "guest node not approved", "guest nodes not approved"],
      [tally.overlap, "overlaps a staged story", "overlap a staged story"],
      [tally.touched, "already edited or revised", "already edited or revised"],
    ]),
    applied: apply,
  }
}
