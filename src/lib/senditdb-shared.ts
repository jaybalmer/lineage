// Send It DB: client-safe types and helpers. No fetchers and no key here; the
// calls live in src/lib/senditdb.ts (server only). Brief:
// linestry-ops briefs/senditdb-integration-brief-v1.md.

export type SenditTarget = "MEN" | "WOMEN" | "YOUTH" | "UNISEX"
export type SenditMatch = "exact" | "season-ambiguous" | "partial"

export interface SenditVariant {
  key: string
  name: string
  thumbUrl: string | null
  url: string
}

/** One board as the API returns it (lookup answers also carry `match`). */
export interface SenditBoard {
  id: number
  brand: string
  model: string
  season: string
  target: SenditTarget | string | null
  url: string
  thumbUrl: string | null
  variants: SenditVariant[]
  match?: SenditMatch
}

/** What GET /api/senditdb/lookup answers. */
export interface SenditLookupResult {
  matches: SenditBoard[]
  total: number
  otherSeasons?: number
  unavailable?: boolean
}

/** A senditdb_boards mirror row as the client reads it. */
export interface SenditMirror {
  id: number
  brand: string
  model: string
  season: string
  target: string | null
  url: string
  thumb_url: string | null
  variants: SenditVariant[]
  merged_into: number | null
  gone_at: string | null
}

/** Fixed credit text (D23). */
export const SENDIT_CREDIT = "via Send It DB"

/** Linestry model_year Y is Send It DB season (Y-1)/Y (D2). */
export function toSenditSeason(modelYear: number): string {
  return `${modelYear - 1}/${modelYear}`
}

/** Season "A/B" is model year B; "" (unknown) is null (D2). */
export function modelYearOfSeason(season: string | null | undefined): number | null {
  const m = /^(\d{4})\/(\d{4})$/.exec((season ?? "").trim())
  return m ? parseInt(m[2], 10) : null
}

/** Lower case, letters and digits only: the API's own rule ("doa" finds "D.O.A."). */
export function normBoardName(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
}

/** D11: a small audience label, nothing for UNISEX. */
export function senditTargetLabel(target: string | null | undefined): string | null {
  if (target === "MEN") return "Men's"
  if (target === "WOMEN") return "Women's"
  if (target === "YOUTH") return "Youth"
  return null
}

/** True when a picture is served by Send It DB (D24 corner label). */
export function isSenditImage(url: string | null | undefined): boolean {
  if (!url) return false
  try {
    return new URL(url).hostname === "images.senditdb.com"
  } catch {
    return false
  }
}
