import { NextRequest, NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { requireAuth, getServiceClient } from "@/lib/auth"
import { readBoard, upsertMirror, ensureSenditImage, senditConfigured } from "@/lib/senditdb"
import { modelYearOfSeason, normBoardName, brandsEquivalent, modelsEquivalent } from "@/lib/senditdb-shared"
import { insertMemberBoard, ilikeExact, newBoardId } from "@/lib/catalog-board"

// POST /api/senditdb/pick { senditdb_id }
//
// A member tapped a Send It DB card. The browser sends only the id; the server
// re-reads the record from Send It DB (D15), refreshes the mirror, then finds
// or creates the Linestry board (D16 to D19) and attaches the picture (D21).
//
// Answers:
//   { ok: true, board, created, tokens_awarded, mirror }
//   { ok: false, reason: "season_unknown", mirror }   (D18: needs a year from the rider)
//   { ok: false, reason: "unavailable" }               (dark, 404, or upstream trouble)

const BOARD_COLUMNS = "id, brand, model, model_year, shape, external_ref, image_url, community_status, added_by, created_at, senditdb_id"
const PAGE = 1000

type Candidate = { id: string; brand: string; model: string; senditdb_id: number | null }

/**
 * D16 step 2: our board for this record at this model year. Uses the same
 * matching as the backfill (scripts/senditdb-sync.mjs) so a pick never makes a
 * second copy of a board we already hold under another spelling: the brand may
 * be spelled longer on either side ("Rome" / "Rome SDS", "Salomon Snowboards" /
 * "Salomon") and the model may carry audience words, "Snowboard" or a year.
 * Preference: exact normalised name first, then a board not yet linked (or
 * linked to this record), then any.
 */
async function findByName(db: SupabaseClient, brand: string, model: string, year: number, senditId: number) {
  const nb = normBoardName(brand), nm = normBoardName(model)
  const hits: Candidate[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("boards").select("id, brand, model, senditdb_id")
      .eq("model_year", year).order("id").range(from, from + PAGE - 1)
    if (error || !data) break
    for (const b of data as Candidate[]) {
      if (brandsEquivalent(b.brand, brand) && modelsEquivalent(b.model, model)) hits.push(b)
    }
    if (data.length < PAGE) break
  }
  if (!hits.length) return null
  const free = (c: Candidate) => c.senditdb_id == null || c.senditdb_id === senditId
  const strict = (c: Candidate) => normBoardName(c.brand) === nb && normBoardName(c.model) === nm
  return hits.find((c) => strict(c) && free(c)) ?? hits.find(free) ?? hits.find(strict) ?? hits[0]
}

/**
 * D17: Linestry's existing spelling of the brand, when we hold one that is the
 * same brand (the most used, if we hold more than one: "Salomon" and
 * "Salomon Snowboards"). Otherwise Send It DB's spelling.
 */
async function linestryBrandSpelling(db: SupabaseClient, brand: string): Promise<string> {
  const prefix = brand.trim().slice(0, 2)
  if (prefix.length < 2) return brand
  const counts = new Map<string, number>()
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("boards").select("brand").ilike("brand", `${ilikeExact(prefix)}%`)
      .order("id").range(from, from + PAGE - 1)
    if (error || !data) break
    for (const r of data) {
      const b = r.brand as string
      if (brandsEquivalent(b, brand)) counts.set(b, (counts.get(b) ?? 0) + 1)
    }
    if (data.length < PAGE) break
  }
  let best: string | null = null
  for (const [b, n] of counts) if (best === null || n > (counts.get(best) ?? 0)) best = b
  return best ?? brand
}

export async function POST(req: NextRequest) {
  const { user, response } = await requireAuth()
  if (response) return response

  let body: { senditdb_id?: unknown }
  try { body = await req.json() } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 })
  }
  const requested = typeof body.senditdb_id === "number" ? body.senditdb_id : Number(body.senditdb_id)
  if (!Number.isInteger(requested) || requested <= 0) {
    return NextResponse.json({ ok: false, error: "senditdb_id must be a positive integer" }, { status: 400 })
  }
  if (!senditConfigured()) return NextResponse.json({ ok: false, reason: "unavailable" })

  const read = await readBoard(requested)
  if (!read.ok) return NextResponse.json({ ok: false, reason: "unavailable" })
  const sb = read.board // on mergedFrom this is already the surviving record

  const db = getServiceClient()
  await upsertMirror(db, sb, read.builtAt)
  if (read.mergedFrom) {
    await db.from("senditdb_boards").update({ merged_into: sb.id }).eq("id", read.mergedFrom)
  }
  const mirror = {
    id: sb.id, brand: sb.brand, model: sb.model, season: sb.season, target: sb.target,
    url: sb.url, thumb_url: sb.thumbUrl, variants: sb.variants,
  }
  const image = { id: sb.id, url: sb.url, thumbUrl: sb.thumbUrl, season: sb.season }

  const readLinestryBoard = async (id: string) =>
    (await db.from("boards").select(BOARD_COLUMNS).eq("id", id).maybeSingle()).data

  // (1) A board already linked to this record.
  const { data: linked } = await db
    .from("boards").select("id").eq("senditdb_id", sb.id).order("created_at").limit(1)
  if (linked?.[0]?.id) {
    const id = linked[0].id as string
    await ensureSenditImage(db, id, image)
    return NextResponse.json({ ok: true, board: await readLinestryBoard(id), created: false, tokens_awarded: 0, mirror })
  }

  const year = modelYearOfSeason(sb.season)
  if (year === null) {
    return NextResponse.json({ ok: false, reason: "season_unknown", mirror })
  }

  // (2) Same normalised brand + model at this model year.
  const byName = await findByName(db, sb.brand, sb.model, year, sb.id)
  if (byName) {
    if (byName.senditdb_id == null) {
      await db.from("boards").update({ senditdb_id: sb.id }).eq("id", byName.id).is("senditdb_id", null)
    } else if (byName.senditdb_id !== sb.id) {
      // D19: never overwrite a different link; the refresh script reconciles.
      console.warn(`[senditdb/pick] board ${byName.id} already links ${byName.senditdb_id}, picked ${sb.id}`)
    }
    await ensureSenditImage(db, byName.id, image)
    return NextResponse.json({ ok: true, board: await readLinestryBoard(byName.id), created: false, tokens_awarded: 0, mirror })
  }

  // (3) Create, the same way a member adds a board (D17).
  const brand = await linestryBrandSpelling(db, sb.brand)
  const result = await insertMemberBoard(db, user.id, {
    id: newBoardId(),
    brand,
    model: sb.model,
    model_year: year,
    external_ref: sb.url,
  })
  if (result.status === "error") {
    return NextResponse.json({ ok: false, error: result.error }, { status: 500 })
  }
  const boardId = result.id
  await db.from("boards").update({ senditdb_id: sb.id }).eq("id", boardId).is("senditdb_id", null)
  await ensureSenditImage(db, boardId, image)
  return NextResponse.json({
    ok: true,
    board: await readLinestryBoard(boardId),
    created: result.status === "created",
    tokens_awarded: result.status === "created" ? result.tokens_awarded : 0,
    mirror,
  })
}
