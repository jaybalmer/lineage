// GET /api/fnrad/archive/summary?focus={type}:{id}
//
// Public and read-only: whether one node is in the FNRad Archive, and how many
// episodes and stories name it. Lets entity pages link to the node's Path
// without shipping the whole index. { inArchive: false } when it is not.
//
// `named` lists the places, events and boards named alongside the node in its
// stories (roll calls left out, same rule as the graph edges). The rider card
// folds these into its stat tiles. Omitted if the per-node read fails, so the
// summary itself never breaks on it.

import { NextResponse } from "next/server"
import { ARCHIVE_TYPES, findFocus, getArchiveNodeStories, readArchiveIndex } from "@/lib/fnrad-archive"
import type { ArchiveNamed } from "@/lib/fnrad-archive-shared"

async function namedAlongside(type: (typeof ARCHIVE_TYPES)[number], id: string): Promise<ArchiveNamed | undefined> {
  try {
    const { stories } = await getArchiveNodeStories(type, id)
    const sets = { place: new Set<string>(), event: new Set<string>(), board: new Set<string>() }
    for (const s of stories) {
      for (const key of s[6]) {
        const sep = key.indexOf(":")
        const t = ARCHIVE_TYPES[Number(key.slice(0, sep))]
        if (t === "place" || t === "event" || t === "board") sets[t].add(key.slice(sep + 1))
      }
    }
    return { places: [...sets.place], events: [...sets.event], boards: [...sets.board] }
  } catch (e) {
    console.error("[fnrad-archive] summary named read failed", e)
    return undefined
  }
}

export async function GET(req: Request) {
  const focus = new URL(req.url).searchParams.get("focus") ?? undefined
  const index = await readArchiveIndex()
  const i = findFocus(index, focus)
  const headers = { "Cache-Control": index.totals.episodes ? "public, s-maxage=3600, stale-while-revalidate=86400" : "no-store" }
  if (i == null) return NextResponse.json({ inArchive: false }, { headers })
  const n = index.nodes[i]
  const type = ARCHIVE_TYPES[n[0]]
  const named = await namedAlongside(type, n[1])
  return NextResponse.json(
    { inArchive: true, type, id: n[1], name: n[2], episodes: n[4], stories: n[5], named },
    { headers },
  )
}
