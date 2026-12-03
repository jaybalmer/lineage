// node --experimental-strip-types --test src/lib/story-guide/boards.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { makeBoardSearch, seasonOf } from "./boards.ts"
import { normalise, similarity } from "./similarity.ts"
const searchBoards = makeBoardSearch({ normalise, similarity })

const boards = [
  { id: "1", brand: "Burton", model: "Elite 140", model_year: 1985 },
  { id: "2", brand: "Burton", model: "Performer Elite", model_year: 1985 },
  { id: "3", brand: "Burton", model: "Elite 150", model_year: 1986 },
  { id: "4", brand: "Burton", model: "Elite", model_year: 2007 },
  { id: "5", brand: "Sims", model: "Elite", model_year: 1990 },
]

test("brand and model narrow the tray; exact model first", () => {
  const r = searchBoards(boards, "Burton", "Elite 150", 1987)
  assert.equal(r[0].id, "3")
  assert.ok(!r.some((b) => b.brand === "Sims"))
})

test("nearest model year breaks ties", () => {
  const r = searchBoards(boards, "Burton", "Elite", 2006)
  assert.equal(r[0].id, "4")
})

test("season label is the model year's season (D9)", () => {
  assert.equal(seasonOf(1996), "1995/96")
})
