// Rider popularity: the weights and shape, safe to import from client code.
// The counts are built in rider-popularity.ts (server only).

/** One rider's public footprint. Zero counts are left out to keep the payload small. */
export type RiderPopularity = {
  /** Sort key: the weighted sum below. */
  score: number
  /** Live podcast episodes that talk about them. */
  episodes?: number
  /** Public magazine issues they are pictured or named in. */
  magazines?: number
}

export type RiderPopularityMap = Record<string, RiderPopularity>

/**
 * Each signal counts distinct things (episodes, not mentions), so one long
 * interview cannot outrank a career. Being talked about weighs most. Contest
 * starts weigh least: they are bulk imported and would otherwise fill the top of
 * the list with prolific competitors ahead of riders like Craig Kelly.
 */
export const POPULARITY_WEIGHTS = {
  episodes: 3,
  stories: 2,
  videos: 2,
  magazines: 2,
  contests: 1,
  rodeWith: 1,
} as const

export type PopularitySignal = keyof typeof POPULARITY_WEIGHTS
