#!/usr/bin/env node
// Import "Snowboard Design: The First 25 Years, Part 1" poster boards (50 boards).
// Pictures credited to the International Snowboard Museum (thesnowboardmuseum.com).
//
// Crops live in data/catalog/review/museum-poster/crops/NN.png (NN = poster number).
// Each crop becomes a seeded image: a board_sources row (kind='image', tier 1) with our
// hosted copy in hosted_url (board-images bucket, seeded/{board_id}/1-{hash}.jpg).
// Seeded images never override a member upload or boards.image_url, and tier 0
// (Send It DB) still shows first. Remove one by setting status='removed'.
//
// Boards not in the catalog are inserted (new models, and new year rows where the
// poster's year differs from every existing row of that model, per Jay 2026-12-14).
// Four brands are new orgs. Idempotent: an existing brand+model+model_year board is
// reused, and an image row with the same (board_id, doc_id, page) is skipped.
//
// Usage: node scripts/import-museum-poster.mjs [--apply]   (dry run without --apply)

import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"
import { createHash, randomUUID } from "node:crypto"
import { createClient } from "@supabase/supabase-js"
import sharp from "sharp"

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const CROPS = resolve(REPO_ROOT, "data/catalog/review/museum-poster/crops")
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
  doc_title: "Snowboard Design: The First 25 Years, Part 1",
  doc_id: "museum-poster-first-25-years-part-1",
}
const TIER = 1
const BUCKET = "board-images"

const NEW_BRANDS = ["Wee Willi Winkies", "Powderstick", "Skiboard", "Gordon & Smith"]

// attach: existing board id. add: new board row; `like` copies model_id/first_year/
// year_basis/category from an existing row of the same model (year variant).
const PLAN = [
  { n: 1, attach: "board_1781822179499_obqyt", year: 1965 },
  { n: 2, attach: "board_1781822179499_obqyt", year: 1965 },
  { n: 3, add: ["Winterstick", "Roundtail", 1976], like: "9a68cb6d-30a6-4173-8ac2-1a5d72c72104" },
  { n: 4, add: ["Sims", "Lonnie Toft Skiboard", 1977] },
  { n: 5, attach: "5a07aa03-539d-4df7-9585-1a646503169e", year: 1978 },
  { n: 6, add: ["Barfoot", "#5", 1979] },
  { n: 7, add: ["Barfoot", "Prototype #2", 1979] },
  { n: 8, add: ["Barfoot", "Snoboard #7", 1979] },
  { n: 9, attach: "ae0656e1-1d10-4c98-8c6a-d7f3b15853ef", year: 1979 },
  { n: 10, add: ["Snowtech", "Vector", 1979] },
  { n: 11, attach: "001386d6-6005-4060-b5f3-7b3569122d96", year: 1980 },
  { n: 12, add: ["Burton", "Backhill", 1981], like: "84b5baa6-2078-4a1f-b7ce-1fa2534691e7" },
  { n: 13, add: ["Burton", "Backyard", 1981], like: "5ba72484-d92d-4974-8f2e-9a1c56468bf7" },
  { n: 14, add: ["Barfoot", "BC152", 1982] },
  { n: 15, add: ["Burton", "Backhill", 1982], like: "84b5baa6-2078-4a1f-b7ce-1fa2534691e7" },
  { n: 16, add: ["Wee Willi Winkies", "Transition", 1982] },
  { n: 17, add: ["Sims", "1400 Silver Surfer", 1982] },
  { n: 18, add: ["Burton", "Backhill", 1983], like: "84b5baa6-2078-4a1f-b7ce-1fa2534691e7" },
  { n: 19, add: ["Burton", "Performer", 1983], like: "2db45218-23db-4d91-afcb-9a833051534f" },
  { n: 20, attach: "board_1789052857149_fl9jm", year: 1983 }, // Burton Performer Experimental (poster labels it Powdergun Experimental; Jay confirmed Performer)
  { n: 21, attach: "board_1781887884408_9zu47", year: 1983 },
  { n: 22, add: ["Snowtech", "Alpha", 1983] },
  { n: 23, attach: "02e76c1c-5216-42b9-b22a-89dcfd239f1e", year: 1984 },
  { n: 24, add: ["Flite", "Comp 140", 1984] },
  { n: 25, add: ["Snowtech", "Vector", 1984], firstYear: 1979 },
  { n: 26, add: ["Powderstick", "1590 Freestyle", 1985] },
  { n: 27, add: ["Skiboard", "Yellow Banana", 1985] },
  { n: 28, add: ["Sims", "150 FE", 1985] }, // separate board from the 1500 FE (Jay 2026-12-14)
  { n: 29, attach: "sims_1985_kidwell", year: 1985 },
  { n: 30, add: ["Barfoot", "Freekin' Freestyle Scott Starr", 1986] },
  { n: 31, add: ["Burton", "Cruzer", 1986], like: "9530e3e1-7f6e-47dc-a4fc-d53ac291076a" }, // poster spells "Cruiser"
  { n: 32, add: ["Powderstick", "155 Freestyle", 1986] },
  { n: 33, add: ["Sims", "1500 FE", 1986], like: "f3d87b4c-9387-47c0-bf0a-2f8cfd969871" },
  { n: 34, add: ["Winterstick", "Roundtail Plus", 1986] },
  { n: 35, attach: "4815f701-2674-49a1-b1b5-59466dcf5ae9", year: 1986 },
  { n: 36, add: ["Burton", "Air", 1987], like: "98a431c2-d515-4515-892c-3d27f14ca531" },
  { n: 37, attach: "a82e6770-8e11-41c8-9b1e-93f31f418bf1", year: 1987 },
  { n: 38, attach: "board_1787669361279_8xhw7", year: 1988 },
  { n: 39, attach: "a01b2fb7-9705-4bb6-afa7-89c8d101a38a", year: 1988 },
  { n: 40, add: ["Barfoot", "Twin Tip", 1988], like: "4815f701-2674-49a1-b1b5-59466dcf5ae9" },
  { n: 41, attach: "98a431c2-d515-4515-892c-3d27f14ca531", year: 1988 },
  { n: 42, attach: "4fd9db14-e106-476f-b010-e2328190be8e", year: 1988 },
  { n: 43, add: ["Gordon & Smith", "Halfpipe", 1988] },
  { n: 44, attach: "board_1781885829526_ulq28", year: 1988 },
  { n: 45, add: ["Skull Skates", "Crystal Ocean Bomber", 1988] },
  { n: 46, attach: "833f8a5b-7d17-4c8e-a507-87070dc6d8b5", year: 1989 },
  { n: 47, add: ["Burton", "Air", 1989], like: "98a431c2-d515-4515-892c-3d27f14ca531" },
  { n: 48, add: ["Avalanche", "Kick Freestyle Damian 175", 1989] },
  { n: 49, attach: "1d3413ff-9756-4037-9c4c-509680195313", year: 1989 },
  { n: 50, attach: "93751117-a189-46fc-8106-e9cc383fee92", year: 1990 },
]

const slug = (s) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")

async function main() {
  // 1. Brands
  for (const name of NEW_BRANDS) {
    const { data } = await db.from("orgs").select("id").ilike("name", name)
    if (data?.length) { console.log(`brand exists: ${name}`); continue }
    console.log(`${APPLY ? "insert" : "would insert"} brand: ${name}`)
    if (APPLY) {
      const { error } = await db.from("orgs").insert({ id: randomUUID(), name, org_type: "brand", brand_category: "board_brand", community_status: "verified", added_by: null })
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
