// node --experimental-strip-types --test src/lib/story-guide/save.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { itemState, planClaims, planStory } from "./save.ts"

const base = { session_id: "s", match_confirmed: true, predicate: null, end_year: null, approximate: true, body: null, links: [], status: "draft", created_at: "",
  visibility: "public", on_timeline: true, photos: [], youtube_url: null, link_url: null, saved_ref: null }
const it = (o) => ({ ...base, matched_type: null, matched_id: null, start_year: null, ...o })
let n = 0
const newId = () => `c${++n}`

test("states: undated story waits, unmatched needs a match, existing claim is flagged", () => {
  const existing = [{ object_id: "p1", predicate: "rode_at" }]
  assert.equal(itemState(it({ id: "a", kind: "story", name: "S" }), existing), "needs_year")
  assert.equal(itemState(it({ id: "b", kind: "place", name: "X" }), existing), "needs_match")
  assert.equal(itemState(it({ id: "c", kind: "place", name: "Sun", matched_type: "place", matched_id: "p1" }), existing), "on_timeline")
  assert.equal(itemState(it({ id: "d", kind: "place", name: "Sun", matched_type: "place", matched_id: "p1", predicate: "worked_at" }), existing), "ready")
})

test("claims: same match and predicate fold into one span; boards ride", () => {
  const plans = planClaims([
    it({ id: "a", kind: "place", name: "Sun", matched_type: "place", matched_id: "p1", start_year: 1987 }),
    it({ id: "b", kind: "place", name: "Sunshine", matched_type: "place", matched_id: "p1", start_year: 1990 }),
    it({ id: "c", kind: "board", name: "Elite", matched_type: "board", matched_id: "b1" }),
  ], "me", newId)
  assert.equal(plans.length, 2)
  const sun = plans.find((p) => p.body.object_id === "p1")
  assert.equal(sun.body.start_date, "1987")
  assert.equal(sun.body.end_date, "1990")
  assert.equal(sun.body.predicate, "rode_at")
  const board = plans.find((p) => p.body.object_id === "b1")
  assert.equal(board.body.board_relationship, "rode")
  assert.equal(board.body.start_date, null)
})

test("story: links become place, event, riders and boards; unmatched links are reported", () => {
  const all = [
    it({ id: "ev", kind: "event", name: "1987 NA", matched_type: "event", matched_id: "e1", start_year: 1987 }),
    it({ id: "pl", kind: "place", name: "Sunshine", matched_type: "place", matched_id: "p1", links: ["st"] }),
    it({ id: "sp", kind: "person", name: "Spud", matched_type: "person", matched_id: "u2" }),
    it({ id: "fo", kind: "place", name: "Fortress" }),
    it({ id: "st", kind: "story", name: "Passes", start_year: 1987, body: "We got passes", links: ["ev", "sp", "fo"], photos: ["https://x/y.jpg"] }),
  ]
  const p = planStory(all[4], all, "me")
  assert.equal(p.body.story_date, "1987-01-01")
  assert.equal(p.body.linked_event_id, "e1")
  assert.equal(p.body.linked_place_id, "p1")
  assert.deepEqual(p.body.rider_ids, ["u2"])
  assert.deepEqual(p.dropped, ["Fortress"])
  assert.deepEqual(p.body.photos, [{ url: "https://x/y.jpg", sort_order: 0 }])
})
