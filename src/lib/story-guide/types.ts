// Story Guide prototype: shared client and server types and constants.
// (features/story-guide-prototype-brief-v1.md, Phase 1)
//
// No "use client" and no path-alias imports, so graph.test.ts can load this
// file directly with node's type stripping.

export const ITEM_KINDS = ["place", "person", "org", "event", "board", "story", "now"] as const
export type ItemKind = (typeof ITEM_KINDS)[number]

export const MATCH_TYPES = ["person", "place", "org", "event", "board"] as const
export type MatchType = (typeof MATCH_TYPES)[number]

export type ItemStatus = "draft" | "removed" | "saved"

/** One draft item, as stored in story_guide_items and held on screen. */
export type DraftItem = {
  id: string
  session_id: string
  kind: ItemKind
  name: string
  matched_type: MatchType | null
  matched_id: string | null
  match_confirmed: boolean
  predicate: string | null
  start_year: number | null
  end_year: number | null
  approximate: boolean
  body: string | null
  links: string[]
  status: ItemStatus
  created_at: string
  // Phase 2: review and save, wrap-up media
  visibility: Visibility
  on_timeline: boolean
  photos: string[]
  youtube_url: string | null
  link_url: string | null
  saved_ref: string | null
}

export type Visibility = "public" | "shared" | "private"

/** Defaults for the Phase 2 fields, for items built in the browser. */
export const phase2Defaults = (): Pick<DraftItem, "visibility" | "on_timeline" | "photos" | "youtube_url" | "link_url" | "saved_ref"> => ({
  visibility: "public", on_timeline: true, photos: [], youtube_url: null, link_url: null, saved_ref: null,
})

/** Fields the guide (or a tap on a card) may set on an item. */
export type ItemPatch = Partial<
  Pick<
    DraftItem,
    "kind" | "name" | "matched_type" | "matched_id" | "match_confirmed" | "predicate" | "start_year" | "end_year" | "approximate" | "body" | "links" | "status"
    | "visibility" | "on_timeline" | "photos" | "youtube_url" | "link_url" | "saved_ref"
  >
>

export type TranscriptLine = { role: "user" | "guide"; text: string; at: string }

/** Totals of response.done usage plus input transcription, summed client-side. */
export type GuideUsage = {
  audio_in: number
  audio_in_cached: number
  text_in: number
  text_in_cached: number
  audio_out: number
  text_out: number
  transcribe_in: number
  transcribe_out: number
  responses: number
}

export const emptyUsage = (): GuideUsage => ({
  audio_in: 0, audio_in_cached: 0, text_in: 0, text_in_cached: 0,
  audio_out: 0, text_out: 0, transcribe_in: 0, transcribe_out: 0, responses: 0,
})

// ── caps and model (D2, D11) ────────────────────────────────────────────────

export const GUIDE_MODEL = "gpt-realtime-2.1-mini"
/** A male voice, per Jay after the first session (podcast-interviewer feel). */
export const GUIDE_VOICE = "cedar"
export const TRANSCRIBE_MODEL = "gpt-4o-mini-transcribe"

/** The guided arc runs about 15 minutes, then offers to extend to the 30-minute cap. */
export const SESSION_TARGET_SECONDS = 15 * 60
export const CHECK_IN_AT_SECONDS = 13 * 60
/** No answer to the check-in by now: wrap up. */
export const UNEXTENDED_WRAP_AT_SECONDS = 17 * 60
export const SESSION_CAP_SECONDS = 30 * 60
export const WRAP_UP_AT_SECONDS = 28 * 60
export const DAILY_CAP_SECONDS = 60 * 60

/** USD per 1M tokens, from OpenAI's pricing page, checked Dec 3 2026. */
export const PRICES = {
  audio_in: 10, audio_in_cached: 0.3, audio_out: 20,
  text_in: 0.6, text_in_cached: 0.06, text_out: 2.4,
  transcribe_in: 1.25, transcribe_out: 5,
}

export function estimateCostUsd(u: GuideUsage): number {
  const m = 1_000_000
  return (
    (u.audio_in * PRICES.audio_in +
      u.audio_in_cached * PRICES.audio_in_cached +
      u.audio_out * PRICES.audio_out +
      u.text_in * PRICES.text_in +
      u.text_in_cached * PRICES.text_in_cached +
      u.text_out * PRICES.text_out +
      u.transcribe_in * PRICES.transcribe_in +
      u.transcribe_out * PRICES.transcribe_out) / m
  )
}

/** Season label for a board model year (D9): 1996 shows as 1995/96. */
export const boardSeason = (modelYear: number) => `${modelYear - 1}/${String(modelYear).slice(2)}`

export const isLiveItem = (i: DraftItem) => i.status !== "removed"
