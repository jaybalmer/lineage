// Server reads for magazine mentions.
//
// magazine_credits stores the person id as it was at import. A later merge
// deletes that row and logs it, so every read resolves ids through merge_log
// rather than relying on merge_person_into to repoint this table.
import type { getServiceClient } from "@/lib/auth"
import { archiveForOrg, issueHref } from "@/lib/magazine-archives"
import type { MagazineIssueCredits, MagazineRole } from "@/lib/magazine-credits"

type Db = ReturnType<typeof getServiceClient>

type Row = {
  id: string; issue_slug: string; person_id: string; role: MagazineRole
  item_id: string; item_title: string; item_kind: string; about: boolean
  page: number; page_label: string; with_name: string; with_person_id: string | null
  taken_year: number | null; confirmed_at: string | null
}
type Issue = {
  slug: string; magazine: string; issue_label: string; year: number
  date_label: string; page_url_template: string
  org_id: string | null; public_slug: string | null
}

/** This id plus every id that was merged into it, at any depth. */
export async function idsMergedInto(db: Db, personId: string): Promise<string[]> {
  const all = new Set([personId])
  let next = [personId]
  while (next.length) {
    const { data, error } = await db.from("merge_log").select("ghost_id").in("canonical_id", next)
    if (error) throw new Error(error.message)
    next = [...new Set((data ?? []).map((r) => r.ghost_id as string))].filter((id) => !all.has(id))
    next.forEach((id) => all.add(id))
  }
  return [...all]
}

/** Current id for each given id, following merges forward. */
export async function currentIds(db: Db, ids: string[]): Promise<Map<string, string>> {
  const step = new Map<string, string>()
  let next = ids
  while (next.length) {
    const { data, error } = await db.from("merge_log").select("ghost_id, canonical_id").in("ghost_id", next)
    if (error) throw new Error(error.message)
    const found: string[] = []
    for (const r of (data ?? []) as { ghost_id: string; canonical_id: string }[]) {
      if (r.ghost_id === r.canonical_id || step.has(r.ghost_id)) continue
      step.set(r.ghost_id, r.canonical_id)
      found.push(r.canonical_id)
    }
    next = found.filter((id) => !step.has(id))
  }
  return new Map(ids.map((id) => {
    let cur = id
    const seen = new Set<string>()
    while (step.has(cur) && !seen.has(cur)) { seen.add(cur); cur = step.get(cur)! }
    return [id, cur]
  }))
}

export async function readMagazineCredits(db: Db, personId: string): Promise<MagazineIssueCredits[]> {
  const ids = await idsMergedInto(db, personId)
  const { data, error } = await db
    .from("magazine_credits")
    .select("id, issue_slug, person_id, role, item_id, item_title, item_kind, about, page, page_label, with_name, with_person_id, taken_year, confirmed_at")
    .in("person_id", ids)
    .is("refuted_at", null)
    .order("page", { ascending: true })
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as Row[]
  if (!rows.length) return []

  const slugs = [...new Set(rows.map((r) => r.issue_slug))]
  const others = [...new Set(rows.flatMap((r) => (r.with_person_id ? [r.with_person_id] : [])))]
  const [issueRes, current, refutedRes] = await Promise.all([
    db.from("magazine_issues").select("slug, magazine, issue_label, year, date_label, page_url_template, org_id, public_slug").in("slug", slugs),
    currentIds(db, others),
    // Someone who said "Not me" for an issue is not linked from it either.
    db.from("magazine_credits").select("issue_slug, person_id").in("issue_slug", slugs).not("refuted_at", "is", null),
  ])
  if (issueRes.error) throw new Error(issueRes.error.message)
  if (refutedRes.error) throw new Error(refutedRes.error.message)
  const refuted = new Set((refutedRes.data ?? []).map((r) => `${r.issue_slug}|${r.person_id}`))

  return ((issueRes.data ?? []) as Issue[])
    .map((issue): MagazineIssueCredits => {
      const archive = issue.org_id ? archiveForOrg(issue.org_id) : undefined
      // The article about them leads; everything else follows in page order.
      const leads = (r: Row) => (r.about && r.role === "mentioned" ? 0 : 1)
      const mine = rows
        .filter((r) => r.issue_slug === issue.slug)
        .sort((a, b) => leads(a) - leads(b) || a.page - b.page || a.with_name.localeCompare(b.with_name))
      return {
        slug: issue.slug,
        magazine: issue.magazine,
        href: archive && issue.public_slug ? issueHref(archive, issue.public_slug) : null,
        title: issue.issue_label === issue.date_label ? issue.magazine : `${issue.magazine} ${issue.issue_label}`,
        year: issue.year,
        date_label: issue.date_label,
        confirmed: mine.every((r) => r.confirmed_at !== null),
        credits: mine.map((r) => ({
          id: r.id,
          role: r.role,
          item_id: r.item_id,
          item_title: r.item_title,
          item_kind: r.item_kind,
          about: r.about,
          page_label: r.page_label,
          page_url: issue.page_url_template.replace("{page}", String(r.page)),
          with_name: r.with_name || null,
          with_person_id:
            r.with_person_id && !refuted.has(`${issue.slug}|${r.with_person_id}`)
              ? current.get(r.with_person_id) ?? r.with_person_id
              : null,
          taken_year: r.taken_year,
        })),
      }
    })
    .sort((a, b) => b.year - a.year)
}
