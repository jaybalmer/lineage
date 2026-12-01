// GET /api/collective/node?focus={type}:{id}&source={selection}
//
// Public and read-only: every story about one Collective node, from every source
// or the one selected, with its years and the other subjects in it. Cached at the
// CDN for 5 minutes and never served stale past that: a story made private must
// not linger (D7).

import { NextResponse } from "next/server"
import { getGraphNodeStories } from "@/lib/collective-graph"
import { parseFocus, parseSelection } from "@/lib/story-graph-shared"

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams
  const focus = parseFocus(params.get("focus"))
  if (!focus) return NextResponse.json({ error: "focus must be {type}:{id}" }, { status: 400 })
  try {
    const data = await getGraphNodeStories(parseSelection(params.get("source")), focus.type, focus.id)
    return NextResponse.json(data, { headers: { "Cache-Control": "public, max-age=0, s-maxage=300" } })
  } catch (e) {
    console.error("[collective] node stories failed", e)
    return NextResponse.json({ error: "stories unavailable" }, { status: 503 })
  }
}
