// Drop the Collective's cached copy after a story write (D7). Its own file so
// the story routes do not pull in the graph build.

import { revalidateTag } from "next/cache"
import { STORY_GRAPH_TAG } from "@/lib/story-graph-shared"

/** Call after any write that changes a public story or its links. Next runs the
 *  invalidation once the handler finishes, so one call covers later writes in
 *  the same request. Never throws: the write has already landed and must not
 *  read as failed. */
export function invalidateStoryGraph() {
  try {
    revalidateTag(STORY_GRAPH_TAG, { expire: 0 })
  } catch (e) {
    console.error("[collective] invalidation failed", e)
  }
}
