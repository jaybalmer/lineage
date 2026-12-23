"use client"

import { useState, useMemo, useEffect, Suspense } from "react"
import { useSearchParams } from "next/navigation"
import { Nav } from "@/components/ui/nav"
import { useLineageStore, isAuthUser } from "@/store/lineage-store"
import { usePersonHref } from "@/lib/use-person-href"
import { AddEntityModal } from "@/components/ui/add-entity-modal"
import { SignInPrompt } from "@/components/ui/sign-in-prompt"
import { QuickClaimPopover } from "@/components/ui/quick-claim-popover"
import { InviteRiderModal } from "@/components/ui/invite-rider-modal"
import { RiderAvatar, getRiderTier, RIDER_TIER_RING, type RiderTier } from "@/components/ui/rider-avatar"
import { MemberBadge } from "@/components/ui/member-badge"
import { isInvitableNodeStatus, trackInviteEvent } from "@/lib/invite-tracking"
import { CommunityLink } from "@/components/ui/community-link"
import Link from "next/link"
import { cn } from "@/lib/utils"
import { BrandMark } from "@/components/ui/brand-mark"
import type { RiderPopularityMap } from "@/lib/rider-popularity-shared"
import type { Person } from "@/types"

type SortTab = "popular" | "entries" | "origin" | "az" | "resort"

const SORT_TABS: { id: SortTab; label: string; title: string }[] = [
  { id: "popular", label: "Popular", title: "Most talked about and connected first" },
  { id: "entries", label: "Entries", title: "Sort by most entries & connections" },
  { id: "origin",  label: "Origin",  title: "Group by decade started" },
  { id: "az",      label: "A to Z",  title: "Sort alphabetically" },
  { id: "resort",  label: "Resort",  title: "Group by home resort" },
]

// ── Rider type classification (delegates to shared getRiderTier) ─────────────

type RiderKind = RiderTier

function getRiderKind(person: Person): RiderKind {
  return getRiderTier(person)
}

// Each rider's row frame and section header take that tier's color, matching the
// avatar ring (Cory: memberships should agree across card, icon and header).
// Founding amber, member orange, rider green, unclaimed muted grey, catalog grey.
// `avatarBg` and `badge` are unchanged.
const KIND_META: Record<RiderKind, { label: string; color: string; avatarBg: string; badge?: string }> = {
  founding:       { label: "Founding",   color: RIDER_TIER_RING.founding,       avatarBg: "#78350f", badge: "✦ Founding" },
  paid:           { label: "Member",     color: RIDER_TIER_RING.paid,           avatarBg: "#431407", badge: "◈ Member"   },
  "free-account": { label: "Rider",      color: RIDER_TIER_RING["free-account"], avatarBg: "#064e3b", badge: undefined    },
  unclaimed:      { label: "Unclaimed",  color: RIDER_TIER_RING.unclaimed,      avatarBg: "#27272a", badge: undefined    },
  catalog:        { label: "Catalog",    color: RIDER_TIER_RING.catalog,        avatarBg: "#27272a", badge: undefined    },
  verified:       { label: "Verified",   color: RIDER_TIER_RING.verified,       avatarBg: "#064e3b", badge: "✓ Verified" },
}

const KIND_ORDER: RiderKind[] = ["founding", "paid", "verified", "free-account", "unclaimed", "catalog"]

// Membership is a filter, separate from the sort, so it never decides who comes first.
const STATUS_LABELS: Record<RiderKind, string> = {
  founding:       "Founding",
  paid:           "Members",
  verified:       "Verified",
  "free-account": "Free accounts",
  unclaimed:      "Unclaimed",
  catalog:        "Catalog",
}

const PILL = "px-3 py-1.5 rounded-full text-xs font-medium transition-colors border"
const PILL_ON = "bg-surface-active border-border-default text-foreground"
const PILL_OFF = "border-border-default text-muted hover:text-foreground hover:bg-surface-hover"

// ── RiderRow ─────────────────────────────────────────────────────────────────

// Everything a row needs that depends on the whole catalog is computed once by
// the page and handed down. The directory renders every rider (2,000+), so any
// per-row scan of catalog.people or catalog.claims is quadratic: that used to
// freeze the page for seconds after the catalog landed.
type RowContext = {
  activePersonId: string
  activeCommunitySlug: string
  myRiderIds: Set<string>
  claimCounts: Map<string, number>
  placeCounts: Map<string, number>
  popularity: RiderPopularityMap
  placeNames: Map<string, string>
  peopleById: Map<string, Person>
  personLink: (p: Person) => string
  onInvite: (p: Person) => void
}

function RiderRow({ person, ctx }: { person: Person; ctx: RowContext }) {
  const isMe = person.id === ctx.activePersonId
  const connected = !isMe && ctx.myRiderIds.has(person.id)
  const onInvite = ctx.onInvite
  const claimCount = ctx.claimCounts.get(person.id) ?? 0
  const placeCount = ctx.placeCounts.get(person.id) ?? 0
  const { episodes = 0, magazines = 0 } = ctx.popularity[person.id] ?? {}
  const homeResortName = person.home_resort_id ? ctx.placeNames.get(person.home_resort_id) : undefined
  const href = isMe ? `/${ctx.activeCommunitySlug}/profile` : ctx.personLink(person)
  const addedByPerson = person.added_by ? ctx.peopleById.get(person.added_by) : undefined
  const kind = getRiderKind(person)
  const meta = KIND_META[kind]
  // The first non-zero stat leads; the rest sit under it.
  const stats = ([
    [episodes, "episode"],
    [magazines, "magazine"],
    [claimCount, "claim"],
    [placeCount, "place"],
  ] as [number, string][]).filter(([n]) => n > 0)

  return (
    <div className="flex items-center gap-2">
      <Link href={href} className="flex-1 min-w-0 block group">
        <div
          className="flex items-center gap-4 p-4 bg-surface rounded-xl hover:bg-surface-hover transition-all border"
          style={{ borderColor: `${meta.color}30` }}
        >
          {/* Avatar */}
          <RiderAvatar person={person} size="lg" ring={kind !== "catalog"} />

          {/* Info */}
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2 flex-wrap">
              <span
                className="font-semibold text-sm transition-colors"
                style={{ color: kind === "catalog" ? "#71717a" : undefined }}
              >
                {person.display_name}
              </span>
              {isMe && (
                <span className="text-[10px] text-muted border border-border-default rounded px-1.5 py-0.5">you</span>
              )}
              {kind === "verified" && meta.badge ? (
                <span
                  className="text-[10px] rounded px-1.5 py-0.5 font-medium"
                  style={{ color: meta.color, background: `${meta.color}18`, border: `1px solid ${meta.color}33` }}
                >
                  {meta.badge}
                </span>
              ) : (
                <MemberBadge tier={person.membership_tier} className="text-[10px]" />
              )}
              {person.riding_since && (
                <span className="text-[11px] text-muted">riding since {person.riding_since}</span>
              )}
              {connected && (
                <span
                  className="text-[10px] rounded px-1.5 py-0.5 font-medium"
                  style={{ color: "#7c3aed", background: "#7c3aed18", border: "1px solid #7c3aed33" }}
                >
                  You rode together
                </span>
              )}
            </div>
            {person.bio && (
              <p className="text-xs text-muted mt-0.5 truncate">{person.bio}</p>
            )}
            {homeResortName && (
              <p className="text-[11px] text-muted mt-0.5">🏔 {homeResortName}</p>
            )}
            {kind === "unclaimed" && addedByPerson && (
              <div className="flex items-center gap-1 mt-1 text-[10px] text-muted">
                <RiderAvatar person={addedByPerson} size="xs" />
                Added by {addedByPerson.display_name}
              </div>
            )}
          </div>

          {/* Stats (compact, visible on mobile too so entry counts are never hidden) */}
          <div className="shrink-0 text-right">
            {stats.map(([n, noun], i) => i === 0 ? (
              <div key={noun}>
                <div className="text-xs font-semibold text-foreground">{n}</div>
                <div className="text-[10px] text-muted">{noun}{n !== 1 ? "s" : ""}</div>
              </div>
            ) : (
              <div key={noun} className="text-[10px] text-muted mt-0.5">{n} {noun}{n !== 1 ? "s" : ""}</div>
            ))}
          </div>
        </div>
      </Link>

      {!isMe && (
        <div className="flex items-center justify-end gap-1.5 shrink-0 flex-wrap max-w-[45%]">
          {connected && (
            <CommunityLink
              href={`/connections/${person.id}`}
              className="px-2.5 py-1.5 rounded-lg border border-border-default text-[11px] text-muted hover:text-foreground hover:bg-surface-hover transition-colors shrink-0"
              title="See your connection with this rider"
            >
              See connection
            </CommunityLink>
          )}
          {isInvitableNodeStatus(person.node_status) && onInvite && (
            <button
              onClick={() => {
                trackInviteEvent("invite_prompt_clicked", {
                  surface: "person_list",
                  person_id: person.id,
                  node_status: person.node_status,
                })
                onInvite(person)
              }}
              className="px-2.5 py-1.5 rounded-lg border border-border-default text-[11px] text-muted hover:text-foreground hover:bg-surface-hover transition-colors shrink-0"
              title="Invite this rider to claim their profile"
            >
              Invite
            </button>
          )}
          <QuickClaimPopover
            entityId={person.id}
            entityType="person"
            entityName={person.display_name}
          />
        </div>
      )}
    </div>
  )
}

function SectionHeader({ label, count, color }: { label: string; count: number; color: string }) {
  return (
    <div className="flex items-center gap-3 mb-3 mt-7 first:mt-0">
      <span className="text-xs font-semibold uppercase tracking-widest" style={{ color }}>{label}</span>
      <span className="h-px flex-1" style={{ background: `${color}30` }} />
      <span className="text-[11px] text-muted font-normal">{count} rider{count !== 1 ? "s" : ""}</span>
    </div>
  )
}

function RidersPageInner() {
  const searchParams = useSearchParams()
  const yearParam = searchParams.get("year")
  const { activePersonId, userEntities, catalog, catalogLoaded, catalogError, activeCommunitySlug, profileOverride } = useLineageStore()
  const personLink = usePersonHref()
  const isAuth = isAuthUser(activePersonId)
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<SortTab>(yearParam ? "origin" : "popular")
  const [status, setStatus] = useState<RiderKind | "everyone">("everyone")
  // null until the counts settle; {} if they failed, which falls back to claims.
  const [popularity, setPopularity] = useState<RiderPopularityMap | null>(null)
  // ?mine=1 pre-enables the My Riders filter, for any link that wants to open
  // the directory on the viewer's own riders.
  const [myOnly, setMyOnly] = useState(searchParams.get("mine") === "1")
  const [addOpen, setAddOpen] = useState(false)
  // BUG-161: a signed-out add is a no-op, so gate at press time and prompt.
  const [signinPromptOpen, setSigninPromptOpen] = useState(false)
  const openAdd = () => (isAuth ? setAddOpen(true) : setSigninPromptOpen(true))
  const [invitePerson, setInvitePerson] = useState<Person | null>(null)
  useEffect(() => {
    let cancelled = false
    fetch("/api/people/popularity")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`popularity ${res.status}`))))
      .then((data: { riders: RiderPopularityMap }) => { if (!cancelled) setPopularity(data.riders) })
      .catch(() => { if (!cancelled) setPopularity({}) })
    return () => { cancelled = true }
  }, [])
  // ?community=all opts out of the community filter and shows the global directory.
  const showAllCommunities = searchParams.get("community") === "all"

  // catalog.people already merges the people table + registered profiles.
  // Filter to active community by default; pass-through when community_slugs is unpopulated
  // so the page degrades gracefully for entities that haven't been backfilled yet.
  const allPeople = useMemo(() => {
    const merged = [...catalog.people, ...(userEntities.people ?? [])]
    // BUG-089: catalog.people is fetched once per session and is not persisted,
    // so the signed-in member's own row here is a snapshot taken before any
    // profile edit. Editing "Riding since" (or the home resort, or the bio)
    // writes to profiles AND to profileOverride, but this list only read the
    // stale catalog row, so the old year kept showing until a hard reload.
    // Overlay the live override onto their own entry, the same way
    // people/[id]/page.tsx and compare/page.tsx already do. This runs before
    // the riding-since grouping and sorting below, so the new year also sorts
    // into the right decade. display_name keeps the catalog value as a
    // fallback: an override that carries no name must not blank the row, since
    // the search filter reads display_name unconditionally.
    const overlaid = isAuthUser(activePersonId)
      ? merged.map((p) =>
          p.id === activePersonId
            ? {
                ...p,
                ...profileOverride,
                id: p.id,
                display_name: profileOverride.display_name ?? p.display_name,
              }
            : p
        )
      : merged
    if (showAllCommunities || !activeCommunitySlug) return overlaid
    return overlaid.filter((p) => !p.community_slugs?.length || p.community_slugs.includes(activeCommunitySlug))
  }, [catalog.people, userEntities.people, activeCommunitySlug, showAllCommunities, activePersonId, profileOverride])

  const allClaims = catalog.claims

  // IDs of riders the active user rode with
  const myRiderIds = useMemo(() => {
    if (!activePersonId) return new Set<string>()
    return new Set(
      allClaims.filter((c) => c.subject_id === activePersonId && c.predicate === "rode_with").map((c) => c.object_id)
    )
  }, [activePersonId, allClaims])

  // Claim counts computed once
  const { claimCounts, placeCounts } = useMemo(() => {
    const claimCounts = new Map<string, number>()
    const placeCounts = new Map<string, number>()
    for (const c of allClaims) {
      claimCounts.set(c.subject_id, (claimCounts.get(c.subject_id) ?? 0) + 1)
      if (c.predicate === "rode_at") placeCounts.set(c.subject_id, (placeCounts.get(c.subject_id) ?? 0) + 1)
    }
    return { claimCounts, placeCounts }
  }, [allClaims])

  // Home resort names and "Added by" riders resolve against the live catalog
  // (they used to read the mock seed, so real resorts never showed).
  const placeNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const pl of [...catalog.places, ...(userEntities.places ?? [])]) map.set(pl.id, pl.name)
    return map
  }, [catalog.places, userEntities.places])

  const peopleById = useMemo(() => {
    const map = new Map<string, Person>()
    for (const p of allPeople) map.set(p.id, p)
    return map
  }, [allPeople])

  const rowCtx: RowContext = {
    activePersonId,
    activeCommunitySlug,
    myRiderIds,
    claimCounts,
    placeCounts,
    popularity: popularity ?? {},
    placeNames,
    peopleById,
    personLink,
    onInvite: setInvitePerson,
  }

  // Search + mine filter. Membership is applied after, so its pills can show counts.
  const matched = useMemo(() => {
    const q = query.trim().toLowerCase()
    return allPeople.filter((p) => {
      if (myOnly && !myRiderIds.has(p.id)) return false
      if (q && !p.display_name.toLowerCase().includes(q) && !p.bio?.toLowerCase().includes(q)) return false
      return true
    })
  }, [query, myOnly, allPeople, myRiderIds])

  const statusCounts = useMemo(() => {
    const counts = new Map<RiderKind, number>()
    for (const p of matched) counts.set(getRiderKind(p), (counts.get(getRiderKind(p)) ?? 0) + 1)
    return counts
  }, [matched])

  const searched = useMemo(
    () => (status === "everyone" ? matched : matched.filter((p) => getRiderKind(p) === status)),
    [matched, status]
  )

  // Sort / group
  const result = useMemo(() => {
    const copy = [...searched]

    if (sort === "popular") {
      const score = (p: Person) => popularity?.[p.id]?.score ?? 0
      copy.sort(
        (a, b) =>
          score(b) - score(a) ||
          (claimCounts.get(b.id) ?? 0) - (claimCounts.get(a.id) ?? 0) ||
          a.display_name.localeCompare(b.display_name)
      )
      return { type: "flat" as const, items: copy }
    }

    if (sort === "entries") {
      // Flat ranking by total claims (timeline entries + connections), most first
      copy.sort(
        (a, b) =>
          (claimCounts.get(b.id) ?? 0) - (claimCounts.get(a.id) ?? 0) ||
          a.display_name.localeCompare(b.display_name)
      )
      return { type: "flat" as const, items: copy }
    }

    if (sort === "az") {
      copy.sort((a, b) => a.display_name.localeCompare(b.display_name))
      return { type: "flat" as const, items: copy }
    }

    if (sort === "origin") {
      const withYear = copy
        .filter((p) => p.riding_since != null)
        .sort((a, b) => a.riding_since! - b.riding_since!)
      const noYear = copy
        .filter((p) => p.riding_since == null)
        .sort((a, b) => a.display_name.localeCompare(b.display_name))

      const decadeMap = new Map<string, Person[]>()
      for (const p of withYear) {
        const decade = `${Math.floor(p.riding_since! / 10) * 10}s`
        if (!decadeMap.has(decade)) decadeMap.set(decade, [])
        decadeMap.get(decade)!.push(p)
      }
      const groups: { label: string; items: Person[] }[] = [...decadeMap.entries()].map(
        ([label, items]) => ({ label, items })
      )
      if (noYear.length) groups.push({ label: "Unknown", items: noYear })
      return { type: "grouped" as const, groups }
    }

    if (sort === "resort") {
      const withResort = copy.filter((p) => p.home_resort_id != null)
      const noResort = copy
        .filter((p) => p.home_resort_id == null)
        .sort((a, b) => a.display_name.localeCompare(b.display_name))

      const resortMap = new Map<string, { name: string; items: Person[] }>()
      for (const p of withResort) {
        const key = p.home_resort_id!
        if (!resortMap.has(key)) resortMap.set(key, { name: placeNames.get(key) ?? "Unknown", items: [] })
        resortMap.get(key)!.items.push(p)
      }
      const groups: { label: string; items: Person[] }[] = [...resortMap.entries()]
        .sort((a, b) => a[1].name.localeCompare(b[1].name))
        .map(([, { name, items }]) => ({
          label: name,
          items: items.sort((a, b) => a.display_name.localeCompare(b.display_name)),
        }))
      if (noResort.length) groups.push({ label: "No home resort", items: noResort })
      return { type: "grouped" as const, groups }
    }

    return { type: "flat" as const, items: copy }
  }, [searched, sort, popularity, claimCounts, placeNames])

  const totalCount = searched.length

  return (
    <div className="min-h-screen bg-background">
      <Nav />
      <div className="max-w-3xl mx-auto px-4 py-8">

        {/* Header */}
        <div className="bg-surface border border-border-default rounded-xl p-5 mb-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-foreground" style={{ fontFamily: "var(--font-wordmark)" }}>
              The Riders Who Were There
            </h1>
            <p className="text-sm text-muted mt-1 max-w-md">
              Your crew, the locals, the ones who shaped your scene. Some of them are on here already
              and most of them are not. Add the riders you rode with. That is how the lines start crossing.
              {catalogLoaded && totalCount ? ` ${totalCount} rider${totalCount !== 1 ? "s" : ""} so far.` : ""}
            </p>
          </div>
          <div className="flex shrink-0">
            <button
              onClick={openAdd}
              className="px-4 py-2 rounded-lg bg-[#1C1917] text-sm font-medium text-white hover:bg-[#292524] transition-all whitespace-nowrap"
            >
              + Add rider
            </button>
          </div>
        </div>

        {/* Search — standard list-page control (matches Places/Boards/Events/Brands), BUG-006 */}
        <div className="relative mb-4">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted text-sm pointer-events-none">🔍</span>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search riders…"
            className="w-full bg-surface border border-border-default rounded-xl pl-9 pr-4 py-2.5 text-sm text-foreground placeholder-muted focus:outline-none focus:border-blue-500 transition-colors"
          />
          {query && (
            <button onClick={() => setQuery("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-foreground text-lg leading-none">×</button>
          )}
        </div>

        {/* Sort tabs + Mine filter */}
        <div className="flex items-center justify-between gap-3 mb-2">
          <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Sort riders">
            {SORT_TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setSort(tab.id)}
                title={tab.title}
                aria-pressed={sort === tab.id}
                className={cn(PILL, sort === tab.id ? PILL_ON : PILL_OFF)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {isAuth && (
            <button
              onClick={() => setMyOnly(!myOnly)}
              className={cn(
                "px-3 py-1.5 rounded-full text-xs font-medium transition-colors border shrink-0",
                myOnly
                  ? "bg-[#1C1917]/15 border-[#1C1917]/30 text-foreground"
                  : "border-border-default text-muted hover:text-foreground hover:bg-surface-hover"
              )}
            >
              My Riders{myOnly && myRiderIds.size > 0 ? ` · ${myRiderIds.size}` : ""}
            </button>
          )}
        </div>

        {/* Membership filter, works with any sort */}
        <div className="flex items-center gap-1 flex-wrap mb-6" role="group" aria-label="Filter by membership">
          <span className="text-[11px] text-muted mr-1">Membership</span>
          {(["everyone", ...KIND_ORDER] as const)
            .filter((k) => k === "everyone" || k === status || statusCounts.has(k))
            .map((k) => (
              <button
                key={k}
                onClick={() => setStatus(k)}
                aria-pressed={status === k}
                className={cn(PILL, status === k ? PILL_ON : PILL_OFF)}
              >
                {k === "everyone" ? "Everyone" : (
                  <>
                    <span className="inline-block w-1.5 h-1.5 rounded-full mr-1.5 align-middle" style={{ background: KIND_META[k].color }} />
                    {STATUS_LABELS[k]}
                    {catalogLoaded && <span className="text-muted"> · {statusCounts.get(k) ?? 0}</span>}
                  </>
                )}
              </button>
            ))}
        </div>

        {/* List. Until the live catalog lands, catalog.people still holds the
            mock seed riders, so show a loader instead of placeholder names. The
            Popular sort also waits for its counts, so the order never jumps. */}
        {!catalogLoaded || (sort === "popular" && !popularity) ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-sm text-muted">
            {catalogError ? (
              <>
                <span>Could not load riders.</span>
                <button onClick={() => window.location.reload()} className="text-blue-500 hover:text-blue-400">
                  Try again
                </button>
              </>
            ) : (
              <div className="animate-pulse text-accent">
                <BrandMark size={30} />
              </div>
            )}
          </div>
        ) : totalCount === 0 ? (
          <div className="text-sm text-muted text-center py-12 border border-dashed border-border-default rounded-xl">
            No riders found.{" "}
            <button onClick={openAdd} className="text-blue-500 hover:text-blue-400">
              Add one.
            </button>
          </div>
        ) : result.type === "flat" ? (
          <div className="space-y-2">
            {result.items.map((person) => (
              <RiderRow key={person.id} person={person} ctx={rowCtx} />
            ))}
          </div>
        ) : (
          <div>
            {result.groups.map(({ label, items }) => (
              <div key={label}>
                <SectionHeader label={label} count={items.length} color="#52525b" />
                <div className="space-y-2">
                  {items.map((person) => (
                    <RiderRow key={person.id} person={person} ctx={rowCtx} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {addOpen && (
        <AddEntityModal
          entityType="person"
          onClose={() => setAddOpen(false)}
          onAdded={() => setAddOpen(false)}
        />
      )}
      {signinPromptOpen && <SignInPrompt onClose={() => setSigninPromptOpen(false)} />}
      {invitePerson && (
        <InviteRiderModal
          personId={invitePerson.id}
          personName={invitePerson.display_name}
          predicate="rode_with"
          surface="person_list"
          onClose={() => setInvitePerson(null)}
        />
      )}
    </div>
  )
}

export default function RidersPage() {
  return (
    <Suspense>
      <RidersPageInner />
    </Suspense>
  )
}
