#!/usr/bin/env node
// Loads a magazine index into magazine_issues, magazine_items and
// magazine_credits (migrations 20261222000002 and 20261222000003). The items
// are the public issue pages; the credits are the people, there and on profiles.
//
//   node scripts/import-magazine-credits.mjs <index folder>            dry run
//   node scripts/import-magazine-credits.mjs <index folder> --apply    upsert
//
// The folder holds issues.csv, items.csv, mentions.csv and matches.csv. Only
// indexed issues, status "match" people and rows with no hold are loaded.
// Staff lists, contents and cover lines are left out (a cover photo stays).
// photos.csv and tricks.csv, when present, fill magazine_photos and the tricks
// on each item (migration 20261222000004).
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
// The Linestry brand each magazine's issues are listed under.
const ORG_BY_MAGAZINE = { "Snowboard Canada": "o20" }
const [dir] = process.argv.slice(2)
if (!dir) { console.error("Usage: node scripts/import-magazine-credits.mjs <index folder> [--items] [--photos] [--apply]"); process.exit(1) }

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
const issueRows = issues.map((i, n) => ({ i, n })).filter(({ i }) => used.has(i.slug)).map(({ i, n }) => ({
  slug: i.slug, magazine: i.magazine, issue_label: i.issue_label, year: Number(i.year),
  date_label: i.issue_label.includes(i.year) ? i.issue_label : i.year, page_url_template: i.page_link_template,
  org_id: ORG_BY_MAGAZINE[i.magazine] ?? null, page_count: Number(i.pages) || null,
  public_slug: i.issue_label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
  position: issues.length - n, // issues.csv runs newest first
}))

// ── The issue pages ─────────────────────────────────────────────────────────
// Memorials, an injury story and interviews with minors never get a public row.
const PRIVATE_ITEMS = new Set([
  "snowboard-canada-sbc-snowboard-331|keenan",
  "snowboard-canada-snowboard-312|ojo",
  "snowboard-canada-snowboard-292|dome-peace",
  "snowboard-canada-snowboard-311|who-dat",
  "snowboard-canada-sbc-snowboard-321|who-dat",
  "snowboard-canada-snowboard-25|club-kids",
])
const SKIP_ITEM_KINDS = new Set(["masthead", "contents"])
// Sentences written for the indexer, not for a reader.
const INDEX_TALK = /\b(index(ed)?|left out|left here|left off|credit(s|ed)?|caption(s|ed)?|print(s|ed)?|misprints|masthead|contents|unnamed|captioned)\b|\bnot (named|explained|shown|drawn|split|indexed)\b|\b(held as|names below|runs? across|sits on|falls? on|interrupt\w*|no byline|shares the page|spread across)\b|\bpages? \d|\bp\d|\bads?\b|^Brands only|without captions|name a rider|no writer|not mentioned by name|children|partner are|^No |^Names and roles|^Text and product|^Photos carry|^House page|^Sequence photo|barcode|picked out|without model names|plus D\.I\.Y|^Signed|no photographer|by the interviewer|shared by two|parking garage|no snowboard content|the intro says|^Issue \d|new parent/i
const cleanNote = (kind, note) =>
  kind === "ad" ? "" : note.split(/(?<=[.!?])\s+/).filter((x) => x && !INDEX_TALK.test(x)).join(" ")

const LINK_TYPES = new Set(["org", "place", "board", "event", "video"])
const matched = new Map(csv("matches.csv").filter((r) => LINK_TYPES.has(r.entity_type) && r.status === "match").map((r) => [`${r.entity_type}|${r.name_as_printed}`, r]))
const linksByItem = new Map()
for (const m of csv("mentions.csv")) {
  if (m.hold || m.confidence !== "verified") continue
  const hit = matched.get(`${m.entity_type}|${m.name_as_printed}`)
  // The magazine naming itself is not news on its own pages.
  if (!hit || Object.values(ORG_BY_MAGAZINE).includes(hit.catalog_id)) continue
  const key = `${m.issue_slug}|${m.item_id}`
  const list = linksByItem.get(key) ?? []
  // A video is an events row, so it links like one.
  const type = hit.entity_type === "video" ? "event" : hit.entity_type
  if (!list.some((l) => l.id === hit.catalog_id)) list.push({ type, id: hit.catalog_id, name: hit.catalog_name || hit.name_as_printed })
  linksByItem.set(key, list)
}
const itemRows = [...items.values()]
  .filter((it) => used.has(it.issue_slug) && !SKIP_ITEM_KINDS.has(it.kind) && !PRIVATE_ITEMS.has(`${it.issue_slug}|${it.item_id}`))
  .map((it, n) => ({
    issue_slug: it.issue_slug, item_id: it.item_id, kind: it.kind, title: it.title, note: cleanNote(it.kind, it.note),
    page: Number(it.pages.match(/\d+/)[0]), page_label: it.pages, position: n,
    links: linksByItem.get(`${it.issue_slug}|${it.item_id}`) ?? [],
  }))

// ── Photos and named tricks ─────────────────────────────────────────────────
const optional = (name) => (existsSync(join(resolve(dir), name)) ? csv(name) : [])
const publicItems = new Map(itemRows.map((it) => [`${it.issue_slug}|${it.item_id}`, it]))
const names = (text) => text.split("|").map((n) => n.trim()).filter(Boolean)
const withId = (n) => ({ name: n, id: idByName.get(n)?.catalog_id ?? null })
const SHOT_TITLE = {
  air: "Rider in the air", halfpipe: "Rider in the halfpipe", rail: "Rider on a rail", jib: "Street or park shot", freeride: "Rider on the mountain",
  race: "Racer on course", portrait: "Portrait", group: "Group photo", lifestyle: "Off the board", crowd: "Crowd", scenic: "Scenery",
}
const photoRows = []
for (const p of optional("photos.csv")) {
  // Children, memorials and film stills are never listed.
  if (!publicItems.has(`${p.issue_slug}|${p.item_id}`) || ["possible minor", "sensitive"].includes(p.hold) || /\bstill \d/.test(p.title)) continue
  const sure = !p.hold
  const named = [...names(p.riders), ...names(p.photographer)]
  const leaks = !sure && named.some((n) => p.title.includes(n) || p.title.includes(n.split(" ").at(-1)))
  const plain = p.title.replace(/\buncredited /gi, "").replace(/, caption names .*$/, "").replace(/,? ?(the )?(same|cover) shot reprinted.*$/i, "").trim()
  photoRows.push({
    issue_slug: p.issue_slug, photo_id: p.photo_id, item_id: p.item_id, page: Number(p.page), position: photoRows.length,
    is_ad: p.placement === "ad", shot: p.shot, sport: p.sport,
    title: leaks ? SHOT_TITLE[p.shot] ?? "Photo" : plain.charAt(0).toUpperCase() + plain.slice(1),
    riders: sure ? names(p.riders).map(withId) : [], photographers: sure ? names(p.photographer).map(withId) : [],
    place: p.place, trick: p.trick,
  })
}
for (const it of itemRows) it.tricks = []
for (const t of optional("tricks.csv")) {
  const list = publicItems.get(`${t.issue_slug}|${t.item_id}`)?.tricks
  if (list && !list.some((x) => x.trick.toLowerCase() === t.trick.toLowerCase() && x.who === t.who)) list.push({ trick: t.trick, who: t.who, page: Number(t.page) })
}
for (const i of issueRows) {
  if (!i.year || !i.page_url_template.startsWith("https://") || !i.page_url_template.includes("{page}")) throw new Error(`Bad issue row: ${i.slug}`)
}
for (const i of issueRows) {
  console.log(`\n${i.magazine} ${i.issue_label} (${i.date_label})`)
  for (const c of credits.filter((x) => x.issue_slug === i.slug).sort((a, b) => a.page - b.page))
    console.log(`  p.${c.page_label}  ${c.name_as_printed}  ${c.role}${c.about ? " (about)" : ""}${c.with_name ? ` / ${c.with_name}${c.with_person_id ? "" : " (no link)"}` : ""}${c.taken_year ? ` ${c.taken_year}` : ""}  ${c.item_title}`)
}
if (process.argv.includes("--items")) {
  for (const it of itemRows) if (it.kind !== "ad") console.log(`${it.issue_slug.slice(17)} ${it.item_id} | ${it.title} | ${it.note} | ${it.links.map((l) => l.name).join(", ")}`)
}
console.log(`\n${itemRows.length} public items, ${itemRows.reduce((n, it) => n + it.links.length, 0)} brand, place, board and event links`)
console.log(`${photoRows.length} photos (${photoRows.filter((p) => p.is_ad).length} in ads), ${photoRows.filter((p) => p.trick).length} with a named trick, ${itemRows.reduce((n, it) => n + it.tricks.length, 0)} tricks in text`)
if (process.argv.includes("--photos")) for (const p of photoRows) console.log(`${p.issue_slug.slice(17)} p.${p.page} ${p.is_ad ? "ad " : ""}| ${p.title} | ${p.riders.map((r) => r.name).join(", ")} | ${p.photographers.map((r) => r.name).join(", ")} | ${p.trick}`)
console.log(`${issueRows.length} issues, ${credits.length} lines, ${new Set(credits.map((c) => c.person_id)).size} people`)

if (!process.argv.includes("--apply")) { console.log("Dry run: nothing written. Add --apply to load."); process.exit(0) }
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const a = await db.from("magazine_issues").upsert(issueRows, { onConflict: "slug" })
if (a.error) throw new Error(a.error.message)
const c = await db.from("magazine_items").upsert(itemRows, { onConflict: "issue_slug,item_id" })
if (c.error) throw new Error(c.error.message)
if (photoRows.length) {
  const d = await db.from("magazine_photos").upsert(photoRows, { onConflict: "issue_slug,photo_id" })
  if (d.error) throw new Error(d.error.message)
}
const b = await db.from("magazine_credits").upsert(credits, { onConflict: "issue_slug,item_id,page,person_id,role,with_name" })
if (b.error) throw new Error(b.error.message)
console.log("Loaded.")
