// node --experimental-strip-types --test src/lib/story-guide/history.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { buildHistory, hasChange, historyGapQuestions, mergeHistory, planEdit, refuseEdit, storyPatchBody, yearOf } from "./history.ts"

const ME = "me-1"
const claim = (o) => ({ subject_id: ME, object_id: null, object_type: null, start_date: null, end_date: null, approximate: false, asserted_by: ME, visibility: "public", tag_event_id: null, ...o })
const names = { p1: "Sunshine Village", o1: "Burton", f1: "Mike Smith", e1: "Westbeach Classic" }

const history = buildHistory({
  meId: ME,
  names,
  claims: [
    claim({ id: "c2", predicate: "sponsored_by", object_id: "o1", object_type: "org", start_date: "1994-03" }),
    claim({ id: "c1", predicate: "rode_at", object_id: "p1", object_type: "place", start_date: "1986-01-01", end_date: "1990-04" }),
    claim({ id: "c3", subject_id: "f1", predicate: "rode_with", object_id: ME, object_type: "person", asserted_by: "f1", tag_event_id: "t1", tag_status: "pending", start_date: "1988" }),
    claim({ id: "c4", predicate: "competed_at", object_id: "e1", object_type: "event" }),
  ],
  stories: [
    { id: "s0", title: "A post about someone else", body: "Not mine.", story_date: "1995-01-01", linked_place_id: null, linked_event_id: null, linked_org_id: null, visibility: "public", on_timeline: false },
    { id: "s1", title: "First day", body: "It snowed.", story_date: "1986-02-14", linked_place_id: "p1", linked_event_id: null, linked_org_id: null, visibility: "public", on_timeline: true },
  ],
  mentions: [{ id: "m1", episode: "FNRad 12", story_title: "Boards at Sunshine", excerpt: "He fought for it.", year: 1987 }],
})
const byRef = (ref) => history.find((h) => h.live.ref === ref)

test("history: claims, tags, stories and mentions become live items in a fixed order", () => {
  assert.deepEqual(history.map((h) => h.live.ref), ["claim:c1", "claim:c3", "claim:c2", "claim:c4", "story:s1", "mention:m1"])
  const sun = byRef("claim:c1")
  assert.equal(sun.status, "live")
  assert.equal(sun.name, "Sunshine Village")
  assert.equal(sun.start_year, 1986)
  assert.equal(sun.end_year, 1990)
  assert.equal(sun.live.source, "self")
  assert.equal(sun.live.confirmed, true)
  const tag = byRef("claim:c3")
  assert.equal(tag.kind, "person")
  assert.equal(tag.name, "Mike Smith")
  assert.equal(tag.live.source, "tag")
  assert.equal(tag.live.confirmed, false)
  assert.equal(tag.live.tag_event_id, "t1")
  assert.deepEqual(byRef("story:s1").links, ["live:claim:c1"])
  assert.equal(byRef("mention:m1").live.confirmed, false)
  assert.equal(yearOf("1988-04"), 1988)
  // A story kept off their timeline is not part of their history.
  assert.equal(byRef("story:s0"), undefined)
})

test("merge: an edit row lays over its live item and never lists as a new entry", () => {
  const edit = { ...byRef("claim:c2"), id: "e-1", status: "draft", end_year: 1999, edit_of: "claim:c2", live: undefined }
  const newItem = { ...byRef("claim:c1"), id: "d-1", status: "draft", live: undefined, edit_of: null, name: "Whistler" }
  const savedDup = { ...newItem, id: "d-2", status: "saved", saved_ref: "c1" }
  const merged = mergeHistory(history, [edit, newItem, savedDup])
  assert.equal(merged.length, history.length + 1)
  const burton = merged.find((i) => i.id === "live:claim:c2")
  assert.equal(burton.end_year, 1999)
  assert.equal(burton.live.edit_id, "e-1")
  assert.equal(hasChange(burton), true)
  assert.equal(merged.at(-1).id, "d-1")
  // The approve check on an edit row shows on the live item (path and review share it).
  assert.equal(burton.approved, null)
  assert.equal(mergeHistory(history, [{ ...edit, approved: false }]).find((i) => i.id === "live:claim:c2").approved, false)
  // An applied (saved) edit drops out: the history already has the new values.
  assert.equal(hasChange(mergeHistory(history, [{ ...edit, status: "saved" }]).find((i) => i.id === "live:claim:c2")), false)
})

test("edits: an end year PATCHes the claim; tags only confirm; mentions refuse", () => {
  const burton = { ...byRef("claim:c2"), end_year: 1999, live: { ...byRef("claim:c2").live, edit_id: "e-1" } }
  assert.deepEqual(planEdit(burton), { kind: "claim", id: "c2", body: { end_date: "1999" } })

  // Changing the start keeps an unchanged end with its month.
  const sun = { ...byRef("claim:c1"), start_year: 1985, live: { ...byRef("claim:c1").live, edit_id: "e-2" } }
  assert.deepEqual(planEdit(sun), { kind: "claim", id: "c1", body: { start_date: "1985", end_date: "1990-04" } })

  const tag = byRef("claim:c3")
  assert.match(refuseEdit(tag, ["start_year"]), /Someone else/)
  assert.equal(refuseEdit(tag, ["match_confirmed"]), null)
  assert.deepEqual(planEdit({ ...tag, match_confirmed: true, live: { ...tag.live, edit_id: "e-3" } }), { kind: "confirm", tag_event_id: "t1" })

  assert.match(refuseEdit(byRef("mention:m1"), ["start_year"]), /archive mention/)
  assert.match(refuseEdit(byRef("claim:c1"), ["matched_id"]), /already on their timeline/)
  // The approve check is allowed on anything but a mention.
  assert.equal(refuseEdit(byRef("claim:c1"), ["approved"]), null)
  assert.equal(refuseEdit(tag, ["approved", "match_confirmed"]), null)
  assert.match(refuseEdit(byRef("mention:m1"), ["approved"]), /archive mention/)
  // No edit row, no plan.
  assert.equal(planEdit(byRef("claim:c1")), null)
})

test("story edits send the whole story back, changing only what moved", () => {
  const story = { id: "s1", title: "First day", body: "It snowed.", story_date: "1986-02-14", date_precision: "day", visibility: "public", on_timeline: true,
    linked_place_id: "p1", linked_event_id: null, linked_org_id: null, board_ids: ["b1"], rider_ids: ["f1"], photos: [{ id: "ph1" }], youtube_url: null, url: null }
  const same = storyPatchBody(story, { title: "My first day" })
  assert.equal(same.title, "My first day")
  assert.equal(same.story_date, "1986-02-14")
  assert.equal(same.date_precision, "day")
  assert.deepEqual(same.board_ids, ["b1"])
  assert.deepEqual(same.rider_ids, ["f1"])
  assert.deepEqual(same.keep_photo_ids, ["ph1"])
  const moved = storyPatchBody(story, { year: 1987 })
  assert.equal(moved.story_date, "1987-01-01")
  assert.equal(moved.date_precision, "year")
  const s = byRef("story:s1")
  assert.deepEqual(planEdit({ ...s, start_year: 1987, live: { ...s.live, edit_id: "e" } }), { kind: "story", id: "s1", changes: { year: 1987 } })
})

test("gaps: a sponsor with no end, an unconfirmed tag and a mention are asked about", () => {
  const qs = historyGapQuestions(history)
  assert.ok(qs.some((q) => q.includes("Burton") && q.includes("still going")))
  assert.ok(qs.some((q) => q.includes("Mike Smith") && q.includes("confirmed")))
  assert.ok(qs.some((q) => q.includes("Boards at Sunshine")))
  // A brand new account has no history and no history gaps.
  assert.deepEqual(buildHistory({ meId: ME, names: {}, claims: [], stories: [], mentions: [] }), [])
  assert.deepEqual(historyGapQuestions([]), [])
})
