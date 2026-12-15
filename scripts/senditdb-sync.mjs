#!/usr/bin/env node
// Send It DB sync: match Linestry boards to Send It DB ids, and keep the mirror fresh.
// Brief: ~/linestry-ops/briefs/senditdb-integration-brief-v1.md (Part A, A5, D33 to D38).
//
//   --backfill  For each board with a model_year and no senditdb_id, look up brand, model
//               and the full season (2026/2027). Link only on exactly one match in OUR
//               season, by the first rule that applies (see chooseMatch): `name` (one exact
//               with our normalised brand AND model, D34), `api_exact` (the API marks exactly
//               one exact; it spells the brand longer), `clean_name` (one match once audience
//               words, "Snowboard" and years are dropped). An unknown brand is retried once
//               under Send It DB's spelling ("Salomon Snowboards" is "Salomon"). Never
//               links across seasons. A link writes boards.senditdb_id, the senditdb_boards mirror row and
//               one board_sources image row (tier 0, publisher 'Send It DB', D21).
//   --apply-review FILE
//               Apply a person's decisions from a CSV with columns board_id, senditdb_id and
//               optional new_model_year. Each row reads /v1/boards/<id>, checks the record's
//               season matches the board's (new) year, then writes the same three things a
//               backfill link writes, plus model_year when given. A board already linked is
//               left alone. Several of our boards may share one Send It DB record (a model and
//               one of its lengths); the pick route takes the oldest. --dry-run touches nothing.
//   --refresh   Re-read every mirror row through /v1/boards/<id> (D37): update thumb,
//               variants, fetched_at; follow mergedFrom; stamp gone_at on a 404. Reads
//               everything first, then writes. More than max(10, 2%) gone or merged in one
//               run is held (nothing structural written, exit 2) unless --allow-mass is given.
//               --dry-run reads and reports only. Runs weekly via scripts/senditdb-refresh.sh.
//
// Options: --dry-run (backfill: writes the CSV, touches nothing), --limit N (at most N
// upstream calls), --board-id ID (backfill one board).
//
// Pace: at most 4 calls a second (D35), honouring Retry-After on a 429.
// The key is read from .env.local and never printed. Request headers are never printed.
//
// Usage:
//   node scripts/senditdb-sync.mjs --backfill --dry-run [--limit N] [--board-id ID]
//   node scripts/senditdb-sync.mjs --backfill [--limit N]
//   node scripts/senditdb-sync.mjs --refresh [--limit N]
//   node scripts/senditdb-sync.mjs --apply-review data/catalog/review/<decisions>.csv [--dry-run]

import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"
import { createClient } from "@supabase/supabase-js"

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, "..")
const REVIEW = resolve(REPO_ROOT, "data", "catalog", "review")

// ── args ──────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2)
const arg = (name) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1] ?? null }
const APPLY_FILE = arg("--apply-review")
const MODE = argv.includes("--backfill") ? "backfill" : argv.includes("--refresh") ? "refresh" : APPLY_FILE ? "apply" : null
const DRY = argv.includes("--dry-run") || argv.includes("--dry")
const LIMIT = arg("--limit") ? parseInt(arg("--limit"), 10) : Infinity
const ONLY_BOARD = arg("--board-id")
if (!MODE) {
  console.error("Usage: node scripts/senditdb-sync.mjs --backfill|--refresh|--apply-review FILE [--dry-run] [--limit N] [--board-id ID]")
  process.exit(1)
}

// ── env ───────────────────────────────────────────────────────────────────────
function loadEnvLocal() {
  try {
    const raw = readFileSync(resolve(REPO_ROOT, ".env.local"), "utf8")
    for (const line of raw.split("\n")) {
      const t = line.trim()
      if (!t || t.startsWith("#")) continue
      const eq = t.indexOf("=")
      if (eq === -1) continue
      const k = t.slice(0, eq).trim()
      let v = t.slice(eq + 1).trim()
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
      if (!(k in process.env)) process.env[k] = v
    }
  } catch { /* rely on process.env */ }
}
loadEnvLocal()
const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
const SENDIT_KEY = process.env.SENDITDB_KEY
const SENDIT_BASE = (process.env.SENDITDB_BASE_URL || "https://senditdb-mcp.sergiykulish-od.workers.dev").replace(/\/+$/, "")
if (!SUPA_URL || !SERVICE) { console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY (set in .env.local)."); process.exit(1) }
if (!SENDIT_KEY) { console.error("Missing SENDITDB_KEY (set in .env.local)."); process.exit(1) }
const db = createClient(SUPA_URL, SERVICE, { auth: { persistSession: false } })

// ── helpers ─────────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** Lower case, letters and digits only (the API's rule; src/lib/senditdb-shared.ts). */
const norm = (s) => String(s ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "")
const toSeason = (y) => `${y - 1}/${y}`
const yearOfSeason = (s) => { const m = /^(\d{4})\/(\d{4})$/.exec(String(s ?? "").trim()); return m ? parseInt(m[2], 10) : null }
function csvOut(rows, cols) {
  const cell = (v) => { const s = String(v ?? ""); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n") + "\n"
}

// Paced upstream GET: 250 ms between calls (4/s, D35), Retry-After on 429.
let calls = 0
let lastCall = 0
async function sendit(path) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = lastCall + 250 - Date.now()
    if (wait > 0) await sleep(wait)
    lastCall = Date.now()
    calls++
    let res
    try {
      res = await fetch(`${SENDIT_BASE}${path}`, {
        headers: { Authorization: `Bearer ${SENDIT_KEY}`, Accept: "application/json" },
        signal: AbortSignal.timeout(10000),
      })
    } catch (e) {
      if (attempt < 3) { await sleep(2000); continue }
      return { status: 0, body: null }
    }
    if (res.status === 429) {
      const ra = parseInt(res.headers.get("retry-after") ?? "60", 10)
      console.warn(`  429 from Send It DB, waiting ${ra}s`)
      await sleep((Number.isFinite(ra) ? ra : 60) * 1000)
      continue
    }
    let body = null
    try { body = await res.json() } catch { /* non-JSON */ }
    return { status: res.status, body }
  }
  return { status: 429, body: null }
}

async function pageAll(build) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...data)
    if (data.length < 1000) return out
  }
}

async function upsertMirror(b, builtAt) {
  const { error } = await db.from("senditdb_boards").upsert({
    id: b.id, brand: b.brand, model: b.model, season: b.season ?? "", target: b.target ?? null,
    url: b.url, thumb_url: b.thumbUrl ?? null, variants: Array.isArray(b.variants) ? b.variants : [],
    built_at: builtAt ?? null, fetched_at: new Date().toISOString(), gone_at: null,
  }, { onConflict: "id" })
  if (error) throw new Error(`mirror upsert ${b.id}: ${error.message}`)
}

/** D21 image row; any existing row for the key (any status) blocks the insert. */
async function ensureImage(boardId, b) {
  if (!b.thumbUrl) return false
  const docId = `senditdb:${b.id}`
  const { data: existing } = await db.from("board_sources").select("id")
    .eq("board_id", boardId).eq("doc_id", docId).eq("kind", "image").limit(1)
  if (existing?.length) return false
  const { error } = await db.from("board_sources").insert({
    board_id: boardId, kind: "image", publisher: "Send It DB", doc_title: null, doc_id: docId,
    source_url: b.url, image_url: b.thumbUrl, hosted_url: null, source_tier: 0,
    model_year: yearOfSeason(b.season), status: "active",
  })
  if (error) throw new Error(`board_sources insert ${boardId}: ${error.message}`)
  return true
}

// ── matching rules (backfill) ───────────────────────────────────────────────
// Keep in step with brandsEquivalent / cleanModelName in src/lib/senditdb-shared.ts,
// which the pick route uses, so picking and the backfill find our boards the same way.
const lookup = (brand, model, year) =>
  sendit(`/v1/lookup?${new URLSearchParams(year ? { brand, model, year } : { brand, model })}`)

/** Our model name without audience words, "Snowboard" or stray years. */
const cleanModel = (m) => norm(String(m)
  .replace(/\b(19|20)\d{2}\b/g, "")
  .replace(/\b((?:wo)?men|kid)['’]?s\b|\b(youth|unisex|snowboard)\b/gi, ""))

/** Rule A: the suggestion that is our brand minus a "Snowboards" suffix, or starts with it. */
function brandAlias(brand, suggestions) {
  const ours = norm(String(brand).replace(/\s*snowboards?$/i, ""))
  if (!ours) return null
  return suggestions.find((s) => { const t = norm(s); return t === ours || t.startsWith(ours) || ours.startsWith(t) }) ?? null
}

/**
 * Pick one match in our season, never across seasons:
 *   name        exactly one `exact` whose normalised brand and model equal ours (the original rule)
 *   api_exact   none of those, but the API marks exactly one `exact` in our season
 *               (it spells the brand longer: "Cardiff Snowcraft", "NOVEMBER SNOWMATERIAL")
 *   clean_name  exactly one match whose model equals ours once audience words,
 *               "Snowboard" and years are dropped ("Chloro Women's Snowboard 2026" = "Chloro")
 */
function chooseMatch(b, matches, season) {
  const inSeason = matches.filter((m) => m.season === season)
  const strict = inSeason.filter((m) => m.match === "exact" && norm(m.brand) === norm(b.brand) && norm(m.model) === norm(b.model))
  if (strict.length === 1) return { match: strict[0], rule: "name" }
  if (strict.length > 1) return { held: "held_multiple_exact" }
  const exact = inSeason.filter((m) => m.match === "exact")
  if (exact.length === 1) return { match: exact[0], rule: "api_exact" }
  if (exact.length > 1) return { held: "held_multiple_exact" }
  const clean = inSeason.filter((m) => cleanModel(m.model) === cleanModel(b.model))
  if (clean.length === 1) return { match: clean[0], rule: "clean_name" }
  return { held: "held_partial_only" }
}

/** For the review list: how far away is the nearest season Send It DB has? */
async function nearestSeason(brand, model, year) {
  const { status, body } = await lookup(brand, model, null)
  if (status !== 200 || !body) return ""
  const seasons = (body.matches ?? []).filter((m) => m.match === "exact").map((m) => m.season).filter((s) => yearOfSeason(s))
  if (!seasons.length) return "; only close names in other seasons"
  const best = seasons.sort((a, b) => Math.abs(yearOfSeason(a) - year) - Math.abs(yearOfSeason(b) - year))[0]
  return `; nearest exact ${best} (${Math.abs(yearOfSeason(best) - year)} off)`
}

// ── backfill ────────────────────────────────────────────────────────────────
async function backfill() {
  let boards = await pageAll(() => {
    let q = db.from("boards").select("id, brand, model, model_year, senditdb_id").order("id")
    if (ONLY_BOARD) q = q.eq("id", ONLY_BOARD)
    return q
  })
  // Send It DB ids already held, so a second board landing on one is a collision.
  const held = new Map()
  for (const b of boards) if (b.senditdb_id) held.set(b.senditdb_id, b.id)

  const rows = []
  const counts = {}
  const bump = (k) => { counts[k] = (counts[k] ?? 0) + 1 }
  let withThumb = 0

  const todo = boards.filter((b) => !b.senditdb_id)
  for (const b of todo) {
    if (calls >= LIMIT) break
    const base = { board_id: b.id, brand: b.brand, model: b.model, model_year: b.model_year }
    if (!b.model_year) { rows.push({ ...base, outcome: "skipped_no_year" }); bump("skipped_no_year"); continue }

    const season = toSeason(b.model_year)
    let brandUsed = b.brand
    let { status, body } = await lookup(brandUsed, b.model, season)
    if (status !== 200 || !body) {
      rows.push({ ...base, outcome: "error", reason: `http ${status}` }); bump("error"); continue
    }
    // Rule A: Send It DB spells the brand differently ("Salomon Snowboards" is
    // "Salomon", "Rome" is "Rome SDS"). Retry once under its suggested spelling.
    if (!(body.matches ?? []).length && body.brandSuggestions?.length) {
      const alt = brandAlias(b.brand, body.brandSuggestions)
      if (alt) {
        const retry = await lookup(alt, b.model, season)
        if (retry.status === 200 && retry.body) { brandUsed = alt; body = retry.body }
      }
    }
    const matches = Array.isArray(body.matches) ? body.matches : []
    const via = brandUsed !== b.brand ? ` (as brand "${brandUsed}")` : ""
    if (!matches.length) {
      const outcome = body.brandSuggestions?.length ? "brand_unknown"
        : body.otherSeasons > 0 ? "other_seasons_only" : "no_match"
      let reason = outcome === "brand_unknown" ? `suggested: ${body.brandSuggestions.slice(0, 3).join(" | ")}`
        : outcome === "other_seasons_only" ? `${body.otherSeasons} in other seasons` : ""
      if (outcome === "other_seasons_only") reason += await nearestSeason(brandUsed, b.model, b.model_year)
      rows.push({ ...base, outcome, reason: reason + via }); bump(outcome); continue
    }
    const pick = chooseMatch(b, matches, season)
    if (!pick.match) {
      const reason = matches.slice(0, 3).map((m) => `${m.id}:${m.match}:${m.brand} ${m.model} ${m.season} ${m.target ?? ""}`.trim()).join(" | ")
      rows.push({ ...base, outcome: pick.held, reason: reason + via }); bump(pick.held); continue
    }
    const m = pick.match
    const row = { ...base, senditdb_id: m.id, senditdb_url: m.url, has_thumb: m.thumbUrl ? "yes" : "no", rule: pick.rule + (via ? "+brand_alias" : "") }
    const holder = held.get(m.id)
    if (holder && holder !== b.id) {
      rows.push({ ...row, outcome: "collision", reason: `already held by ${holder}` }); bump("collision"); continue
    }
    held.set(m.id, b.id)
    if (m.thumbUrl) withThumb++
    rows.push({ ...row, outcome: "linked", reason: `${m.brand} ${m.model} ${m.season}` }); bump("linked"); bump(`  rule ${row.rule}`)

    if (!DRY) {
      await upsertMirror(m, body.builtAt)
      const { error } = await db.from("boards").update({ senditdb_id: m.id }).eq("id", b.id).is("senditdb_id", null)
      if (error) throw new Error(`boards update ${b.id}: ${error.message}`)
      await ensureImage(b.id, m)
    }
  }

  mkdirSync(REVIEW, { recursive: true })
  const cols = ["board_id", "brand", "model", "model_year", "outcome", "rule", "senditdb_id", "senditdb_url", "has_thumb", "reason"]
  if (DRY) {
    const p = resolve(REVIEW, "senditdb-backfill-dryrun.csv")
    writeFileSync(p, csvOut(rows, cols))
    console.log(`Dry run CSV: ${p}`)
  } else {
    const p = resolve(REVIEW, "senditdb-backfill-review.csv")
    writeFileSync(p, csvOut(rows.filter((r) => r.outcome !== "linked"), cols))
    console.log(`Review CSV (everything not linked): ${p}`)
  }
  const summary = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ")
  console.log(`${DRY ? "[dry run] " : ""}backfill: ${rows.length} boards checked, ${calls} calls. ${summary}. Linked with picture: ${withThumb}.`)
}

// ── refresh ─────────────────────────────────────────────────────────────────
async function columnExists(table, column) {
  const { error } = await db.from(table).select(column).limit(1)
  return !error
}

async function refresh() {
  const mirrors = await pageAll(() =>
    db.from("senditdb_boards").select("id, thumb_url, variants, gone_at, merged_into")
      .is("merged_into", null).is("gone_at", null).order("id"))
  // Part B columns may not exist yet; repoint them only when they do.
  const pickTables = []
  for (const t of ["story_boards", "claims"]) {
    if (await columnExists(t, "senditdb_variant_key")) pickTables.push(t)
  }

  // Pass 1: read every record from Send It DB. Nothing is written yet.
  const seen = []
  let errors = 0
  for (const old of mirrors) {
    if (calls >= LIMIT) break
    const { status, body } = await sendit(`/v1/boards/${old.id}`)
    if (status === 404) { seen.push({ old, kind: "gone" }); continue }
    if (status !== 200 || !body?.board) { errors++; continue }
    const b = body.board
    seen.push({ old, b, builtAt: body.builtAt, kind: body.mergedFrom && b.id !== old.id ? "merged" : "same" })
  }
  const gone = seen.filter((x) => x.kind === "gone")
  const merged = seen.filter((x) => x.kind === "merged")
  const same = seen.filter((x) => x.kind === "same")
  const thumbChanged = (x) => (x.old.thumb_url ?? null) !== (x.b.thumbUrl ?? null)
  // jsonb stores object keys in its own order, so compare with keys sorted.
  const canon = (v) => JSON.stringify(v, (_, val) => val && typeof val === "object" && !Array.isArray(val)
    ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b))) : val)
  const variantsChanged = (x) => canon(x.old.variants ?? []) !== canon(x.b.variants ?? [])

  // Brake: an unattended run never retires or repoints more than a few records. A burst of
  // 404s or merges more likely means the API changed or broke than that the catalogue did,
  // so those wait for a person (rerun by hand with --allow-mass) while ordinary updates go ahead.
  const MAX_STRUCTURAL = Math.max(10, Math.ceil(mirrors.length * 0.02))
  const held = gone.length + merged.length > MAX_STRUCTURAL && !argv.includes("--allow-mass")
  const tag = DRY ? "[dry run] " : ""
  for (const x of gone) console.log(`  ${tag}${held ? "[held] " : ""}gone: ${x.old.id}`)
  for (const x of merged) console.log(`  ${tag}${held ? "[held] " : ""}merged: ${x.old.id} -> ${x.b.id}`)

  if (!DRY) {
    // Pass 2: write.
    for (const x of same) {
      await upsertMirror(x.b, x.builtAt)
      if (thumbChanged(x) && x.b.thumbUrl) {
        await db.from("board_sources").update({ image_url: x.b.thumbUrl, source_url: x.b.url })
          .eq("doc_id", `senditdb:${x.b.id}`).eq("kind", "image").eq("status", "active")
      }
    }
    if (!held) {
      for (const { old } of gone) {
        const now = new Date().toISOString()
        await db.from("senditdb_boards").update({ gone_at: now }).eq("id", old.id)
        await db.from("board_sources").update({ status: "removed", removed_reason: "senditdb 404" })
          .eq("doc_id", `senditdb:${old.id}`).eq("kind", "image").eq("status", "active")
      }
      for (const { old, b, builtAt } of merged) {
        await upsertMirror(b, builtAt)
        await db.from("senditdb_boards").update({ merged_into: b.id }).eq("id", old.id)
        const linked = await pageAll(() => db.from("boards").select("id").eq("senditdb_id", old.id).order("id"))
        await db.from("boards").update({ senditdb_id: b.id }).eq("senditdb_id", old.id)
        // The old picture row belongs to the old record: retire it, attach the new one.
        await db.from("board_sources").update({ status: "removed", removed_reason: "senditdb merged" })
          .eq("doc_id", `senditdb:${old.id}`).eq("kind", "image").eq("status", "active")
        for (const l of linked) await ensureImage(l.id, b)
        const keys = (b.variants ?? []).map((v) => v.key)
        for (const t of pickTables) {
          await db.from(t).update({ senditdb_id: b.id }).eq("senditdb_id", old.id)
          // Saved keys the merged board does not list fall back to the board alone.
          let q = db.from(t).update({ senditdb_variant_key: null }).eq("senditdb_id", b.id).not("senditdb_variant_key", "is", null)
          if (keys.length) q = q.not("senditdb_variant_key", "in", `(${keys.map((k) => `"${k.replace(/"/g, '\\"')}"`).join(",")})`)
          await q
        }
      }
    }
  }
  console.log(`${tag}refresh: ${mirrors.length} mirror rows, ${calls} calls. refreshed ${same.length}, thumbs changed ${same.filter(thumbChanged).length}, variants changed ${same.filter(variantsChanged).length}, merged ${merged.length}, gone ${gone.length}, errors ${errors}.${held ? ` HELD: ${gone.length + merged.length} gone or merged is over the limit of ${MAX_STRUCTURAL}; none written. Check, then rerun with --refresh --allow-mass.` : ""}`)
  if (held || errors > Math.max(10, mirrors.length * 0.05)) process.exitCode = 2
}

// ── apply-review ──────────────────────────────────────────────────────────────
function csvIn(text) {
  const rows = []
  let row = [], cell = "", q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (ch === '"') q = false; else cell += ch
    } else if (ch === '"') q = true
    else if (ch === ",") { row.push(cell); cell = "" }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++
      row.push(cell); cell = ""; if (row.some((c) => c !== "")) rows.push(row); row = []
    } else cell += ch
  }
  row.push(cell); if (row.some((c) => c !== "")) rows.push(row)
  const [head, ...body] = rows
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? "").trim()])))
}

async function applyReview() {
  const decisions = csvIn(readFileSync(resolve(REPO_ROOT, APPLY_FILE), "utf8"))
  const c = { linked: 0, year_fixed: 0, skipped_already_linked: 0, errors: 0 }
  for (const d of decisions) {
    const sid = parseInt(d.senditdb_id, 10)
    const newYear = d.new_model_year ? parseInt(d.new_model_year, 10) : null
    const { data: b, error } = await db.from("boards").select("id, brand, model, model_year, senditdb_id").eq("id", d.board_id).maybeSingle()
    if (error || !b) { console.warn(`  ${d.board_id}: board not found`); c.errors++; continue }
    if (b.senditdb_id) { c.skipped_already_linked++; continue }
    const { status, body } = await sendit(`/v1/boards/${sid}`)
    if (status !== 200 || !body?.board) { console.warn(`  ${b.brand} ${b.model}: Send It DB ${sid} http ${status}`); c.errors++; continue }
    const m = body.board
    const year = newYear ?? b.model_year
    if (yearOfSeason(m.season) !== year) {
      console.warn(`  ${b.brand} ${b.model} ${year}: Send It DB ${m.id} is ${m.season}, not applied`); c.errors++; continue
    }
    const tag = `${b.brand} ${b.model} ${b.model_year}${newYear ? ` -> ${newYear}` : ""} => ${m.id} ${m.brand} ${m.model} ${m.season}`
    if (DRY) { console.log(`  [dry] ${tag}`) } else {
      await upsertMirror(m, body.builtAt)
      const patch = newYear ? { senditdb_id: m.id, model_year: newYear } : { senditdb_id: m.id }
      const { error: ue } = await db.from("boards").update(patch).eq("id", b.id).is("senditdb_id", null)
      if (ue) throw new Error(`boards update ${b.id}: ${ue.message}`)
      await ensureImage(b.id, m)
      console.log(`  ${tag}`)
    }
    c.linked++
    if (newYear) c.year_fixed++
  }
  console.log(`${DRY ? "[dry run] " : ""}apply-review: ${decisions.length} decisions, ${calls} calls. linked ${c.linked} (year fixed ${c.year_fixed}), already linked ${c.skipped_already_linked}, errors ${c.errors}.`)
}

;(MODE === "backfill" ? backfill() : MODE === "apply" ? applyReview() : refresh()).catch((e) => {
  console.error(`Failed: ${e.message}`)
  process.exit(1)
})
