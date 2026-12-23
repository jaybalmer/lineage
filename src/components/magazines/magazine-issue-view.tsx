"use client"

// The contents of one magazine issue. Names link only when the person, brand or
// place is in the live catalog; otherwise they read as plain text.

import { useMemo, useState } from "react"
import Link from "next/link"
import { CommunityLink } from "@/components/ui/community-link"
import { useLineageStore } from "@/store/lineage-store"
import { usePersonHref } from "@/lib/use-person-href"
import { entityHref } from "@/lib/entity-links"
import { ENTITY_DOT_CLASS, kindForObjectType } from "@/lib/entity-colors"
import { cn } from "@/lib/utils"
import { issueHref } from "@/lib/magazine-archives"
import type { MagazineArchive, MagazineIssuePage, MagazinePageItem, MagazinePhoto, MagazinePhotoPerson } from "@/lib/magazine-archives"

const KIND: Record<string, string> = {
  cover: "Cover", ad: "Ad", column: "Column", editorial: "Editorial", news: "News", feature: "Feature",
  interview: "Interview", gallery: "Photo section", photo: "Photo", reviews: "Gear",
}

type Filter = "articles" | "photos" | "tricks" | "ads" | "all"
const NONE = () => false
/** Photos and Tricks are their own lists, counted separately. */
const FILTERS: { key: Filter; label: string; test: (i: MagazinePageItem) => boolean }[] = [
  { key: "articles", label: "In this issue", test: (i) => i.kind !== "ad" },
  { key: "photos", label: "Photos", test: NONE },
  { key: "tricks", label: "Tricks", test: NONE },
  { key: "ads", label: "Ads", test: (i) => i.kind === "ad" },
  { key: "all", label: "Everything", test: () => true },
]

const plural = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`
const CHIP = "inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-full border border-border-default bg-background px-2.5 py-0.5 text-xs font-medium text-foreground"
/** Gear guides and galleries name dozens; show the first few until asked. */
const CHIP_CAP = 14

export function MagazineIssueView({ archive, issue }: { archive: MagazineArchive; issue: MagazineIssuePage }) {
  const [filter, setFilter] = useState<Filter>("articles")
  const shown = issue.items.filter(FILTERS.find((f) => f.key === filter)!.test)
  const articles = issue.items.filter((i) => i.kind !== "ad" && i.kind !== "cover").length
  const trickPhotos = issue.photos.filter((p) => p.trick)
  const textTricks = issue.items.flatMap((i) => i.tricks.map((t) => ({ ...t, from: i.title })))
  const count = (f: (typeof FILTERS)[number]) =>
    f.key === "photos" ? issue.photos.length
      : f.key === "tricks" ? trickPhotos.length + textTricks.length
        : issue.items.filter(f.test).length
  const facts = [
    issue.date_label !== issue.label ? issue.date_label : null,
    issue.page_count ? `${issue.page_count} pages` : null,
    plural(articles, "article"),
    issue.photos.length ? plural(issue.photos.length, "photo") : null,
    `${plural(issue.people, "person").replace("persons", "people")} on Linestry`,
  ].filter(Boolean)

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <div className="mb-5 text-xs text-muted">
        <CommunityLink href="/brands" className="hover:text-foreground transition-colors">Brands</CommunityLink>
        <span className="mx-2">/</span>
        <CommunityLink href={`/brands/${archive.slug}`} className="hover:text-foreground transition-colors">{archive.magazine}</CommunityLink>
        <span className="mx-2">/</span>
        <span>{issue.label}</span>
      </div>

      <h1 className="text-2xl leading-tight text-foreground sm:text-3xl" style={{ fontFamily: "var(--font-wordmark)" }}>
        {archive.magazine} {issue.label}
      </h1>
      <p className="mt-2 text-sm text-muted">{facts.join(" · ")}</p>
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <a
          href={issue.issue_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-10 items-center rounded-lg bg-[#2563EB] px-4 text-sm font-medium text-white transition-opacity hover:opacity-90"
        >
          Read the issue ↗
        </a>
        <span className="text-xs text-muted">Every page number opens that page in the publisher&rsquo;s archive at {archive.host}.</span>
      </div>
      <p className="mt-3 flex gap-4 text-xs text-muted">
        <span className="flex gap-1.5"><span aria-hidden="true">✍️</span> Writer</span>
        <span className="flex gap-1.5"><span aria-hidden="true">📷</span> Photographer</span>
      </p>

      <div className="mb-3 mt-8 flex flex-wrap gap-1.5" role="group" aria-label="Show">
        {FILTERS.map((f) => {
          const n = count(f)
          if (!n) return null
          return (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                "min-h-9 rounded-md px-3 text-sm transition-colors",
                filter === f.key ? "bg-surface-active text-foreground" : "text-muted hover:bg-surface-hover hover:text-foreground",
              )}
            >
              {f.label} <span className="ml-1 text-[11px] text-muted">{n}</span>
            </button>
          )
        })}
      </div>

      {filter === "photos" && (
        <p className="mb-3 text-sm text-muted">
          What each photo shows and who is credited. The pictures are in the magazine: follow the page number to see one.
        </p>
      )}
      {filter === "tricks" && <p className="mb-3 text-sm text-muted">Tricks as the magazine names them, in captions and in the text.</p>}
      <ol className="divide-y divide-border-default overflow-hidden rounded-xl border border-border-default bg-surface">
        {shown.map((it) => <ItemRow key={it.item_id} item={it} />)}
        {(filter === "photos" ? issue.photos : filter === "tricks" ? trickPhotos : []).map((p) => <PhotoRow key={p.photo_id} photo={p} />)}
        {filter === "tricks" && textTricks.map((t, n) => (
          <li key={`t${n}`} className="flex items-start justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <div className="text-base font-bold leading-snug text-foreground">{t.trick}</div>
              <p className="mt-0.5 text-sm text-muted">{[t.who, `in ${t.from}`].filter(Boolean).join(" · ")}</p>
            </div>
            <PageLink page={String(t.page)} url={t.page_url} />
          </li>
        ))}
      </ol>

      <nav className="mt-6 flex justify-between gap-4 text-sm" aria-label="Other issues">
        {issue.newer ? (
          <CommunityLink href={issueHref(archive, issue.newer.public_slug)} className="py-2 text-accent-strong hover:underline">← {issue.newer.label}</CommunityLink>
        ) : <span />}
        {issue.older && (
          <CommunityLink href={issueHref(archive, issue.older.public_slug)} className="py-2 text-accent-strong hover:underline">{issue.older.label} →</CommunityLink>
        )}
      </nav>
      <p className="mt-6 text-xs leading-relaxed text-muted">
        {archive.magazine} and its pages belong to the publisher. Linestry lists who and what is in the issue and links to it. It is not affiliated with the magazine. Not everyone named in the issue is listed here.
      </p>
    </main>
  )
}

function PageLink({ page, url }: { page: string; url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open page ${page} in the magazine`}
      className="flex min-h-9 flex-shrink-0 items-center whitespace-nowrap text-xs font-semibold text-accent-strong hover:underline"
    >
      p. {page} ↗
    </a>
  )
}

function PhotoRow({ photo }: { photo: MagazinePhoto }) {
  const tags = [photo.is_ad && "In an ad", photo.sport === "skateboard" && "Skateboarding", photo.place].filter(Boolean)
  return (
    <li className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {photo.trick && <div className="text-xs font-semibold text-accent-strong">{photo.trick}</div>}
          <div className="text-sm font-semibold leading-snug text-foreground">{photo.title}</div>
          {tags.length > 0 && <p className="mt-0.5 text-xs text-muted">{tags.join(" · ")}</p>}
        </div>
        <PageLink page={String(photo.page)} url={photo.page_url} />
      </div>
      {photo.riders.length + photo.photographers.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {photo.riders.map((p) => <PersonChip key={`r${p.name}`} person={{ ...p, photographer: false }} />)}
          {photo.photographers.map((p) => <PersonChip key={`p${p.name}`} person={{ ...p, photographer: true }} />)}
        </div>
      )}
    </li>
  )
}

function ItemRow({ item }: { item: MagazinePageItem }) {
  const [open, setOpen] = useState(false)
  const total = item.people.length + item.links.length
  const cap = open || total <= CHIP_CAP + 2 ? total : CHIP_CAP
  const people = item.people.slice(0, cap)
  const links = item.links.slice(0, Math.max(0, cap - people.length))
  return (
    <li className="px-4 py-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] font-medium text-muted">
            {KIND[item.kind] ?? "Article"}
            {item.photos > 0 && item.kind !== "photo" && ` · ${plural(item.photos, "photo")}`}
          </div>
          <h2 className="mt-0.5 text-base font-bold leading-snug text-foreground">{item.title}</h2>
        </div>
        <PageLink page={item.page_label} url={item.page_url} />
      </div>
      {item.note && <p className="mt-1 text-sm leading-relaxed text-muted">{item.note}</p>}
      {total > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {people.map((p) => <PersonChip key={p.id} person={p} />)}
          {links.map((l) => <EntityChip key={l.id} link={l} />)}
          {cap < total && (
            <button type="button" onClick={() => setOpen(true)} className="min-h-7 px-2 text-xs font-medium text-accent-strong hover:underline">
              Show {total - cap} more
            </button>
          )}
        </div>
      )}
    </li>
  )
}

function PersonChip({ person }: { person: MagazinePhotoPerson & { photographer: boolean; writer?: boolean } }) {
  const href = usePersonHref()
  const people = useLineageStore((s) => s.catalog.people)
  const known = useMemo(() => person.id !== null && people.some((p) => p.id === person.id), [people, person.id])
  const inner = (
    <>
      {person.writer && <span role="img" aria-label="Writer" title="Writer">✍️</span>}
      {person.photographer && <span role="img" aria-label="Photographer" title="Photographer">📷</span>}
      {!person.writer && !person.photographer && <span aria-hidden="true" className={cn("h-1.5 w-1.5 flex-shrink-0 rounded-full", ENTITY_DOT_CLASS.rider)} />}
      <span className="truncate">{person.name}</span>
    </>
  )
  return known && person.id
    ? <Link href={href(person.id)} className={cn(CHIP, "transition-colors hover:bg-surface-hover")}>{inner}</Link>
    : <span className={CHIP}>{inner}</span>
}

function EntityChip({ link }: { link: MagazinePageItem["links"][number] }) {
  const catalog = useLineageStore((s) => s.catalog)
  const known = useMemo(() => {
    const has = (xs: { id: string }[]) => xs.some((x) => x.id === link.id)
    if (link.type === "org") return has(catalog.orgs)
    if (link.type === "place") return has(catalog.places)
    if (link.type === "board") return has(catalog.boards)
    return has(catalog.events) || has(catalog.eventSeries)
  }, [catalog, link.id, link.type])
  const kind = kindForObjectType(link.type)
  const inner = (
    <>
      <span aria-hidden="true" className={cn("h-1.5 w-1.5 flex-shrink-0 rounded-full", kind ? ENTITY_DOT_CLASS[kind] : "bg-zinc-600")} />
      <span className="truncate">{link.name}</span>
    </>
  )
  return known
    ? <CommunityLink href={entityHref(link.id, link.type, catalog)} className={cn(CHIP, "transition-colors hover:bg-surface-hover")}>{inner}</CommunityLink>
    : <span className={CHIP}>{inner}</span>
}
