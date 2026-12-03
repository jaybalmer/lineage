// Unit tests for draftToGraphIndex. Run: node --test src/lib/story-guide/graph.test.mjs
// (node 23.6+ strips the types from graph.ts on import).
import { test } from "node:test"
import assert from "node:assert/strict"
import { draftToGraphIndex } from "./graph.ts"

const item = (id, kind, extra = {}) => ({
  id, session_id: "s", kind, name: id, matched_type: null, matched_id: null, match_confirmed: false,
  predicate: null, start_year: null, end_year: null, approximate: true, body: null, links: [],
  status: "draft", created_at: "", ...extra,
})
const me = { id: "me", name: "Jay" }

test("empty draft is just the person", () => {
  const g = draftToGraphIndex([], me)
  assert.equal(g.index.nodes.length, 1)
  assert.deepEqual(g.index.nodes[0].slice(0, 3), [0, "me", "Jay"])
  assert.equal(g.index.nodes[0][6], true)
  assert.equal(g.index.edges.length, 0)
  assert.deepEqual(g.itemAt, [null])
})

test("every item is a node linked to the person, with type indexes", () => {
  const g = draftToGraphIndex([item("a", "place"), item("b", "board"), item("c", "story"), item("d", "now")], me)
  assert.deepEqual(g.index.nodes.map((n) => n[0]), [0, 1, 4, 5, 5])
  assert.deepEqual(g.index.edges, [[0, 1, 1], [0, 2, 1], [0, 3, 1], [0, 4, 1]])
  assert.equal(g.nodeOf.get("c"), 3)
  assert.equal(g.itemAt[2], "b")
})

test("links become edges with a < b, deduped, heavier than the person link", () => {
  const g = draftToGraphIndex([item("a", "place"), item("b", "person", { links: ["a"] }), item("c", "story", { links: ["a", "b", "zz"] })], me)
  for (const [a, b] of g.index.edges) assert.ok(a < b)
  assert.deepEqual(g.index.edges, [[0, 1, 1], [0, 2, 1], [0, 3, 1], [1, 2, 2], [1, 3, 2], [2, 3, 2]])
  assert.deepEqual(g.neighbours(3).map(([j]) => j).sort(), [0, 1, 2])
  assert.equal(g.neighbours(3)[0][1], 2)
})

test("removed items and links to them drop out", () => {
  const g = draftToGraphIndex([item("a", "place", { status: "removed" }), item("b", "person", { links: ["a"] })], me)
  assert.equal(g.index.nodes.length, 2)
  assert.deepEqual(g.index.edges, [[0, 1, 1]])
  assert.equal(g.nodeOf.has("a"), false)
})

test("a matched item carries the catalog id", () => {
  const g = draftToGraphIndex([item("a", "place", { matched_type: "place", matched_id: "pl-seymour" })], me)
  assert.equal(g.index.nodes[1][1], "pl-seymour")
})
