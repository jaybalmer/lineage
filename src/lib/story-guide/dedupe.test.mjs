// node --experimental-strip-types --test src/lib/story-guide/dedupe.test.mjs
// Cases from Jay's Dec 4 2026 sessions.
import { test } from "node:test"
import assert from "node:assert/strict"
import { cleanItemName, findDuplicate, groupKey, keepRank, planTidy, splitRelationship } from "./dedupe.ts"
import { similarity } from "./similarity.ts"
import { draftToGraphIndex } from "./graph.ts"

let n = 0
const it = (o) => ({
  id: `x${++n}`, session_id: "s", kind: "person", name: "", matched_type: null, matched_id: null, match_confirmed: false, predicate: null,
  start_year: null, end_year: null, approximate: true, body: null, links: [], status: "draft", created_at: `2026-12-04T00:00:${String(n).padStart(2, "0")}Z`,
  visibility: "public", on_timeline: true, photos: [], youtube_url: null, link_url: null, saved_ref: null, edit_of: null, ...o,
})
const probe = (o) => ({ kind: "person", name: "", matched_type: null, matched_id: null, start_year: null, ...o })

test("names: asides come off, relationships split", () => {
  assert.equal(cleanItemName("Typhoon (sponsor)", "org"), "Typhoon")
  assert.equal(cleanItemName("Westbeach Classic (1991, Whistler Blackcomb)", "event"), "Westbeach Classic")
  assert.equal(cleanItemName("Sean \"SPUD\"  Balmer", "person"), "Sean \"SPUD\" Balmer")
  assert.equal(cleanItemName("Team F.U.N. crew (story)", "story"), "Team F.U.N. crew (story)")
  assert.deepEqual(splitRelationship("Rode with John Stewart and Hernan Kahs"), ["John Stewart", "Hernan Kahs"])
  assert.deepEqual(splitRelationship("Rode with Neil Daffern"), ["Neil Daffern"])
  assert.equal(splitRelationship("Neil Daffern"), null)
})

test("guard: same name twice, same thing as two kinds, same catalog match", () => {
  const items = [
    it({ name: "Hernan Kahs" }),
    it({ kind: "event", name: "Alberta Provincial Championships", start_year: 1988 }),
    it({ kind: "event", name: "1987 North American Snowboard Championships", matched_type: "event", matched_id: "e87", status: "live", start_year: 1987 }),
  ]
  assert.equal(findDuplicate(items, probe({ name: "Hernan Kahs" }), similarity)?.id, items[0].id)
  assert.equal(findDuplicate(items, probe({ kind: "org", name: "Alberta Provincial Championships", start_year: 1988 }), similarity)?.id, items[1].id)
  assert.equal(findDuplicate(items, probe({ kind: "event", name: "North Americans", matched_type: "event", matched_id: "e87" }), similarity)?.id, items[2].id)
})

test("guard: different editions, different people and stories stay separate", () => {
  const items = [
    it({ kind: "event", name: "Westbeach Classic", start_year: 1990 }),
    it({ name: "Mike Smith" }),
    it({ kind: "story", name: "Team F.U.N. crew" }),
    it({ kind: "place", name: "Sunshine", matched_type: "place", matched_id: "p1" }),
  ]
  assert.equal(findDuplicate(items, probe({ kind: "event", name: "Westbeach Classic", start_year: 1991 }), similarity), null)
  assert.equal(findDuplicate(items, probe({ name: "Mike" }), similarity), null)
  assert.equal(findDuplicate(items, probe({ name: "Mike Jones" }), similarity), null)
  assert.equal(findDuplicate(items, probe({ kind: "story", name: "Team F.U.N. crew" }), similarity), null)
  // Two different catalog matches are two different things.
  assert.equal(findDuplicate(items, probe({ kind: "place", name: "Sunshine", matched_type: "place", matched_id: "p2" }), similarity), null)
})

test("constellation: copies of one thing are one node, the timeline copy stands for it", () => {
  const live = it({ id: "live:claim:c1", kind: "event", name: "Westbeach Classic", matched_type: "event", matched_id: "e91", status: "live", start_year: 1991 })
  const copy = it({ kind: "event", name: "Westbeach Classic (1991, Whistler Blackcomb)", matched_type: "event", matched_id: "e91", start_year: 1991 })
  const story = it({ kind: "story", name: "Won the pipe", links: [copy.id] })
  const twice = [it({ name: "Hernan Kahs" }), it({ name: "Hernan Kahs" })]
  const g = draftToGraphIndex([copy, live, story, ...twice], { id: "me", name: "Jay" }, groupKey, keepRank)
  assert.equal(g.index.nodes.length, 1 + 3)
  assert.equal(g.nodeOf.get(copy.id), g.nodeOf.get(live.id))
  assert.equal(g.itemAt[g.nodeOf.get(copy.id)], live.id)
  // The story's link to the draft copy now draws to the folded node.
  const s = g.nodeOf.get(story.id), e = g.nodeOf.get(live.id)
  assert.ok(g.index.edges.some(([a, b, w]) => w === 2 && a === Math.min(s, e) && b === Math.max(s, e)))
  assert.equal(g.nodeOf.get(twice[0].id), g.nodeOf.get(twice[1].id))
  // Without keyOf, one node per item as before.
  assert.equal(draftToGraphIndex([copy, live], { id: "me", name: "Jay" }).index.nodes.length, 3)
})

test("tidy: drafts repeating the timeline or each other go; relationships split; nothing else touched", () => {
  const live = it({ id: "live:claim:c1", kind: "event", name: "1988 North American Snowboard Championships", matched_type: "event", matched_id: "e88", status: "live", start_year: 1988 })
  const saved = it({ name: "Neil Daffern", matched_type: "person", matched_id: "pNeil", status: "saved" })
  const dupEvent = it({ kind: "event", name: "1988 North American Snowboard Championships", matched_type: "event", matched_id: "e88", start_year: 1988 })
  const h1 = it({ name: "Hernan Kahs" })
  const h2 = it({ name: "Hernan Kahs" })
  const rel = it({ name: "Rode with John Stewart and Hernan Kahs" })
  const relNeil = it({ name: "Rode with Neil Daffern" })
  const keep = it({ kind: "place", name: "Lyon Mountain" })
  const plan = planTidy([live, saved, dupEvent, h1, h2, rel, relNeil, keep], similarity)
  const byId = new Map(plan.map((a) => [a.item.id, a]))
  assert.equal(byId.get(dupEvent.id).type, "remove")
  assert.equal(byId.get(dupEvent.id).keep.id, live.id)
  assert.equal(byId.get(h2.id).keep.id, h1.id)
  assert.equal(byId.has(h1.id), false)
  assert.deepEqual(byId.get(rel.id).names, ["John Stewart"])
  assert.deepEqual(byId.get(rel.id).existing, ["Hernan Kahs"])
  assert.deepEqual(byId.get(relNeil.id).names, [])
  assert.equal(byId.has(keep.id), false)
  assert.equal(byId.has(live.id), false)
  assert.equal(byId.has(saved.id), false)
})

test("tidy: an event matched to another year's edition is not removed as a copy", () => {
  const live = it({ id: "live:claim:w86", kind: "event", name: "1986 Snowboarding World Championships", matched_type: "event", matched_id: "w86", status: "live", start_year: 1986 })
  const wrong = it({ kind: "event", name: "World Snowboarding Championships (1987)", matched_type: "event", matched_id: "w86", start_year: 1987 })
  assert.deepEqual(planTidy([live, wrong], similarity), [])
})
