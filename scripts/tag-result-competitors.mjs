#!/usr/bin/env node
// Tag every rider with a linked result as a competitor in that event: one
// competed_at claim per rider and event, paired with an approved system
// tag_event so the rider can decline it later from /me/tags.
//
// Usage (from the repo root, LOCAL session, needs .env.local). Run after
// scripts/link-event-results.mjs:
//   node scripts/tag-result-competitors.mjs           dry run (default)
//   node scripts/tag-result-competitors.mjs --apply
//
// Idempotent: a rider who already has ANY competed_at claim on the event, shown
// or declined, is skipped. Unlinked names are skipped, and so are names two real
// riders share. No emails, no tokens, nothing pending in anyone's inbox.
//
// Rollback: data/events/review/results-competitor-log.json holds every claim and
// tag_event id written. Claims also carry asserted_by = RESULT_TAG_ASSERTER.

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { randomUUID } from "node:crypto"
import { createClient } from "@supabase/supabase-js"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const { RESULT_TAG_ASSERTER, SHARED_NAMES } = await import(pathToFileURL(join(ROOT, "src/lib/linker-marker.ts")).href)
const LOG = join(ROOT, "data/events/review/results-competitor-log.json")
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
const fail = (error, what) => { if (error) { console.error(`${what}: ${error.message}`); process.exit(1) } }

async function readAll(table, cols, narrow = (q) => q) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await narrow(db.from(table).select(cols)).order("id").range(from, from + 999)
    fail(error, `read ${table}`)
    out.push(...data)
    if (data.length < 1000) return out
  }
}

const [rows, events, people, profiles, claims] = await Promise.all([
  readAll("event_results", "id, event_id, person_id, rider_name, place, discipline, division_label, division_gender, division_class", (q) => q.not("person_id", "is", null)),
  readAll("events", "id, start_date, year"),
  readAll("people", "id, node_status"),
  readAll("profiles", "id, is_archived"),
  // The table, not claims_public: a declined tag must not come back.
  readAll("claims", "id, subject_id, object_id", (q) => q.eq("predicate", "competed_at")),
])
const eventById = new Map(events.map((e) => [e.id, e]))
const personIds = new Map([...people.map((p) => [p.id, p.node_status]), ...profiles.filter((p) => !p.is_archived).map((p) => [p.id, "member"])])
const tagged = new Set(claims.map((c) => `${c.subject_id}|${c.object_id}`))

const cap = (s) => s[0].toUpperCase() + s.slice(1)
function division(r) {
  if (r.division_label) return r.division_label
  const gender = r.division_gender && r.division_gender !== "unspecified" ? cap(r.division_gender) : ""
  return [gender, r.division_class ? cap(r.division_class) : ""].filter(Boolean).join(" ") || null
}

const best = new Map()
const skipped = { shared: 0, noPerson: 0, noEvent: 0, already: 0 }
for (const r of rows) {
  if (SHARED_NAMES.has(r.rider_name.trim().toLowerCase())) { skipped.shared++; continue }
  if (!personIds.has(r.person_id)) { skipped.noPerson++; continue }
  if (!eventById.has(r.event_id)) { skipped.noEvent++; continue }
  const key = `${r.person_id}|${r.event_id}`
  if (tagged.has(key)) { skipped.already++; continue }
  // One tag per event: the best placing speaks for the weekend.
  const cur = best.get(key)
  if (!cur || r.place < cur.place) best.set(key, r)
}

const plan = [...best.values()].map((r) => {
  const ev = eventById.get(r.event_id)
  const claimId = randomUUID()
  const tagId = randomUUID()
  const day = ev.start_date?.length === 10
  return {
    tag: {
      id: tagId, source: "system", asserter_id: null, subject_id: r.person_id,
      subject_tier_at_assert: personIds.get(r.person_id) === "unclaimed" ? "unclaimed" : "standard",
      predicate: "competed_at", moment_ref: { claim_id: claimId },
      status: "approved", decision_at: new Date().toISOString(), display_state: "attributed",
    },
    claim: {
      id: claimId, subject_id: r.person_id, subject_type: "person", predicate: "competed_at",
      object_id: r.event_id, object_type: "event",
      start_date: day ? ev.start_date : ev.year ? `${ev.year}-01-01` : null,
      confidence: "documented", visibility: "public", asserted_by: RESULT_TAG_ASSERTER,
      result: String(r.place), division: division(r), tag_event_id: tagId,
    },
  }
})

const memberTags = plan.filter((p) => personIds.get(p.claim.subject_id) === "member").length
console.log(apply ? "MODE: apply" : "MODE: dry run (no database writes)")
console.log(`Linked results: ${rows.length}`)
console.log(`Competitor tags to write: ${plan.length}, over ${new Set(plan.map((p) => p.claim.object_id)).size} events and ${new Set(plan.map((p) => p.claim.subject_id)).size} riders (${memberTags} on member accounts)`)
console.log(`Result rows skipped: ${skipped.already} already tagged, ${skipped.shared} shared name, ${skipped.noPerson} no such person, ${skipped.noEvent} no such event`)

if (apply && plan.length) {
  const log = existsSync(LOG) ? JSON.parse(readFileSync(LOG, "utf8")) : []
  log.push({ at: new Date().toISOString(), rows: plan.map((p) => [p.claim.id, p.tag.id]) })
  writeFileSync(LOG, JSON.stringify(log) + "\n")
  for (let i = 0; i < plan.length; i += 200) {
    const part = plan.slice(i, i + 200)
    fail((await db.from("tag_events").insert(part.map((p) => p.tag))).error, "insert tag_events")
    fail((await db.from("claims").insert(part.map((p) => p.claim))).error, "insert claims")
  }
  console.log(`WROTE ${plan.length} competitor tags`)
}
