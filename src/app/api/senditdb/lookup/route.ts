import { NextRequest, NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth"
import { lookupBoards, senditConfigured } from "@/lib/senditdb"

// GET /api/senditdb/lookup?brand=&model=&year=
// Signed-in members only (D7, protects Send It DB's rate limit). Answers 200
// with { matches: [], unavailable: true } on any upstream trouble or when the
// feature is dark (D6, D9). Only documented fields pass through.

const YEAR_RE = /^\d{4}(\/\d{4})?$/

export async function GET(req: NextRequest) {
  const { response } = await requireAuth()
  if (response) return response

  const sp = new URL(req.url).searchParams
  const brand = (sp.get("brand") ?? "").trim()
  const model = (sp.get("model") ?? "").trim()
  const year = (sp.get("year") ?? "").trim()
  if (!brand || !model || brand.length > 100 || model.length > 100) {
    return NextResponse.json({ error: "brand and model are required (1 to 100 characters)" }, { status: 400 })
  }
  if (year && !YEAR_RE.test(year)) {
    return NextResponse.json({ error: "year must be YYYY or YYYY/YYYY" }, { status: 400 })
  }

  if (!senditConfigured()) {
    return NextResponse.json({ matches: [], total: 0, unavailable: true })
  }
  return NextResponse.json(await lookupBoards({ brand, model, year: year || null }))
}
