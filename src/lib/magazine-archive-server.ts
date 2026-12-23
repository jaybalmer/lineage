// Server reads for the public magazine archive (issue lists and issue pages).
// People come from magazine_credits, never from the item row, so merges and a
// member's "Not me" apply here as they do on profiles.
import { getServiceClient } from "@/lib/auth"
import { currentIds } from "@/lib/magazine-credits-server"
import { issueHref, MAGAZINE_ARCHIVES } from "@/lib/magazine-archives"
import type { MagazineArchive, MagazineEntityIssue, MagazineEntityType, MagazineIssuePage, MagazineIssueSummary, MagazinePageItem } from "@/lib/magazine-archives"

type Db = ReturnType<typeof getServiceClient>

type IssueRow = {
  slug: string; public_slug: string; issue_label: string; date_label: string
  year: number; page_count: number | null; page_url_template: string
}
type ItemRow = {
  issue_slug: string; item_id: string; kind: string; title: string; note: string
  page: number; page_label: string; links: MagazinePageItem["links"]
}
type CreditRow = {
  issue_slug: string; item_id: string; person_id: string; name_as_printed: string
  role: string; page: number; with_name: string
}

const PAGE = 1000

async function readIssues(db: Db, archive: MagazineArchive): Promise<IssueRow[]> {
  const { data, error } = await db
    .from("magazine_issues")
    .select("slug, public_slug, issue_label, date_label, year, page_count, page_url_template")
    .eq("org_id", archive.orgId)
    .not("public_slug", "is", null)
    .order("position", { ascending: false })
  if (error) throw new Error(error.message)
  return (data ?? []) as IssueRow[]
}

async function readCredits(db: Db, slugs: string[]): Promise<CreditRow[]> {
  const out: CreditRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("magazine_credits")
      .select("issue_slug, item_id, person_id, name_as_printed, role, page, with_name")
      .in("issue_slug", slugs)
      .is("refuted_at", null)
      .order("page", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as CreditRow[]))
    if ((data ?? []).length < PAGE) return out
  }
}

async function readItems(db: Db, slugs: string[]): Promise<ItemRow[]> {
  const { data, error } = await db
    .from("magazine_items")
    .select("issue_slug, item_id, kind, title, note, page, page_label, links")
    .in("issue_slug", slugs)
    .order("position", { ascending: true })
    .range(0, PAGE - 1)
  if (error) throw new Error(error.message)
  return (data ?? []) as ItemRow[]
}

const NOT_ARTICLES = new Set(["ad", "cover"])

export async function readIssueList(archive: MagazineArchive): Promise<{ issues: MagazineIssueSummary[]; people: number }> {
  const db = getServiceClient()
  const issues = await readIssues(db, archive)
  if (!issues.length) return { issues: [], people: 0 }
  const slugs = issues.map((i) => i.slug)
  // Items per issue, so a growing archive never meets the 1000 row limit.
  const [items, credits] = await Promise.all([
    Promise.all(slugs.map((s) => readItems(db, [s]))).then((x) => x.flat()),
    readCredits(db, slugs),
  ])
  const shown = new Set(items.map((i) => `${i.issue_slug}|${i.item_id}`))
  const visible = credits.filter((c) => shown.has(`${c.issue_slug}|${c.item_id}`))
  return {
    people: new Set(visible.map((c) => c.person_id)).size,
    issues: issues.map((i) => {
      const mine = items.filter((x) => x.issue_slug === i.slug)
      const cover = mine.find((x) => x.kind === "cover")?.title.match(/^Cover: (.+)$/)?.[1] ?? null
      return {
        public_slug: i.public_slug, label: i.issue_label, date_label: i.date_label, year: i.year,
        page_count: i.page_count, cover,
        articles: mine.filter((x) => !NOT_ARTICLES.has(x.kind)).length,
        people: new Set(visible.filter((c) => c.issue_slug === i.slug).map((c) => c.person_id)).size,
      }
    }),
  }
}

export async function readIssuePage(archive: MagazineArchive, publicSlug: string): Promise<MagazineIssuePage | null> {
  const db = getServiceClient()
  const issues = await readIssues(db, archive)
  const at = issues.findIndex((i) => i.public_slug === publicSlug)
  if (at < 0) return null
  const issue = issues[at]
  const [items, credits] = await Promise.all([readItems(db, [issue.slug]), readCredits(db, [issue.slug])])
  const current = await currentIds(db, [...new Set(credits.map((c) => c.person_id))])
  const url = (page: number) => issue.page_url_template.replace("{page}", String(page))
  const shown = new Set(items.map((i) => i.item_id))
  const near = (i: IssueRow | undefined) => (i ? { public_slug: i.public_slug, label: i.issue_label } : null)
  return {
    label: issue.issue_label, date_label: issue.date_label, year: issue.year, page_count: issue.page_count,
    issue_url: url(1),
    people: new Set(credits.filter((c) => shown.has(c.item_id)).map((c) => current.get(c.person_id))).size,
    newer: near(issues[at - 1]),
    older: near(issues[at + 1]),
    items: items.map((it) => {
      const mine = credits.filter((c) => c.item_id === it.item_id)
      const people = new Map<string, MagazinePageItem["people"][number]>()
      for (const c of mine) {
        const id = current.get(c.person_id) ?? c.person_id
        const p = people.get(id) ?? { id, name: c.name_as_printed, photographer: false }
        if (c.role === "took_photo") p.photographer = true
        people.set(id, p)
      }
      return {
        item_id: it.item_id, kind: it.kind, title: it.title, note: it.note, page_label: it.page_label,
        page_url: url(it.page), people: [...people.values()], links: it.links,
        photos: mine.filter((c) => c.role === "took_photo").length,
      }
    }),
  }
}

/** The issues a brand, place, board or event appears in, newest first, articles before ads. */
export async function readEntityIssues(type: MagazineEntityType, id: string): Promise<MagazineEntityIssue[]> {
  const db = getServiceClient()
  const { data, error } = await db
    .from("magazine_items")
    .select("issue_slug, item_id, kind, title, page, page_label")
    .contains("links", JSON.stringify([{ type, id }]))
    .order("position", { ascending: true })
    .range(0, PAGE - 1)
  if (error) throw new Error(error.message)
  const items = (data ?? []) as Omit<ItemRow, "note" | "links">[]
  if (!items.length) return []
  // A magazine's own page already lists its issues.
  const archives = MAGAZINE_ARCHIVES.filter((a) => !(type === "org" && a.orgId === id))
  const issues = await Promise.all(archives.map(async (a) => ({ archive: a, rows: await readIssues(db, a) })))
  return issues
    .flatMap(({ archive, rows }) => rows.map((i) => ({ archive, i })))
    .sort((a, b) => b.i.year - a.i.year)
    .flatMap(({ archive, i }) => {
      const mine = items.filter((x) => x.issue_slug === i.slug)
      if (!mine.length) return []
      return [{
        slug: i.slug,
        title: `${archive.magazine} ${i.issue_label}`,
        date_label: i.date_label === i.issue_label ? "" : i.date_label,
        href: issueHref(archive, i.public_slug),
        items: [...mine.filter((x) => x.kind !== "ad"), ...mine.filter((x) => x.kind === "ad")].map((x) => ({
          item_id: x.item_id, kind: x.kind, title: x.title, page_label: x.page_label,
          page_url: i.page_url_template.replace("{page}", String(x.page)),
        })),
      }]
    })
}
