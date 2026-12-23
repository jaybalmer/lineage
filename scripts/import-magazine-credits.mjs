#!/usr/bin/env node
// Loads confirmed people from a magazine index into magazine_issues and
// magazine_credits (migration 20261222000002_magazine_mentions.sql).
//
//   node scripts/import-magazine-credits.mjs <index folder>            dry run
//   node scripts/import-magazine-credits.mjs <index folder> --apply    upsert
//
// The folder holds issues.csv, items.csv, mentions.csv and matches.csv. Only
// indexed issues, status "match" people and rows with no hold are loaded.
// Staff lists, contents and cover lines are left out (a cover photo stays).
// Re-runs upsert on the natural key and never touch a member's answer.

import { readFileSync, existsSync } from "node:fs"
import { join, resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { createClient } from "@supabase/supabase-js"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const env = { ...process.env }
if (existsSync(join(ROOT, ".env.local"))) {
  for (const line of readFileSync(join(ROOT, ".env.local"), "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && !env[m[1]]) env[m[1]] = m[2].replace(/^["']|["']$/g, "")
  }
}
const [dir, flag] = process.argv.slice(2)
if (!dir) { console.error("Usage: node scripts/import-magazine-credits.mjs <index folder> [--apply]"); process.exit(1) }

function csv(name) {
  const text = readFileSync(join(resolve(dir), name), "utf8")
  const rows = [[""]]
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i], row = rows[rows.length - 1]
    if (quoted) {
      if (ch !== '"') row[row.length - 1] += ch
      else if (text[i + 1] === '"') { row[row.length - 1] += '"'; i++ }
      else quoted = false
    } else if (ch === '"') quoted = true
    else if (ch === ",") row.push("")
    else if (ch === "\n") rows.push([""])
    else if (ch !== "\r") row[row.length - 1] += ch
  }
  const [head, ...body] = rows.filter((r) => r.length > 1)
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])))
}

const issues = csv("issues.csv").filter((r) => r.status === "Indexed")
const items = new Map(csv("items.csv").map((r) => [`${r.issue_slug}|${r.item_id}`, r]))
const idByName = new Map(csv("matches.csv").filter((r) => r.entity_type === "person" && r.status === "match").map((r) => [r.name_as_printed, r]))
const slugs = new Set(issues.map((r) => r.slug))
const people = csv("mentions.csv").filter((r) => r.entity_type === "person" && slugs.has(r.issue_slug))
const open = people.filter((r) => !r.hold && r.confidence === "verified")

const SKIP_KINDS = new Set(["masthead", "contents", "cover"])
const NOT_PICTURED = /listed as rider in|film cast|team list|named in the intro|ambassador|present the series/
const PRIVATE_PHOTO = /family photo/
const isBio = (item) => /^Contributors\b/.test(item.title)
// "photo of A and B" and "photo of A and photo of B" name two people.
const photoOf = (note) =>
  (note.match(/(?:photo|portrait) of ([^;]+?)(?:;|$)/)?.[1] ?? "").split(/ and (?:photo of )?/).map((n) => n.trim()).filter(Boolean)
const samePage = (a, b) => a.issue_slug === b.issue_slug && a.item_id === b.item_id && a.page === b.page
const only = (xs) => (new Set(xs.map((x) => x.name_as_printed)).size === 1 ? xs[0].name_as_printed : null)

const out = new Map()
function add(src, name, role, withName, extra = {}) {
  const match = idByName.get(name)
  if (!match) return
  const item = items.get(`${src.issue_slug}|${src.item_id}`)
  const row = {
    issue_slug: src.issue_slug, person_id: match.catalog_id, name_as_printed: name, role,
    item_id: item.item_id, item_title: item.title, item_kind: item.kind,
    about: item.title.includes(name) || item.title.includes(match.catalog_name),
    page: Number(src.page), page_label: src.page, with_name: withName ?? "",
    with_person_id: idByName.get(withName)?.catalog_id ?? null, taken_year: null, ...extra,
  }
  const key = [row.issue_slug, row.item_id, row.page, row.person_id, role, row.with_name].join("|")
  if (!out.has(key)) out.set(key, row)
}
const year = (r) => Number(r?.note.match(/dated (\d{4})/)?.[1]) || null

// Photos first: pair each photographer with the rider their note or page names.
const pictured = new Set()
for (const p of open.filter((r) => r.role === "photographer")) {
  const item = items.get(`${p.issue_slug}|${p.item_id}`)
  const noted = photoOf(p.note)
  // A staff list or a bio is not a photo credit, unless it carries a photo.
  const hasPhoto = noted.length > 0 || /opening photo/.test(p.note)
  if (PRIVATE_PHOTO.test(p.note) || ((item.kind === "masthead" || isBio(item)) && !hasPhoto)) continue
  const here = people.filter((r) => r.role === "rider" && samePage(r, p))
  const shooters = people.filter((r) => r.role === "photographer" && samePage(r, p))
  const guess = only(shooters) && here.length === 1 && !here[0].hold && !NOT_PICTURED.test(here[0].note) ? [here[0].name_as_printed] : []
  const named = noted.length ? noted : guess
  // Not sure who is in it: credit the photographer alone, unless a rider here is held.
  if (!named.length && here.some((r) => r.hold)) continue
  for (const rider of named.length ? named : [null]) {
    const row = here.find((r) => r.name_as_printed === rider)
    // A held rider row keeps the whole photo out. A portrait credit is a second
    // photo on the page with its own printed name, so the hold is not about it.
    if (row?.hold && !p.note.startsWith("portrait of")) continue
    const other = rider === p.name_as_printed ? null : rider
    add(p, p.name_as_printed, "took_photo", other, { taken_year: year(row) })
    if (other) {
      add(p, other, "in_photo", p.name_as_printed, { taken_year: year(row) })
      pictured.add(`${p.issue_slug}|${p.item_id}|${p.page}|${other}`)
    }
  }
}
for (const r of open.filter((x) => x.role === "rider")) {
  if (pictured.has(`${r.issue_slug}|${r.item_id}|${r.page}|${r.name_as_printed}`)) continue
  add(r, r.name_as_printed, NOT_PICTURED.test(r.note) ? "mentioned" : "in_photo", null, { taken_year: year(r) })
}

// Words: one line per person per article. A contributor bio is about the writer.
const wordRole = (r, item) =>
  r.role === "writer" && !isBio(item) ? "wrote" : r.role === "illustrator" ? "illustrated" : "mentioned"
const words = new Map()
for (const r of open) {
  const item = items.get(`${r.issue_slug}|${r.item_id}`)
  if (r.role === "rider" || (r.role === "photographer" && !isBio(item)) || SKIP_KINDS.has(item.kind)) continue
  const role = wordRole(r, item)
  const key = [r.issue_slug, r.item_id, r.name_as_printed, role].join("|")
  words.set(key, [...(words.get(key) ?? []), r])
}
for (const rows of words.values()) {
  const r = rows.reduce((a, b) => (Number(b.page) < Number(a.page) ? b : a))
  const item = items.get(`${r.issue_slug}|${r.item_id}`)
  const role = wordRole(r, item)
  const about = role === "mentioned" && item.title.includes(r.name_as_printed)
  const writer = about ? only(people.filter((x) => x.role === "writer" && !x.hold && x.issue_slug === r.issue_slug && x.item_id === r.item_id)) : null
  const whole = about || role === "wrote"
  const pages = [...new Set(rows.map((x) => Number(x.page)))].sort((a, b) => a - b)
  add({ ...r, page: whole ? item.pages.split("-")[0] : r.page }, r.name_as_printed, role,
    writer === r.name_as_printed ? null : writer, { page_label: whole ? item.pages : pages.join(", ") })
}

const credits = [...out.values()]
const used = new Set(credits.map((c) => c.issue_slug))
const issueRows = issues.filter((i) => used.has(i.slug)).map((i) => ({
  slug: i.slug, magazine: i.magazine, issue_label: i.issue_label, year: Number(i.year),
  date_label: i.issue_label.includes(i.year) ? i.issue_label : i.year, page_url_template: i.page_link_template,
}))
for (const i of issueRows) {
  if (!i.year || !i.page_url_template.startsWith("https://") || !i.page_url_template.includes("{page}")) throw new Error(`Bad issue row: ${i.slug}`)
}
for (const i of issueRows) {
  console.log(`\n${i.magazine} ${i.issue_label} (${i.date_label})`)
  for (const c of credits.filter((x) => x.issue_slug === i.slug).sort((a, b) => a.page - b.page))
    console.log(`  p.${c.page_label}  ${c.name_as_printed}  ${c.role}${c.about ? " (about)" : ""}${c.with_name ? ` / ${c.with_name}${c.with_person_id ? "" : " (no link)"}` : ""}${c.taken_year ? ` ${c.taken_year}` : ""}  ${c.item_title}`)
}
console.log(`\n${issueRows.length} issues, ${credits.length} lines, ${new Set(credits.map((c) => c.person_id)).size} people`)

if (flag !== "--apply") { console.log("Dry run: nothing written. Add --apply to load."); process.exit(0) }
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const a = await db.from("magazine_issues").upsert(issueRows, { onConflict: "slug" })
if (a.error) throw new Error(a.error.message)
const b = await db.from("magazine_credits").upsert(credits, { onConflict: "issue_slug,item_id,page,person_id,role,with_name" })
if (b.error) throw new Error(b.error.message)
console.log("Loaded.")
