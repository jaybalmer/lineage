#!/usr/bin/env node
// Import "Snowboard Design: The First 25 Years, Part 2" poster boards (50 boards).
// Same mechanics as scripts/import-museum-poster.mjs (Part 1): crops in
// data/catalog/review/museum-poster-part2/crops/NN.png become tier-1 board_sources image
// rows credited to the International Snowboard Museum (formerly the Canadian
// Snowboarding Museum; boards curated by Jeff Patterson). Boards the catalog lacks are
// inserted, including new year rows where the poster year differs. Brand-only poster
// entries use model "Snowboard". Idempotent; dry run without --apply.
//
// Usage: node scripts/import-museum-poster-part2.mjs [--apply]

import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"
import { createHash, randomUUID } from "node:crypto"
import { createClient } from "@supabase/supabase-js"
import sharp from "sharp"


const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const CROPS = resolve(REPO_ROOT, "data/catalog/review/museum-poster-part2/crops")
const APPLY = process.argv.includes("--apply")

try {
  for (const line of readFileSync(resolve(REPO_ROOT, ".env.local"), "utf8").split("\n")) {
    const t = line.trim(); if (!t || t.startsWith("#")) continue
    const eq = t.indexOf("="); if (eq === -1) continue
    const k = t.slice(0, eq).trim(); let v = t.slice(eq + 1).trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    if (!(k in process.env)) process.env[k] = v
  }
} catch { /* rely on process.env */ }
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

const SOURCE = {
  publisher: "International Snowboard Museum",
  source_url: "https://thesnowboardmuseum.com/",
  doc_title: "Snowboard Design: The First 25 Years, Part 2",
  doc_id: "museum-poster-first-25-years-part-2",
}
const TIER = 1
const BUCKET = "board-images"

const NEW_BRANDS = [
  ["Weber", "US"], ["Freyrie", "IT"], ["Ayack", "JP"], ["Extreme", "SE"], ["PROP", "US"],
  ["Snowsurf", "IT"], ["LOFO", "CA"], ["Funky", "IT"], ["Snowfish", "FR"], ["Clearwater Boards", "AU"],
  ["Diamond", "US"], ["Skosh", "US"], ["Snurf", "FR"], ["DEA", "FR"], ["Bird Surf", "FR"],
  ["Carbon Surf", "FR"], ["Black-Out", "FR"], ["POGO", "DE"], ["Hawaii Surf", "FR"], ["Circle One", "GB"],
  ["Duret", "FR"], ["Skriss", "FR"], ["Wintersurf", "IT"], ["Ia Orana", "FR"], ["Saunzee", "US"], ["Seam", "FR"],
]

// attach: existing board id. add: new board row; `like` copies model_id/first_year/
// year_basis/category from an existing row of the same model (year variant).
const PLAN = [
  { n: 1, add: ["Weber", "Skiboard", 1975] },
  { n: 2, add: ["Flite", "Rocket", 1978], like: "d17ddef0-d7cb-42e3-b326-ffffb41645fd" },
  { n: 3, add: ["Storm", "Snowboard", 1979] },
  { n: 4, add: ["Snurfer", "Pro", 1980] },
  { n: 5, add: ["Freyrie", "White Surf", 1982] },
  { n: 6, add: ["Outland", "Snowboard", 1983] },
  { n: 7, add: ["Ayack", "Flower Craft", 1983] },
  { n: 8, add: ["Extreme", "Snowboard", 1983] },
  { n: 9, add: ["PROP", "Snowboard", 1983] },
  { n: 10, add: ["Slicker", "Snowboard", 1983] },
  { n: 11, add: ["Snowsurf", "Snowboard", 1983] },
  { n: 12, add: ["LOFO", "W1", 1983] },
  { n: 13, add: ["Funky", "Prehistoria", 1984] },
  { n: 14, add: ["Snowfish", "Snowboard (France)", 1984] },
  { n: 15, add: ["Clearwater Boards", "Snowboard", 1984] },
  { n: 16, add: ["Diamond", "Snowboard", 1984] },
  { n: 17, add: ["Kemper", "Freestyle", 1984], like: "a01b2fb7-9705-4bb6-afa7-89c8d101a38a" },
  { n: 18, add: ["Moss Snowstick", "Snowboard", 1984] },
  { n: 19, add: ["Skosh", "Snowboard", 1984] },
  { n: 20, attach: "51d79fb3-4f04-4ab4-ab24-67c282fbf236", year: 1984 }, // Snowtech Vector 1984 (Part 1 #25 is the same row)
  { n: 21, add: ["Snurf", "LOC2", 1984] },
  { n: 22, add: ["DEA", "Snowboard", 1984] },
  { n: 23, add: ["Snowfish", "Snowboard (Switzerland)", 1984] },
  { n: 24, add: ["Bird Surf", "Pintail", 1984] },
  { n: 25, add: ["Carbon Surf", "Snowboard", 1985] },
  { n: 26, add: ["Outland", "160", 1985] },
  { n: 27, add: ["Glacier", "SC150", 1985] },
  { n: 28, add: ["Black-Out", "Snowboard", 1985] },
  { n: 29, add: ["POGO", "Snowboard", 1985] },
  { n: 30, add: ["Nidecker", "Snowboard", 1985] },
  { n: 31, add: ["Wild Duck", "Snowboard", 1985] },
  { n: 32, add: ["Treeline", "Snowboard", 1985] },
  { n: 33, add: ["Sims", "1500 FE Pro (Hasco)", 1985] },
  { n: 34, add: ["HOT", "Firstmodel", 1986] },
  { n: 35, add: ["Hawaii Surf", "Unicorn", 1986] },
  { n: 36, add: ["Apocalypse", "Surf Swallowtail", 1986] },
  { n: 37, add: ["Circle One", "Snowboard", 1986] },
  { n: 38, add: ["Duret", "Snowboard", 1987] },
  { n: 39, add: ["Bird Surf", "Snowboard", 1986] },
  { n: 40, add: ["Skriss", "Escape", 1986] },
  { n: 41, add: ["Wintersurf", "Pintail", 1987] },
  { n: 42, add: ["Ia Orana", "Asym", 1987] },
  { n: 43, add: ["Saunzee", "Drifter", 1987] },
  { n: 44, add: ["HOT", "One Sixty Free", 1988], like: "38d00d3a-71bf-4e11-810f-b9a0f1e2d203" }, // poster: Hot 160 (Jay: same board as One Sixty Free)
  { n: 45, add: ["Seam", "KV Flex", 1987] },
  { n: 46, add: ["Funky", "Pro SE", 1988] },
  { n: 47, attach: "board_1781753036308_k7h4k", year: 1988 }, // poster: Storm Variable Shredder; catalog: Storm Shredder 1988
  { n: 48, add: ["Lamar", "Bert Lamar", 1989] },
  { n: 49, add: ["Rocky Mountain", "Cut", 1989] },
  { n: 50, add: ["Lib Tech", "Matt Cummins", 1990], like: "d2b5ddd2-6c0f-4a54-afcb-033a41cc3b26" },
]

const slug = (s) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")

async function main() {
  // 1. Brands
  for (const [name, country] of NEW_BRANDS) {
    const { data } = await db.from("orgs").select("id").ilike("name", name)
    if (data?.length) { console.log(`brand exists: ${name}`); continue }
    console.log(`${APPLY ? "insert" : "would insert"} brand: ${name}`)
    if (APPLY) {
      const { error } = await db.from("orgs").insert({ id: randomUUID(), name, org_type: "brand", brand_category: "board_brand", country, community_status: "verified", added_by: null })
      if (error) throw new Error(`org ${name}: ${error.message}`)
    }
  }

  // 2. Boards
  let added = 0
  for (const p of PLAN) {
    if (!p.add) continue
    const [brand, model, year] = p.add
    const { data: hit } = await db.from("boards").select("id").eq("brand", brand).eq("model", model).eq("model_year", year)
    if (hit?.length) { p.board_id = hit[0].id; console.log(`#${p.n} board exists: ${brand} ${model} ${year}`); continue }
    let like = null
    if (p.like) {
      const { data } = await db.from("boards").select("model_id, first_year, year_basis, category").eq("id", p.like).single()
      like = data
    }
    const row = {
      id: randomUUID(), brand, model, model_year: year,
      model_id: like ? like.model_id : `${slug(brand)}--${slug(model)}`,
      first_year: like ? like.first_year : (p.firstYear ?? year),
      year_basis: like ? like.year_basis : "earliest_sourced",
      category: like ? like.category : null,
      confidence: "verified", community_status: "verified",
      sources: [SOURCE.source_url], added_by: null,
    }
    p.board_id = row.id
    console.log(`#${p.n} ${APPLY ? "insert" : "would insert"} board: ${brand} ${model} ${year} (model_id ${row.model_id})`)
    if (APPLY) {
      const { error } = await db.from("boards").insert(row)
      if (error) throw new Error(`board #${p.n}: ${error.message}`)
    }
    added++
  }

  // 3. Images
  let imgs = 0
  for (const p of PLAN) {
    const board_id = p.attach ?? p.board_id
    const year = p.year ?? p.add[2]
    const { data: dup } = await db.from("board_sources").select("id").eq("board_id", board_id).eq("doc_id", SOURCE.doc_id).eq("page", p.n)
    if (dup?.length) { console.log(`#${p.n} image exists`); continue }
    const nn = String(p.n).padStart(2, "0")
    const buf = await sharp(resolve(CROPS, `${nn}.png`)).flatten({ background: "#ffffff" }).jpeg({ quality: 92 }).toBuffer()
    const hash = createHash("sha1").update(buf).digest("hex").slice(0, 12)
    const path = `seeded/${board_id}/${TIER}-${hash}.jpg`
    if (!APPLY) { console.log(`#${p.n} would upload ${path}`); imgs++; continue }
    const up = await db.storage.from(BUCKET).upload(path, buf, { contentType: "image/jpeg", upsert: true })
    if (up.error) throw new Error(`upload #${p.n}: ${up.error.message}`)
    const hosted_url = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
    const { error } = await db.from("board_sources").insert({
      board_id, kind: "image", status: "active", source_tier: TIER,
      publisher: SOURCE.publisher, doc_title: SOURCE.doc_title, doc_id: SOURCE.doc_id,
      source_url: SOURCE.source_url, page: p.n, model_year: year, match_type: "manual",
      image_url: null, hosted_url, added_by: null,
    })
    if (error) throw new Error(`board_sources #${p.n}: ${error.message}`)
    imgs++
  }
  console.log(`\n${APPLY ? "done" : "dry run"}: ${added} boards, ${imgs} images`)
}

main().catch((e) => { console.error(e.message); process.exit(1) })
