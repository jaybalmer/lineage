import { NextRequest, NextResponse } from "next/server"
import { createServerSupabaseClient } from "@/lib/supabase-server"
import { senditConfigured } from "@/lib/senditdb"

// GET /api/senditdb/mirrors?ids=1,2,3
// Public, read only: the mirror rows behind saved story and My Boards picks, so
// a chip or shelf row can show the colourway name (and picture). No upstream
// call. `configured` gates every images.senditdb.com picture (B5): with the key
// unset, saved variant NAMES still show, pictures do not.
// At most 100 ids per call.

export async function GET(req: NextRequest) {
  const configured = senditConfigured()
  const ids = [...new Set(
    (new URL(req.url).searchParams.get("ids") ?? "")
      .split(",")
      .map((s) => parseInt(s, 10))
      .filter((n) => Number.isInteger(n) && n > 0),
  )].slice(0, 100)
  if (!ids.length) return NextResponse.json({ configured, mirrors: [] })
  try {
    const supabase = await createServerSupabaseClient()
    const { data } = await supabase
      .from("senditdb_boards")
      .select("id, brand, model, season, target, url, thumb_url, variants, merged_into, gone_at")
      .in("id", ids)
    return NextResponse.json({ configured, mirrors: data ?? [] })
  } catch {
    return NextResponse.json({ configured, mirrors: [] })
  }
}
