// GET /api/collective/summary?focus={type}:{id}
//
// Public and read-only: whether one node is in the Collective, and how many
// stories name it from each source. Lets entity pages link to the node's
// constellation and Path without shipping the whole index. Mirrors
// /api/fnrad/archive/summary. { inCollective: false } when it is not.

import { NextResponse } from "next/server"
import { readStoryGraphIndex } from "@/lib/collective-graph"
import { GRAPH_SOURCES, findFocus } from "@/lib/story-graph-shared"
import type { GraphSourceKey } from "@/lib/story-graph-shared"

export async function GET(req: Request) {
  const focus = new URL(req.url).searchParams.get("focus") ?? undefined
  const [all, ...perSource] = await Promise.all([
    readStoryGraphIndex("all"),
    ...GRAPH_SOURCES.map((s) => readStoryGraphIndex(s.key)),
  ])
  // Same cache window as /api/collective/node: a story made private must not linger.
  const headers = { "Cache-Control": all.failed ? "no-store" : "public, max-age=0, s-maxage=300" }
  const i = findFocus(all.index, focus)
  if (i == null) return NextResponse.json({ inCollective: false }, { headers })
  const n = all.index.nodes[i]
  const sources = {} as Record<GraphSourceKey, number>
  GRAPH_SOURCES.forEach((s, k) => {
    const idx = perSource[k].index
    const j = findFocus(idx, focus)
    sources[s.key] = j == null ? 0 : idx.nodes[j][5]
  })
  return NextResponse.json({ inCollective: true, name: n[2], stories: n[5], sources }, { headers })
}
