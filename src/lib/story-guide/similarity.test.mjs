// Run: node --test src/lib/story-guide/similarity.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { similarity } from "./similarity.ts"

const MIN = 0.55 // findCandidates' floor
const hit = (q, n) => assert.ok(similarity(q, n) >= MIN, `${q} ~ ${n} = ${similarity(q, n)}`)
const miss = (q, n) => assert.ok(similarity(q, n) < MIN, `${q} !~ ${n} = ${similarity(q, n)}`)

test("the bad matches from Jay's first session are rejected", () => {
  miss("Mount Baker Bank Slalom", "Mount McKay")
  miss("Mount Baker", "Mount McKay")
  miss("Westbeach Classic", "Sprout Mountain")
  miss("Norquay", "Mount Rainier")
  miss("1987 North American Snowboard Championships at Norquay", "Mount Rainier")
})

test("the right matches still land", () => {
  hit("Mount Baker Banked Slalom", "1989 Mt. Baker Legendary Banked Slalom")
  hit("Mt Baker Bank Slalom", "1989 Mt. Baker Legendary Banked Slalom")
  hit("Westbeach Classic", "Westbeach Classic 1989")
  hit("Seymour", "Mt. Seymour")
  hit("Mount Norquay", "Norquay")
  hit("Sunshine", "Banff Sunshine Village")
  hit("James Classen", "James Klassen")
  hit("Sean Balmer", "Sean \"SPUD\" Balmer")
  hit("Outland", "Outland Snowboards")
  hit("Grouse", "Grouse Mountain")
})

test("generic words alone never match", () => {
  miss("Mountain", "Grouse Mountain")
  miss("Snowboards", "Outland Snowboards")
  miss("Ski area", "Mt. Baker Ski Area")
})
