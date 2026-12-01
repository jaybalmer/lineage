#!/usr/bin/env node
// Link event_results.rider_name to catalog people (brief:
// source-intake-videos-and-results-brief-v1.md, PR 1 T1 to T3).
//
// Usage (from the repo root, LOCAL session, needs .env.local):
//   node scripts/link-event-results.mjs                  dry run (default): plan, print, write the review CSV
//   node scripts/link-event-results.mjs --apply          link rows, create unclaimed people
//   node scripts/link-event-results.mjs --literal-names  do not read "WESCOTT Seth" as "Seth Wescott"
//   node scripts/link-event-results.mjs --table event_credits --name-col credited_as
//
// Buckets (D3, D4): an exact match links, a name with nothing close becomes an
// unclaimed person, and anything doubtful is held and lands in the review CSV.
// Never merges, never touches a row that already has a person_id, never writes
// a claim or a tag event. A second --apply links nothing new and creates nobody.
//
// Rollback: every --apply appends to data/<area>/review/*-linking-log.json, which
// holds each created person id and each linked row id. Created people also
// carry the added_by marker for their table (src/lib/linker-marker.ts).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { registerHooks } from "node:module"
import { randomUUID } from "node:crypto"
import { createClient } from "@supabase/supabase-js"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const SRC = join(ROOT, "src")

// @/ alias + extensionless .ts imports for src/lib under bare Node, the same
// hook as scripts/load-podcast-staging.mjs.
const asTsModule = (r) => (r.url.startsWith(pathToFileURL(SRC).href) && r.url.endsWith(".ts") ? { ...r, format: "module-typescript" } : r)
registerHooks({
  resolve(specifier, context, nextResolve) {
    const fromSrc = context.parentURL?.startsWith(pathToFileURL(SRC).href)
    let base = null
    if (specifier.startsWith("@/")) base = join(SRC, specifier.slice(2))
    else if (fromSrc && /^\.\.?\//.test(specifier) && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      base = resolve(dirname(fileURLToPath(context.parentURL)), specifier)
    }
    if (base) {
      for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
        if (existsSync(candidate)) return asTsModule(nextResolve(pathToFileURL(candidate).href, context))
      }
    }
    return asTsModule(nextResolve(specifier, context))
  },
})

function env(k) {
  if (process.env[k]) return process.env[k]
  const file = join(ROOT, ".env.local")
  if (!existsSync(file)) return null
  const line = readFileSync(file, "utf8").split("\n").find((l) => l.startsWith(k + "="))
  return line ? line.slice(k.length + 1).trim().replace(/^["']|["']$/g, "") : null
}

const args = process.argv.slice(2)
const apply = args.includes("--apply")
const valueOf = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined }
const table = valueOf("--table") ?? "event_results"
const nameCol = valueOf("--name-col") ?? "rider_name"
const TARGETS = {
  "event_results.rider_name": { dir: "data/events/review", prefix: "results" },
  "event_credits.credited_as": { dir: "data/videos/review", prefix: "credits" },
}
const target = TARGETS[`${table}.${nameCol}`]
if (!target) { console.error(`Unknown target ${table}.${nameCol}. Known: ${Object.keys(TARGETS).join(", ")}`); process.exit(1) }
const outDir = join(ROOT, target.dir)
const reviewFile = join(outDir, `${target.prefix}-linking-review.csv`)
const summaryFile = join(outDir, `${target.prefix}-linking-summary.md`)
const logFile = join(outDir, `${target.prefix}-linking-log.json`)

const URL_ = env("NEXT_PUBLIC_SUPABASE_URL")
const KEY = env("SUPABASE_SERVICE_ROLE_KEY")
if (!URL_ || !KEY) { console.error("Missing Supabase URL or service role key"); process.exit(1) }
const db = createClient(URL_, KEY, { auth: { persistSession: false } })

const { planNameLinks } = await import(pathToFileURL(join(SRC, "lib", "name-linking.ts")).href)
const { stagingKey } = await import(pathToFileURL(join(SRC, "lib", "podcast-staging.ts")).href)
const { LINKER_ADDED_BY } = await import(pathToFileURL(join(SRC, "lib", "linker-marker.ts")).href)
const { loadCatalogType, selectAll } = await import(pathToFileURL(join(SRC, "lib", "podcast-staging-server.ts")).href)

const check = (error, what) => { if (error) { console.error(`${what}: ${error.message}`); process.exit(1) } }
const CHUNK = 100
const chunks = (list, size = CHUNK) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

console.log(apply ? `MODE: apply (writes people and ${table}.person_id)` : "MODE: dry run (no database writes)")

// CSV with quoted fields.
function parseCsv(text) {
  const rows = []
  let row = [], field = "", quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ",") { row.push(field); field = "" }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = "" }
    else field += c
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  const [head, ...body] = rows
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])))
}

// ── plan ────────────────────────────────────────────────────────────────────
const hasDivisions = table === "event_results"
const rows = await selectAll(db, table, `id, event_id, sources, person_id, ${nameCol}${hasDivisions ? ", division_class" : ""}`)
// people UNION profiles, so a member's results never mint a duplicate of them.
// No merged_at filter: merge_person_into stamps merged_at on the SURVIVOR.
const people = await loadCatalogType(db, "person")
// An archived member is left out of the resolver index, but their name must not
// come back as a fresh unclaimed person either.
const archived = (await selectAll(db, "profiles", "id, display_name, is_archived")).filter((p) => p.is_archived && p.display_name)
for (const p of archived) people.push({ id: p.id, name: p.display_name, label: `${p.display_name} (archived member)` })
const archivedIds = new Set(archived.map((p) => p.id))

const plans = planNameLinks(
  rows.map((r) => ({ id: r.id, name: r[nameCol], sources: r.sources })),
  people,
  { reorder: !args.includes("--literal-names") },
)
for (const p of plans) {
  if (p.personId && archivedIds.has(p.personId)) Object.assign(p, { bucket: "held", personId: null, reasons: ["archived_member"] })
}

// Jay's calls on held names. person_id is a people/profiles id, or "new:Display
// Name" for one new person; rows with the same target fold into that person. A
// decision lifts spelling holds only: never a possible minor (checked below), a
// shared name, an archived member or a name in another script.
const LIFTABLE = new Set(["in_run_twin", "close_match", "single_word", "ambiguous", "not_one_person"])
const decisionsFile = join(outDir, `${target.prefix}-linking-decisions.csv`)
let decided = 0
if (existsSync(decisionsFile)) {
  const byId = new Map(people.map((p) => [p.id, p]))
  const folded = new Map()
  // Looked up by the printed name: folding renames plans as it goes.
  const byPrinted = new Map(plans.map((p) => [p.name, p]))
  for (const d of parseCsv(readFileSync(decisionsFile, "utf8"))) {
    const skip = (why) => console.error(`Decision not applied (${why}): ${d.name} -> ${d.person_id}`)
    const p = byPrinted.get(d.name)
    if (!p) { skip("no such name in this run"); continue }
    if (p.reasons.some((r) => !LIFTABLE.has(r))) { skip(p.reasons.join(" | ")); continue }
    let personId = d.person_id
    if (personId.startsWith("new:")) {
      const name = personId.slice(4)
      const same = people.filter((x) => stagingKey(x.name) === stagingKey(name))
      if (same.length > 1) { skip("several people have that name"); continue }
      // Already made, by an earlier run or somebody else: link, never duplicate.
      personId = same[0]?.id ?? null
      if (!personId) {
        const into = folded.get(name)
        if (into) {
          into.rowIds.push(...p.rowIds)
          into.spellings.push(...p.spellings)
          plans.splice(plans.indexOf(p), 1)
        } else {
          folded.set(name, p)
          Object.assign(p, { name, bucket: "new", personId: null, reasons: [], candidates: [] })
        }
        decided++
        continue
      }
    }
    if (!byId.has(personId)) { skip("no such person"); continue }
    Object.assign(p, { bucket: "matched", personId, reasons: [] })
    decided++
  }
}

// Someone known only from recent grom or junior divisions may still be a child.
// Never mint a public, claimable page for them unseen. Groms start around 5 and
// juniors around 12, so these windows end when the youngest would be 18.
if (hasDivisions) {
  const yearOf = new Map((await selectAll(db, "events", "id, year")).map((e) => [e.id, e.year]))
  const thisYear = new Date().getFullYear()
  const maybeMinor = new Set(rows.filter((r) => {
    const window = { grom: 13, junior: 6 }[r.division_class]
    return window && (yearOf.get(r.event_id) ?? thisYear) >= thisYear - window
  }).map((r) => r.id))
  for (const p of plans) {
    if (p.bucket === "new" && p.rowIds.every((id) => maybeMinor.has(id))) Object.assign(p, { bucket: "held", reasons: ["maybe_minor"] })
  }
}

// Every row belongs to exactly one plan, or a fold has lost or doubled one.
const planned = plans.flatMap((p) => p.rowIds)
if (planned.length !== rows.length || new Set(planned).size !== rows.length) {
  console.error(`Plan covers ${planned.length} rows (${new Set(planned).size} distinct) of ${rows.length}. Stopping.`)
  process.exit(1)
}

const openRows = new Set(rows.filter((r) => !r.person_id).map((r) => r.id))
const open = (p) => p.rowIds.filter((id) => openRows.has(id))
const bucket = (b) => plans.filter((p) => p.bucket === b)
const [matched, fresh, held] = ["matched", "new", "held"].map(bucket)
// "new" with every row already linked means somebody renamed the person since.
const toCreate = fresh.filter((p) => open(p).length > 0)
const rowCount = (list) => list.reduce((n, p) => n + open(p).length, 0)
const memberIds = new Set(people.filter((p) => / \((archived )?member\)$/.test(p.label)).map((p) => p.id))

// ── review CSV ──────────────────────────────────────────────────────────────
const q = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
const createFile = join(outDir, `${target.prefix}-linking-new-people.csv`)
const eventById = new Map(rows.map((r) => [r.id, r.event_id]))
mkdirSync(outDir, { recursive: true })
writeFileSync(reviewFile, [
  "name,reasons,rows,source_spellings,in_run_twins,candidates,example_events",
  ...held.map((p) => [
    p.name,
    p.reasons.join(" | "),
    p.rowIds.length,
    p.spellings.join(" | "),
    p.twins.join(" | "),
    p.candidates.map((c) => `${c.label} [${c.kind} ${c.id}]`).join(" | "),
    [...new Set(p.rowIds.map((id) => eventById.get(id)))].slice(0, 3).join(" | "),
  ].map(q).join(",")),
].join("\n") + "\n")

if (!apply) writeFileSync(createFile, [
  "name,rows,source_spellings",
  ...toCreate.map((p) => [p.name, open(p).length, p.spellings.join(" | ")].map(q).join(",")),
].join("\n") + "\n")

// ── apply ───────────────────────────────────────────────────────────────────
let created = 0
let linked = 0
if (apply) {
  const run = { at: new Date().toISOString(), table, created_people: [], linked_rows: [] }
  const log = existsSync(logFile) ? JSON.parse(readFileSync(logFile, "utf8")) : []
  log.push(run)
  const saveLog = () => writeFileSync(logFile, JSON.stringify(log, null, 1) + "\n")

  const { data: community, error: commErr } = await db.from("communities").select("id").eq("slug", "snowboarding").single()
  check(commErr, "read community")

  for (const part of chunks(toCreate)) {
    const inserts = part.map((p) => {
      p.personId = randomUUID()
      return { id: p.personId, display_name: p.name, community_status: "unverified", node_status: "unclaimed", added_by: LINKER_ADDED_BY[table] }
    })
    // Logged before the write: an id on file that never landed is harmless, a
    // row that landed with no id on file is not.
    run.created_people.push(...inserts.map((r) => ({ id: r.id, name: r.display_name })))
    saveLog()
    check((await db.from("people").insert(inserts)).error, "create people")
    created += inserts.length
    check((await db.from("community_people").insert(inserts.map((r) => ({ community_id: community.id, person_id: r.id })))).error, "link people to community")
  }

  for (const p of [...matched, ...toCreate]) {
    const ids = open(p)
    if (!ids.length) continue
    run.linked_rows.push(...ids.map((id) => ({ id, person_id: p.personId })))
  }
  saveLog()
  for (const part of chunks([...matched, ...toCreate].filter((p) => open(p).length), 10)) {
    await Promise.all(part.map(async (p) => {
      // .is(person_id, null): never overwrite a link somebody else made.
      const { data, error } = await db.from(table).update({ person_id: p.personId }).in("id", open(p)).is("person_id", null).select("id")
      check(error, `link ${p.name}`)
      linked += data.length
    }))
  }
}

// ── summary ─────────────────────────────────────────────────────────────────
const reasonCounts = {}
for (const p of held) for (const r of p.reasons) reasonCounts[r] = (reasonCounts[r] ?? 0) + 1
const members = matched.filter((p) => memberIds.has(p.personId))
const blocked = held.filter((p) => p.reasons.join() === "in_run_twin" && p.candidates.some((c) => c.kind === "exact"))
const weak = toCreate.filter((p) => p.candidates.length)
const lines = [
  `# ${table} linking summary`,
  "",
  `- Mode: ${apply ? "apply" : "dry run"}`,
  `- Rows: ${rows.length}, of which ${rows.length - openRows.size} were already linked`,
  `- Distinct people after folding: ${plans.length}`,
  `- Matched: ${matched.length} names, ${rowCount(matched)} open rows`,
  `- Names settled by decision (matched and new): ${decided}`,
  `- New: ${toCreate.length} names, ${rowCount(toCreate)} open rows`,
  `- Held: ${held.length} names, ${rowCount(held)} open rows`,
  ...Object.entries(reasonCounts).sort((a, b) => b[1] - a[1]).map(([r, n]) => `  - ${r}: ${n}`),
  `- Held names that are one clear catalog match except for an in-run twin: ${blocked.length} (${rowCount(blocked)} rows): ${blocked.map((p) => p.name).join(", ")}`,
  `- Matched to a member account: ${members.map((p) => `${p.name} (${open(p).length})`).join(", ") || "none"}`,
  `- New, with a one-word catalog name nearby: ${weak.map((p) => `${p.name} (${p.candidates.map((c) => c.label).join("; ")})`).join(", ") || "none"}`,
  `- New, named only from a surname-first spelling: ${toCreate.filter((p) => p.reordered).length}`,
  ...(apply ? [`- WROTE: ${created} people created, ${linked} rows linked`] : []),
]
writeFileSync(summaryFile, lines.join("\n") + "\n")
console.log("\n" + lines.slice(2).join("\n"))
console.log(`\nReview CSV: ${reviewFile}${apply ? "" : `\nWould create: ${createFile}`}`)
