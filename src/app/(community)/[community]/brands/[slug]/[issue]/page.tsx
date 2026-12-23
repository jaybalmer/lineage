// One magazine issue: every article, who is in it, and where to read it.
// Facts and page links only. The pages themselves stay with the publisher.
import { cache } from "react"
import type { Metadata } from "next"
import { notFound, permanentRedirect } from "next/navigation"
import { Nav } from "@/components/ui/nav"
import { MagazineIssueView } from "@/components/magazines/magazine-issue-view"
import { archiveForSlug, issueHref } from "@/lib/magazine-archives"
import { readIssuePage } from "@/lib/magazine-archive-server"

export const dynamic = "force-dynamic"

type Params = Promise<{ community: string; slug: string; issue: string }>

const readOnce = cache(async (slug: string, issue: string) => {
  const archive = archiveForSlug(slug)
  if (!archive) return null
  const page = await readIssuePage(archive, issue)
  return page && { archive, page }
})

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { community, slug, issue } = await params
  const found = await readOnce(slug, issue)
  if (!found) return {}
  const { archive, page } = found
  const title = `${archive.magazine} ${page.label} · Linestry`
  const description = `Who is in ${archive.magazine} ${page.label}: the riders, photographers, places and brands, with links to each page in the publisher's own archive.`
  const path = `/${community}${issueHref(archive, issue)}`
  return {
    title, description,
    alternates: { canonical: path },
    openGraph: { type: "website", url: path, siteName: "Linestry", title, description },
    twitter: { card: "summary_large_image", title, description },
  }
}

export default async function MagazineIssuePage({ params }: { params: Params }) {
  const { community, slug, issue } = await params
  const found = await readOnce(slug, issue)
  if (!found) notFound()
  if (slug !== found.archive.slug) permanentRedirect(`/${community}${issueHref(found.archive, issue)}`)
  return (
    <div className="min-h-screen bg-background text-foreground">
      <Nav />
      <MagazineIssueView archive={found.archive} issue={found.page} />
    </div>
  )
}
