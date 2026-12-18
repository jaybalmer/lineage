#!/usr/bin/env node
// Podcast episode intake: find the newest upload, fetch its transcript, and
// author the episode row, so the podcast-mentions skill can go from "there's a
// new episode" to a seed without a trip through the app or a transcript site.
//
// Usage (from repo root):
//   node scripts/podcast-episode.mjs latest [--show fnrad]
//       List the channel's recent uploads (YouTube's public RSS feed, no key)
//       and say which already have an episode in the catalog. Flags duplicate
//       titles (the channel sometimes uploads an episode twice).
//   node scripts/podcast-episode.mjs transcript <youtube url|id> [--show fnrad]
//       Fetch the timestamped transcript from the ScriptHaul API and write it to
//       podcast-seeds/<date> - <title>.txt ("[mm:ss] text" lines, the same shape
//       the scripthaul.com web tool produces). Needs SCRIPTHAUL_API_KEY.
//   node scripts/podcast-episode.mjs create <youtube url|id> [--show fnrad] [--apply] [--actor <uuid>]
//       Create the episode event, mirroring POST /api/admin/show-episode
//       (event_type 'episode', show_org_id, start_date, year, episode_number,
//       media_url, community junction) plus episode_label. Dry run by default.
//       Idempotent: an episode with the same show + episode_number, or the same
//       media URL, is reported and left alone. The episode is created private
//       (public_enabled stays false); making it public stays a manual action on
//       the episode page.
//
// Episode numbering follows the catalog convention: S12E12 -> episode_number
// 1212, episode_label "S12E12". Title and upload date come from the RSS feed;
// a video older than the feed window needs --title and --date.
//
// Reads NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SCRIPTHAUL_API_KEY
// and MENTIONS_IMPORT_ACTOR_ID from the environment, falling back to .env.local.

import { readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, resolve as resolvePath } from "node:path"
import { createClient } from "@supabase/supabase-js"

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolvePath(__dirname, "..")

// ── shows ───────────────────────────────────────────────────────────────────
const SHOWS = {
  fnrad: {
    name: "FNRad Podcast",
    show_org_id: "org_1780983954531_18txw",
    channel_id: "UC34a41SYaPXJZ-5JzXmAbZg",
    community_slug: "snowboarding",
  },
}

// ── args ────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2)
const cmd = argv[0]
function flag(name) {
  const i = argv.indexOf(`--${name}`)
  return i !== -1 ? argv[i + 1] : null
}
const APPLY = argv.includes("--apply")
const showKey = flag("show") ?? "fnrad"
const SHOW = SHOWS[showKey]
const positional = argv.slice(1).filter((a, i, arr) => !a.startsWith("--") && !(arr[i - 1] ?? "").startsWith("--"))

if (!["latest", "transcript", "create"].includes(cmd) || !SHOW) {
  console.error("Usage: node scripts/podcast-episode.mjs <latest|transcript|create> [youtube url|id] [--show fnrad] [--apply] [--actor <uuid>] [--title <t>] [--date YYYY-MM-DD]")
  console.error(`Known shows: ${Object.keys(SHOWS).join(", ")}`)
  process.exit(1)
}

// ── env ─────────────────────────────────────────────────────────────────────
function loadEnvLocal() {
  try {
    const raw = readFileSync(resolvePath(REPO_ROOT, ".env.local"), "utf8")
    for (const line of raw.split("\n")) {
      const t = line.trim()
      if (!t || t.startsWith("#")) continue
      const eq = t.indexOf("=")
      if (eq === -1) continue
      const key = t.slice(0, eq).trim()
      let val = t.slice(eq + 1).trim()
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1)
      if (!(key in process.env)) process.env[key] = val
    }
  } catch {
    // no .env.local; rely on process.env
  }
}
loadEnvLocal()

function db() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY (checked env and .env.local).")
    process.exit(1)
  }
  return createClient(url, key, { auth: { persistSession: false } })
}

// ── helpers ─────────────────────────────────────────────────────────────────
function videoIdOf(input) {
  if (!input) return null
  const s = String(input).trim()
  if (/^[\w-]{11}$/.test(s)) return s
  const m = s.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/)
  return m ? m[1] : null
}
const watchUrl = (id) => `https://www.youtube.com/watch?v=${id}`

/** "Michi Albin - FNRad S12E12" -> { season: 12, episode: 12, number: 1212, label: "S12E12" } */
function parseEpisode(title) {
  const m = String(title).match(/\bS(\d{1,2})\s*E(\d{1,3})\b/i)
  if (!m) return null
  const season = parseInt(m[1], 10)
  const episode = parseInt(m[2], 10)
  return { season, episode, number: season * 100 + episode, label: `S${season}E${episode}` }
}

function decodeXml(s) {
  return s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
}

/** Recent uploads from the channel's public RSS feed (newest first, about 15). */
async function feed() {
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${SHOW.channel_id}`)
  if (!res.ok) throw new Error(`YouTube feed HTTP ${res.status}`)
  const xml = await res.text()
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
    id: (e.match(/<yt:videoId>([^<]+)</) ?? [])[1],
    title: decodeXml((e.match(/<title>([^<]*)</) ?? [])[1] ?? ""),
    published: ((e.match(/<published>([^<]+)</) ?? [])[1] ?? "").slice(0, 10),
  }))
}

async function videoMeta(id) {
  const t = flag("title")
  const d = flag("date")
  if (t && d) return { id, title: t, published: d }
  const hit = (await feed()).find((v) => v.id === id)
  if (hit) return { id, title: t ?? hit.title, published: d ?? hit.published }
  console.error(`Video ${id} is not in the channel's recent feed. Pass --title and --date.`)
  process.exit(1)
}

async function catalogEpisodes() {
  const { data, error } = await db()
    .from("events")
    .select("id, name, episode_number, media_url, public_enabled")
    .eq("show_org_id", SHOW.show_org_id)
  if (error) throw new Error(error.message)
  return data ?? []
}

// ── latest ──────────────────────────────────────────────────────────────────
/** Width / height of the player, from YouTube's public oEmbed. */
async function aspect(id) {
  try {
    const res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl(id))}&format=json`)
    const j = await res.json()
    return j.width / j.height
  } catch {
    return 0
  }
}

// The channel uploads each episode twice: a 16:9 video (the one the catalog
// links) and a 4:3 copy. Group by title and point at the 16:9 one.
async function cmdLatest() {
  const [videos, eps] = await Promise.all([feed(), catalogEpisodes()])
  const groups = new Map()
  for (const v of videos) groups.set(v.title, [...(groups.get(v.title) ?? []), v])
  console.log(`${SHOW.name}: ${groups.size} recent episodes (${videos.length} uploads), newest first\n`)
  for (const [title, copies] of groups) {
    let primary = copies[0]
    if (copies.length > 1) {
      const ratios = await Promise.all(copies.map((c) => aspect(c.id)))
      primary = copies[ratios.indexOf(Math.max(...ratios))]
    }
    const ep = parseEpisode(title)
    const ids = copies.map((c) => c.id)
    const match =
      eps.find((e) => ids.includes(videoIdOf(e.media_url))) ?? (ep ? eps.find((e) => e.episode_number === ep.number) : null)
    const status = match ? `in catalog (${match.id})` : ep ? "NOT IN CATALOG" : "no SxxEyy in title, skip"
    const others = copies.filter((c) => c !== primary).map((c) => c.id)
    console.log(`${primary.published}  ${title}`)
    console.log(`            ${watchUrl(primary.id)}${others.length ? `  (also uploaded as ${others.join(", ")})` : ""}`)
    console.log(`            ${status}`)
  }
}

// ── transcript ──────────────────────────────────────────────────────────────
async function cmdTranscript(id) {
  const key = process.env.SCRIPTHAUL_API_KEY
  if (!key) {
    console.error("Missing SCRIPTHAUL_API_KEY. Get a free key at https://api.scripthaul.com and add it to .env.local.")
    process.exit(1)
  }
  const meta = await videoMeta(id)
  const qs = new URLSearchParams({ video_id: id, format: "timestamped", language: "en", fallback: "true" })
  let url = `https://api.scripthaul.com/v1/transcript?${qs}`
  let body = null
  for (let attempt = 0; attempt < 12; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${key}` } })
    const text = await res.text()
    if (res.status === 202) {
      const poll = JSON.parse(text).poll_url
      url = new URL(poll, "https://api.scripthaul.com").toString()
      await new Promise((r) => setTimeout(r, 5000))
      continue
    }
    if (!res.ok) {
      console.error(`ScriptHaul HTTP ${res.status}: ${text.slice(0, 400)}`)
      process.exit(1)
    }
    body = text
    break
  }
  if (body == null) {
    console.error("ScriptHaul did not finish in time; re-run to pick up the cached result.")
    process.exit(1)
  }
  // The JSON wrapper carries the rendered transcript; a raw text body is used as is.
  let transcript = body
  try {
    const j = JSON.parse(body)
    transcript = j.transcript ?? j.text ?? j.content ?? j.data ?? body
    if (typeof transcript !== "string") transcript = JSON.stringify(transcript, null, 1)
  } catch {
    // plain text
  }
  const safeTitle = meta.title.replace(/[/\\:*?"<>|]/g, "-").trim()
  const out = resolvePath(REPO_ROOT, "podcast-seeds", `${meta.published} - ${safeTitle}.txt`)
  writeFileSync(out, `# ${meta.title}\n# ${watchUrl(id)}\n\n${transcript.trim()}\n`)
  console.log(`Transcript: ${out.replace(REPO_ROOT + "/", "")} (${transcript.split("\n").length} lines)`)
}

// ── create ──────────────────────────────────────────────────────────────────
async function cmdCreate(id) {
  const meta = await videoMeta(id)
  const ep = parseEpisode(meta.title)
  if (!ep) {
    console.error(`No SxxEyy in "${meta.title}". This script only numbers episodes it can parse.`)
    process.exit(1)
  }
  const eps = await catalogEpisodes()
  const existing = eps.find((e) => e.episode_number === ep.number) ?? eps.find((e) => videoIdOf(e.media_url) === id)
  const row = {
    name: meta.title,
    event_type: "episode",
    show_org_id: SHOW.show_org_id,
    start_date: meta.published,
    year: parseInt(meta.published.slice(0, 4), 10),
    episode_number: ep.number,
    episode_label: ep.label,
    media_url: watchUrl(id),
    community_status: "verified",
  }
  console.log(`Show:    ${SHOW.name}`)
  console.log(`Episode: ${JSON.stringify(row, null, 1)}`)
  if (existing) {
    console.log(`\nAlready in the catalog as ${existing.id} ("${existing.name}"). Nothing to do.`)
    return
  }
  if (!APPLY) {
    console.log("\nDry run. Re-run with --apply to create it.")
    return
  }
  const actor = flag("actor") ?? process.env.MENTIONS_IMPORT_ACTOR_ID ?? null
  if (!actor) {
    console.error("--apply needs an actor: pass --actor <profiles.id> or set MENTIONS_IMPORT_ACTOR_ID.")
    process.exit(1)
  }
  const client = db()
  const newId = `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const { error } = await client.from("events").insert({ id: newId, ...row, added_by: actor })
  if (error) {
    console.error(`Insert failed: ${error.message}`)
    process.exit(1)
  }
  const { data: comm } = await client.from("communities").select("id").eq("slug", SHOW.community_slug).maybeSingle()
  if (comm?.id) {
    await client.from("community_events").upsert({ community_id: comm.id, event_id: newId }, { onConflict: "community_id,event_id" })
  }
  console.log(`\nCreated ${newId}. It is private until made public on the episode page.`)
}

// ── main ────────────────────────────────────────────────────────────────────
if (cmd === "latest") {
  await cmdLatest()
} else {
  const id = videoIdOf(positional[0])
  if (!id) {
    console.error("Give a YouTube URL or 11-character video id.")
    process.exit(1)
  }
  if (cmd === "transcript") await cmdTranscript(id)
  else await cmdCreate(id)
}
