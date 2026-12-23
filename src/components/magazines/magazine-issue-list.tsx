"use client"

// The issues of one magazine, on its brand page. Text only: covers would need
// the publisher's consent.

import { CommunityLink } from "@/components/ui/community-link"
import { issueHref } from "@/lib/magazine-archives"
import type { MagazineArchive, MagazineIssueSummary } from "@/lib/magazine-archives"

export function MagazineIssueList({ archive, issues, failed }: {
  archive: MagazineArchive
  /** null while loading. */
  issues: MagazineIssueSummary[] | null
  failed: boolean
}) {
  return (
    <section id="issues" className="mb-8 scroll-mt-40">
      <h2 className="mb-1 text-lg font-bold text-foreground">Issues</h2>
      <p className="mb-3 text-sm text-muted">See who is in each one, then read it in the publisher&rsquo;s own archive.</p>
      {failed ? (
        <p className="text-sm text-muted">The issues did not load. Reload the page to try again.</p>
      ) : !issues ? (
        <p className="text-sm text-muted" role="status">Loading the issues…</p>
      ) : (
        <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {issues.map((i) => (
            <li key={i.public_slug}>
              <CommunityLink
                href={issueHref(archive, i.public_slug)}
                className="block h-full rounded-xl border border-border-default bg-surface px-4 py-3 transition-colors hover:bg-surface-hover"
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-base font-bold text-foreground">{i.label}</span>
                  {i.date_label !== i.label && <span className="text-xs text-muted">{i.date_label}</span>}
                </span>
                {i.cover && <span className="mt-0.5 block truncate text-sm text-foreground">Cover: {i.cover}</span>}
                <span className="mt-1 block text-xs text-muted">{i.articles} articles{i.photos > 0 && ` · ${i.photos} photos`} · {i.people} people</span>
              </CommunityLink>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
