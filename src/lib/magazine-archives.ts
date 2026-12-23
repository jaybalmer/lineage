// Magazines whose issues are listed on Linestry, under their brand page.
// Facts and page links only: no scans, covers, photos or article text without
// the publisher's written consent. Client-safe.

export interface MagazineArchive {
  /** orgs.id of the magazine's brand page. */
  orgId: string
  /** The brand page address, /[community]/brands/<slug>. */
  slug: string
  magazine: string
  /** Where the page links go, in words. */
  host: string
}

export const MAGAZINE_ARCHIVES: MagazineArchive[] = [
  { orgId: "o20", slug: "snowboard-canada", magazine: "Snowboard Canada", host: "sbcmedia.com" },
]

export const archiveForOrg = (orgId: string) => MAGAZINE_ARCHIVES.find((a) => a.orgId === orgId)

/** Matches "snowboard-canada", "Snowboard_Canada" or the org id. */
export function archiveForSlug(slug: string): MagazineArchive | undefined {
  const key = slug.toLowerCase().replace(/_/g, "-")
  return MAGAZINE_ARCHIVES.find((a) => a.slug === key || a.orgId === slug)
}

/** Unprefixed: wrap in <CommunityLink>. */
export const issueHref = (archive: MagazineArchive, publicSlug: string) => `/brands/${archive.slug}/${publicSlug}`

export interface MagazineIssueSummary {
  public_slug: string
  label: string
  date_label: string
  year: number
  page_count: number | null
  /** The cover line, e.g. "Tosh Krauskopf", when the index names one. */
  cover: string | null
  articles: number
  people: number
}

export type MagazineLinkType = "org" | "place" | "board" | "event"

export interface MagazinePageItem {
  item_id: string
  kind: string
  title: string
  note: string
  page_label: string
  page_url: string
  people: { id: string; name: string; photographer: boolean }[]
  links: { type: MagazineLinkType; id: string; name: string }[]
  /** Photo credits on Linestry for this item. */
  photos: number
}

export interface MagazineIssuePage {
  label: string
  date_label: string
  year: number
  page_count: number | null
  issue_url: string
  people: number
  items: MagazinePageItem[]
  newer: { public_slug: string; label: string } | null
  older: { public_slug: string; label: string } | null
}

/** Entity pages that list their magazine appearances. An event is an edition,
 *  a video or a whole series: the index uses one type for all three. */
export type MagazineEntityType = MagazineLinkType

/** One issue an entity appears in, articles before ads. */
export interface MagazineEntityIssue {
  slug: string
  title: string
  date_label: string
  /** Unprefixed: wrap in <CommunityLink>. */
  href: string
  items: { item_id: string; kind: string; title: string; page_label: string; page_url: string }[]
}
