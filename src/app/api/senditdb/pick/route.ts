import { NextRequest, NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { requireAuth, getServiceClient } from "@/lib/auth"
import { readBoard, upsertMirror, ensureSenditImage, senditConfigured } from "@/lib/senditdb"
import { modelYearOfSeason, normBoardName } from "@/lib/senditdb-shared"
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

/** D16 step 2: same normalised brand + model at this model year. */
async function findByName(db: SupabaseClient, brand: string, model: string, year: number) {
  const nb = normBoardName(brand), nm = normBoardName(model)
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("boards").select("id, brand, model, senditdb_id")
      .eq("model_year", year).order("id").range(from, from + PAGE - 1)
    if (error || !data) return null
    const hit = data.find((b) => normBoardName(b.brand as string) === nb && normBoardName(b.model as string) === nm)
    if (hit) return hit as { id: string; brand: string; model: string; senditdb_id: number | null }
    if (data.length < PAGE) return null
  }
}

/** D17: Linestry's existing spelling of the brand when one normalises the same. */
async function linestryBrandSpelling(db: SupabaseClient, brand: string): Promise<string> {
  const { data: exact } = await db.from("boards").select("brand").ilike("brand", ilikeExact(brand)).limit(1)
  if (exact?.[0]?.brand) return exact[0].brand as string
  const nb = normBoardName(brand)
  const prefix = brand.trim().slice(0, 2)
  if (!nb || prefix.length < 2) return brand
  const { data } = await db.from("boards").select("brand").ilike("brand", `${ilikeExact(prefix)}%`).limit(PAGE)
  const hit = (data ?? []).find((b) => normBoardName(b.brand as string) === nb)
  return (hit?.brand as string | undefined) ?? brand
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
  const byName = await findByName(db, sb.brand, sb.model, year)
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
