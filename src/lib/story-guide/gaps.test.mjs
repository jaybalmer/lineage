// node --experimental-strip-types --test src/lib/story-guide/gaps.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { findGaps, gapQuestions } from "./gaps.ts"

const it = (kind, name, start_year = null, end_year = null) => ({ id: name + kind, kind, name, start_year, end_year, links: [], status: "draft" })

test("quiet stretches ignore long person spans", () => {
  const g = findGaps([it("event", "A", 1986), it("event", "B", 1990), it("person", "Brother", 1985, 2026)], 2026)
  assert.deepEqual(g.quietYears, [{ from: 1987, to: 1989 }])
  assert.equal(g.after, 1990)
})

test("undated items are deduped and places and boards come first", () => {
  const g = findGaps([it("person", "John Boyer"), it("person", "John Boyer"), it("org", "Shop"), it("place", "Fortress Mountain"), it("board", "Burton Elite 150")], 2026)
  assert.deepEqual(g.undated.map((u) => u.name), ["Fortress Mountain", "Burton Elite 150", "Shop", "John Boyer"])
})

test("never asks about first board; asks gaps only", () => {
  const qs = gapQuestions(findGaps([it("board", "First board", 1985), it("event", "Contest", 1989)], 2026))
  assert.ok(qs.every((q) => !/first board/i.test(q)))
  assert.ok(qs.some((q) => /1986 to 1988/.test(q)))
  assert.ok(qs.some((q) => /after 1989/.test(q)))
})

test("empty draft has no gaps to ask", () => {
  assert.deepEqual(gapQuestions(findGaps([], 2026)), [])
})
