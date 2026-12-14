import { NextRequest, NextResponse } from "next/server"
import { createServerSupabaseClient } from "@/lib/supabase-server"
import { senditConfigured } from "@/lib/senditdb"

// GET /api/senditdb/board?board_id=
// Public. Reads boards.senditdb_id, then its mirror row. No upstream call.
// { mirror: null } when the board is unlinked, the record is gone, or the
// feature is dark (D6). `configured` lets the client gate Send It DB pictures.

export async function GET(req: NextRequest) {
  const boardId = (new URL(req.url).searchParams.get("board_id") ?? "").trim()
  const configured = senditConfigured()
  if (!boardId || boardId.length > 120 || !configured) {
    return NextResponse.json({ mirror: null, configured })
  }
  try {
    const supabase = await createServerSupabaseClient()
    const { data: board } = await supabase
      .from("boards").select("senditdb_id").eq("id", boardId).maybeSingle()
    const sid = (board?.senditdb_id as number | null | undefined) ?? null
    if (!sid) return NextResponse.json({ mirror: null, configured })
    const { data: mirror } = await supabase
      .from("senditdb_boards")
      .select("id, brand, model, season, target, url, thumb_url, variants, merged_into, gone_at")
      .eq("id", sid)
      .maybeSingle()
    if (!mirror || mirror.gone_at) return NextResponse.json({ mirror: null, configured })
    return NextResponse.json({ mirror, configured })
  } catch {
    return NextResponse.json({ mirror: null, configured })
  }
}
