#!/usr/bin/env node
// Import snowboard videos and their credits (brief:
// source-intake-videos-and-results-brief-v1.md, PR 2 T3 and T4).
//
// Usage (from the repo root, LOCAL session, needs .env.local):
//   node scripts/import-videos.mjs            dry run (default)
//   node scripts/import-videos.mjs --apply    write events, credits and company links
//
// Reads data/videos/v0.1/{videos,credits}.csv. Skips videos marked Verify and
// credits with a hold value. A video already in the catalog only has blank
// columns filled, so an editor's change is never overwritten. Credits insert
// where missing; person_id is left to scripts/link-event-results.mjs.
// Rows with an existing_id are adopted: type becomes video, blanks are filled.
//
// Rollback: delete from events where added_by = 'script:import-videos' (credits
// and org links cascade; community_events rows go by event_id), and set the two
// adopted rows back to event_type 'gathering'.

import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { createClient } from "@supabase/supabase-js"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const DIR = join(ROOT, "data/videos/v0.1")
const ADDED_BY = "script:import-videos"
const apply = process.argv.includes("--apply")

function env(k) {
  if (process.env[k]) return process.env[k]
  const file = join(ROOT, ".env.local")
  if (!existsSync(file)) return null
  const line = readFileSync(file, "utf8").split("\n").find((l) => l.startsWith(k + "="))
  return line ? line.slice(k.length + 1).trim().replace(/^["']|["']$/g, "") : null
}
const URL_ = env("NEXT_PUBLIC_SUPABASE_URL")
const KEY = env("SUPABASE_SERVICE_ROLE_KEY")
if (!URL_ || !KEY) { console.error("Missing Supabase URL or service role key"); process.exit(1) }
const db = createClient(URL_, KEY, { auth: { persistSession: false } })
const ok = ({ data, error }, what) => { if (error) { console.error(`${what}: ${error.message}`); process.exit(1) } return data }

// CSV with quoted fields.
function readCsv(file) {
  const rows = []
  let row = [], field = "", quoted = false
  const text = readFileSync(join(DIR, file), "utf8").replace(/\r\n/g, "\n")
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
  const [head, ...body] = rows.filter((r) => r.some(Boolean))
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])))
}

const videos = readCsv("videos.csv").filter((v) => v.status !== "Verify")
const slugs = new Set(videos.map((v) => v.slug))
const allCredits = readCsv("credits.csv").filter((c) => slugs.has(c.video_slug))
const credits = allCredits.filter((c) => !c.hold)
// existing_id: the film is already in the catalog under another type, so that row
// is adopted (its type becomes video) instead of being duplicated.
const existingId = new Map(videos.filter((v) => v.existing_id).map((v) => [v.slug, v.existing_id]))
const idOf = (slug) => existingId.get(slug) ?? `video--${slug}`
const list = (s) => s.split(";").map((x) => x.trim()).filter(Boolean)

const rows = videos.map((v) => ({
  id: idOf(v.slug),
  external_ref: `video:${v.slug}`,
  name: v.title,
  event_type: "video",
  // Year-only dates are stored as the bare year, like the events import.
  start_date: v.year,
  year: Number(v.year),
  date_precision: "year",
  production_company: v.production_company || null,
  youtube_url: v.youtube_url || null,
  website_url: v.watch_url || null,
  image_url: v.cover_image || null,
  sources: list(v.sources),
  confidence: v.confidence,
  community_status: v.status === "Verified" ? "verified" : "unverified",
  added_by: ADDED_BY,
}))

const have = new Map(ok(await db.from("events").select("*").in("id", rows.map((r) => r.id)), "read events").map((e) => [e.id, e]))
const fresh = rows.filter((r) => !have.has(r.id))
const fills = rows.filter((r) => have.has(r.id)).map((r) => {
  const cur = have.get(r.id)
  const patch = Object.fromEntries(Object.entries(r).filter(([k, v]) => v !== null && (cur[k] === null || cur[k] === undefined)))
  if (cur.event_type !== "video") patch.event_type = "video"
  return { id: r.id, name: cur.name, patch }
}).filter((f) => Object.keys(f.patch).length)

const missing = [...existingId.values()].filter((id) => !have.has(id))
if (missing.length) { console.error(`existing_id not in the catalog: ${missing.join(", ")}`); process.exit(1) }

// Case-blind: the catalog may capitalise a title differently.
const lowered = new Set(rows.map((r) => r.name.toLowerCase()))
const sameName = (await (async () => {
  const out = []
  for (let from = 0; ; from += 1000) {
    const page = ok(await db.from("events").select("id, name").order("id").range(from, from + 999), "read names")
    out.push(...page)
    if (page.length < 1000) return out
  }
})()).filter((e) => lowered.has(e.name.trim().toLowerCase()) && !rows.some((r) => r.id === e.id))

// Companies link on an exact name only; the rest stay as text.
const orgs = ok(await db.from("orgs").select("id, name").limit(1000), "read orgs")
if (orgs.length === 1000) { console.error("More than 1000 orgs: page this read"); process.exit(1) }
const orgLinks = []
const unmatched = new Set()
for (const v of videos) {
  for (const name of v.production_company.split(" / ").map((s) => s.trim()).filter(Boolean)) {
    const hits = orgs.filter((o) => o.name.trim().toLowerCase() === name.toLowerCase())
    if (hits.length === 1) orgLinks.push({ event_id: idOf(v.slug), org_id: hits[0].id })
    else unmatched.add(name)
  }
}

console.log(apply ? "MODE: apply" : "MODE: dry run (no database writes)")
console.log(`Videos: ${fresh.length} new, ${fills.length} with blanks to fill, ${rows.length - fresh.length - fills.length} unchanged`)
console.log(`Credits: ${credits.length} (${allCredits.length - credits.length} held: ${allCredits.filter((c) => c.hold).map((c) => `${c.credited_as} on ${c.video_slug}`).join(", ") || "none"})`)
console.log(`Company links: ${orgLinks.length}. No exact org: ${[...unmatched].join(", ") || "none"}`)
for (const f of fills) console.log(`Fill ${f.name} [${f.id}]: ${JSON.stringify(f.patch)}`)
if (sameName.length) console.log(`Same name as another event, page slug may clash: ${sameName.map((e) => `${e.name} [${e.id}]`).join(", ")}`)

if (apply) {
  const community = ok(await db.from("communities").select("id").eq("slug", "snowboarding").single(), "read community")
  if (fresh.length) ok(await db.from("events").insert(fresh), "insert videos")
  for (const f of fills) ok(await db.from("events").update(f.patch).eq("id", f.id), `fill ${f.id}`)
  ok(await db.from("community_events").upsert(rows.map((r) => ({ community_id: community.id, event_id: r.id })), { onConflict: "community_id,event_id", ignoreDuplicates: true }), "link community")
  ok(await db.from("event_orgs").upsert(orgLinks, { onConflict: "event_id,org_id", ignoreDuplicates: true }), "link companies")
  ok(await db.from("event_credits").upsert(credits.map((c) => ({
    event_id: idOf(c.video_slug), role: c.role, credited_as: c.credited_as,
    position: Number(c.position) || null, sources: list(c.sources), confidence: c.confidence,
  })), { onConflict: "event_id,role,credited_as", ignoreDuplicates: true }), "insert credits")
  const n = ok(await db.from("event_credits").select("id").in("event_id", rows.map((r) => r.id)), "count credits").length
  console.log(`WROTE. Credits on these videos now: ${n}`)
}
