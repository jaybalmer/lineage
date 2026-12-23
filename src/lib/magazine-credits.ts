// Magazine mentions on profiles. Client-safe: types and pure helpers only.
// Server reads live in magazine-credits-server.ts.

export type MagazineRole = "in_photo" | "took_photo" | "wrote" | "illustrated" | "mentioned"

export interface MagazineCredit {
  id: string
  role: MagazineRole
  item_id: string
  item_title: string
  item_kind: string
  /** The article is about this person. */
  about: boolean
  page_label: string
  page_url: string
  /** The other side of the credit: photographer, rider or interviewer. */
  with_name: string | null
  with_person_id: string | null
  taken_year: number | null
}

/** Everything about one person in one issue: one card on their timeline. */
export interface MagazineIssueCredits {
  slug: string
  magazine: string
  /** The issue's own page, unprefixed: wrap in <CommunityLink>. */
  href: string | null
  /** "Snowboard Canada Vol. 29.1", or just the magazine when the date says it all. */
  title: string
  year: number
  date_label: string
  confirmed: boolean
  credits: MagazineCredit[]
}

export async function fetchMagazineCredits(personId: string): Promise<MagazineIssueCredits[]> {
  try {
    const res = await fetch(`/api/magazine-credits?person_id=${encodeURIComponent(personId)}`)
    const rows = res.ok ? await res.json() : []
    return Array.isArray(rows) ? (rows as MagazineIssueCredits[]) : []
  } catch {
    return []
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const articleWord = (kind: string) => (kind === "interview" ? "Interview" : kind === "feature" ? "Feature" : "Article")

/** The item that names the card: the article about them, else their busiest item. */
export function leadItem(credits: MagazineCredit[]): MagazineCredit {
  const about = credits.find((c) => c.about && c.role === "mentioned") ?? credits.find((c) => c.about)
  if (about) return about
  const n = (c: MagazineCredit) => credits.filter((x) => x.item_id === c.item_id).length
  return credits.reduce((best, c) => (n(c) > n(best) ? c : best))
}

/** "Interview and 7 photos taken" */
export function summarizeCredits(credits: MagazineCredit[]): string {
  const count = (r: MagazineRole) => credits.filter((c) => c.role === r).length
  const about = credits.filter((c) => c.role === "mentioned" && c.about)
  const parts: string[] = about.map((c) => articleWord(c.item_kind))
  const mentions = count("mentioned") - about.length
  if (count("in_photo")) parts.push(plural(count("in_photo"), "photo"))
  if (count("took_photo")) parts.push(`${plural(count("took_photo"), "photo")} taken`)
  if (count("wrote")) parts.push(`${plural(count("wrote"), "article")} written`)
  if (count("illustrated")) parts.push(plural(count("illustrated"), "illustration"))
  if (mentions) parts.push(plural(mentions, "mention"))
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`
}

/** The words before the linked name on one line of the card. */
export function creditLead(c: MagazineCredit): string {
  const named = Boolean(c.with_name)
  switch (c.role) {
    case "in_photo": return named ? "Photo by" : "In a photo"
    case "took_photo": return named ? "Photo of" : "Took a photo"
    case "wrote": return "Wrote"
    case "illustrated": return "Illustrated"
    default: return c.about ? `${articleWord(c.item_kind)}${named ? " by" : ""}` : "Mentioned"
  }
}
