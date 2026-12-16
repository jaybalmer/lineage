"use client"

import { useState, useMemo, Suspense } from "react"
import { useSearchParams } from "next/navigation"
import { Nav } from "@/components/ui/nav"
import { CatalogListGate } from "@/components/ui/catalog-gate"
import { eventSlug, seriesSlug } from "@/lib/mock-data"
import { AddEntityModal } from "@/components/ui/add-entity-modal"
import { SignInPrompt } from "@/components/ui/sign-in-prompt"
import { QuickClaimPopover } from "@/components/ui/quick-claim-popover"
import { RiderAvatar } from "@/components/ui/rider-avatar"
import { UnverifiedBadge } from "@/components/ui/badge"
import { useLineageStore, isAuthUser } from "@/store/lineage-store"
import { cn } from "@/lib/utils"
import { videoPosterUrl } from "@/lib/videos"
import { ENTITY_FRAME_CLASS } from "@/lib/entity-colors"
import { CommunityLink } from "@/components/ui/community-link"
import { countryToContinent, eventLocationText, CONTINENT_ORDER } from "@/lib/continents"
import type { Event, EventSeries } from "@/types"

const EVENT_PREDICATES = ["competed_at", "spectated_at", "organized_at"] as const
type EventPredicate = (typeof EVENT_PREDICATES)[number]

type MainTab = "all" | "series" | "entries" | "videos"
// The list is one flat set of events, no longer divided by type (contest / trip /
// camp / film-shoot / gathering). It is segmented instead by decade or continent.
type GroupMode = "decade" | "continent"

function AvatarStack({ riderIds }: { riderIds: string[] }) {
  const { catalog } = useLineageStore()
  const shown = riderIds.slice(0, 3)
  const extra = riderIds.length - shown.length
  if (shown.length === 0) return null
  return (
    <div className="flex items-center">
      {shown.map((rid, i) => {
        const person = catalog.people.find((p) => p.id === rid)
        if (!person) return null
        return (
          <div key={rid} style={{ marginLeft: i === 0 ? 0 : -6 }} title={person.display_name} className="rounded-full border border-background">
            <RiderAvatar person={person} size="xs" />
          </div>
        )
      })}
      {extra > 0 && (
        <div
          style={{ marginLeft: -6 }}
          className="w-5 h-5 rounded-full bg-border-default border border-border-default flex items-center justify-center text-[8px] text-muted"
        >
          +{extra}
        </div>
      )}
    </div>
  )
}

function EventCard({ event }: { event: Event }) {
  const { catalog } = useLineageStore()
  const place = event.place_id ? catalog.places.find((p) => p.id === event.place_id) : null
  const location = eventLocationText({
    placeName: place?.name, venue: event.venue_name, city: event.city, country: event.country,
  })
  const riderIds = [...new Set(
    catalog.claims.filter(
      (c) => c.object_id === event.id && EVENT_PREDICATES.includes(c.predicate as EventPredicate)
    ).map((c) => c.subject_id)
  )]
  const addedByPerson = event.added_by ? catalog.people.find((p) => p.id === event.added_by) : null
  // Verified once a member added it (Jay, Dec 14); display rule only.
  const isUnverified = event.community_status === "unverified" && !event.added_by

  return (
    <div className="flex items-center gap-2">
      <CommunityLink href={`/events/${eventSlug(event)}`} className="flex-1 min-w-0 block">
        <div className={cn("bg-surface border-2 rounded-xl p-4 hover:opacity-90 hover:bg-surface-hover transition-all", ENTITY_FRAME_CLASS.event)}>
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                <span className="font-semibold text-foreground text-sm leading-snug">{event.name}</span>
                {isUnverified && (
                  <UnverifiedBadge />
                )}
              </div>
              <div className="text-xs text-muted">
                {event.year}
                {location && <span> · {location}</span>}
              </div>
              {isUnverified && addedByPerson && (
                <div className="flex items-center gap-1 mt-1 text-[10px] text-muted">
                  <RiderAvatar person={addedByPerson} size="xs" />
                  Added by {addedByPerson.display_name}
                </div>
              )}
            </div>
            {riderIds.length > 0 && (
              <div className="shrink-0 flex flex-col items-end gap-1">
                <AvatarStack riderIds={riderIds} />
                <div className="text-[10px] text-muted">
                  {riderIds.length} rider{riderIds.length !== 1 ? "s" : ""}
                </div>
              </div>
            )}
          </div>
        </div>
      </CommunityLink>
      <QuickClaimPopover
        entityId={event.id}
        entityType="event"
        entityName={event.name}
        entityYear={event.year}
      />
    </div>
  )
}

function VideoCard({ event }: { event: Event }) {
  const poster = videoPosterUrl(event)
  return (
    <CommunityLink href={`/events/${eventSlug(event)}`} className="block">
      <div className={cn("bg-surface border-2 rounded-xl p-3 flex items-center gap-3 hover:bg-surface-hover transition-all", ENTITY_FRAME_CLASS.event)}>
        <div className="w-24 aspect-video shrink-0 rounded-md overflow-hidden bg-surface-active flex items-center justify-center">
          {poster ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={poster} alt="" loading="lazy" className="w-full h-full object-cover" />
          ) : <span aria-hidden>🎬</span>}
        </div>
        <div className="min-w-0">
          <div className="font-semibold text-foreground text-sm leading-snug">{event.name}</div>
          <div className="text-xs text-muted mt-0.5">
            Video · {event.year}
            {event.production_company && <span> · {event.production_company}</span>}
          </div>
        </div>
      </div>
    </CommunityLink>
  )
}

// Series tab — overview card linking to series detail
function SeriesCard({ series, filteredEventCount }: { series: EventSeries; filteredEventCount: number }) {
  const { catalog } = useLineageStore()
  const place = series.place_id ? catalog.places.find((p) => p.id === series.place_id) : null
  const allInstances = catalog.events.filter((e) => e.series_id === series.id)
  const totalRiders = new Set(
    catalog.claims.filter(
      (c) =>
        EVENT_PREDICATES.includes(c.predicate as EventPredicate) &&
        allInstances.some((e) => e.id === c.object_id)
    ).map((c) => c.subject_id)
  ).size

  return (
    <CommunityLink href={`/events/${seriesSlug(series)}`}>
      <div className={cn("bg-surface border-2 rounded-xl p-4 hover:opacity-90 transition-all", ENTITY_FRAME_CLASS.event)}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[10px] text-muted uppercase tracking-widest mb-1">
              Event series · {series.frequency}
            </div>
            <div className="font-medium text-foreground text-sm leading-snug">{series.name}</div>
            <div className="text-xs text-muted mt-1">
              {series.start_year && <span>Since {series.start_year}</span>}
              {place && <span className="text-muted"> · {place.name}</span>}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-base font-bold text-foreground">{filteredEventCount}</div>
            <div className="text-[10px] text-muted">edition{filteredEventCount !== 1 ? "s" : ""}</div>
            {totalRiders > 0 && (
              <div className="text-[10px] text-muted mt-0.5">{totalRiders} riders</div>
            )}
          </div>
        </div>
      </div>
    </CommunityLink>
  )
}

// Horizontal divider with label
function SectionDivider({ label, uppercase = true }: { label: string; uppercase?: boolean }) {
  // Decade labels (e.g. "1990s") pass uppercase={false} so the trailing "s" is
  // not capitalised to "1990S"; word labels keep the small-caps divider style.
  return (
    <div className="flex items-center gap-3">
      <span className={cn("text-xs font-semibold text-muted tracking-widest shrink-0", uppercase && "uppercase")}>{label}</span>
      <div className="flex-1 h-px bg-surface-active" />
    </div>
  )
}

function EventsPageInner() {
  const searchParams = useSearchParams()
  const yearParam = searchParams.get("year")
  const [mainTab, setMainTab] = useState<MainTab>(searchParams.get("tab") === "videos" ? "videos" : "all")
  const [groupMode, setGroupMode] = useState<GroupMode>("decade")
  const [myOnly, setMyOnly] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  // BUG-161: a signed-out add is a no-op, so gate at press time and prompt.
  const [signinPromptOpen, setSigninPromptOpen] = useState(false)
  const [search, setSearch] = useState(yearParam ?? "")
  const { catalog, activePersonId } = useLineageStore()
  const isAuth = isAuthUser(activePersonId)
  const openAdd = () => (isAuth ? setAddOpen(true) : setSigninPromptOpen(true))

  // Episodes (FNRad) are a media type, not a contest/trip/gathering, so they do
  // not belong in the general Events index; they live on their show hub + their
  // own episode page. Exclude them here (and thus from the decade groups + filters).
  // Videos are media too: they get their own tab and stay out of the other three.
  const allEvents = catalog.events.filter((e) =>
    mainTab === "videos" ? e.event_type === "video" : e.event_type !== "episode" && e.event_type !== "video")

  // IDs of events the active user has a claim for
  const myEventIds = useMemo(() => {
    if (!activePersonId) return new Set<string>()
    return new Set(
      catalog.claims
        .filter((c) => c.subject_id === activePersonId && EVENT_PREDICATES.includes(c.predicate as EventPredicate))
        .map((c) => c.object_id)
    )
  }, [activePersonId, catalog.claims])

  // Apply search + mine filters (type is no longer a filter; the list is flat)
  const visibleEvents = useMemo(() => {
    const q = search.trim().toLowerCase()
    return allEvents.filter((e) => {
      if (myOnly && !myEventIds.has(e.id)) return false
      if (q) {
        const place = e.place_id ? catalog.places.find((p) => p.id === e.place_id) : null
        const location = eventLocationText({
          placeName: place?.name, venue: e.venue_name, city: e.city, country: e.country,
        })
        const haystack = [
          e.name,
          String(e.year ?? ""),
          location ?? "",
          e.country ?? "",
          e.production_company ?? "",
        ].join(" ").toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })
  }, [search, myOnly, allEvents, myEventIds, catalog.places])

  // ── All tab: group by decade OR continent, per the toggle ──────────────────
  const groupedEvents = useMemo(() => {
    if (groupMode === "continent" && mainTab !== "videos") {
      const byContinent = new Map<string, Event[]>()
      visibleEvents.forEach((e) => {
        const cont = countryToContinent(e.country)
        if (!byContinent.has(cont)) byContinent.set(cont, [])
        byContinent.get(cont)!.push(e)
      })
      return [...byContinent.entries()]
        .sort(([a], [b]) => CONTINENT_ORDER.indexOf(a as never) - CONTINENT_ORDER.indexOf(b as never))
        .map(([cont, events]) => ({
          label: cont,
          uppercase: true,
          events: [...events].sort((a, b) => (b.year ?? 0) - (a.year ?? 0)),
        }))
    }
    const byDecade = new Map<number, Event[]>()
    visibleEvents.forEach((e) => {
      if (e.year == null) return
      const decade = Math.floor(e.year / 10) * 10
      if (!byDecade.has(decade)) byDecade.set(decade, [])
      byDecade.get(decade)!.push(e)
    })
    return [...byDecade.entries()]
      .sort(([a], [b]) => b - a)   // newest decade first
      .map(([decade, events]) => ({
        label: `${decade}s`,
        uppercase: false,
        events: [...events].sort((a, b) => (b.year ?? 0) - (a.year ?? 0)),
      }))
  }, [visibleEvents, groupMode, mainTab])

  // ── Series tab: group by series ───────────────────────────────────────────
  const seriesGroups = useMemo(() => {
    return catalog.eventSeries.map((series) => ({
      series,
      events: visibleEvents
        .filter((e) => e.series_id === series.id)
        .sort((a, b) => (b.year ?? 0) - (a.year ?? 0)),
    })).filter((g) => g.events.length > 0)
  }, [visibleEvents])

  const standaloneEvents = useMemo(
    () => visibleEvents.filter((e) => !e.series_id).sort((a, b) => (b.year ?? 0) - (a.year ?? 0)),
    [visibleEvents]
  )

  // ── Most entries tab: unique riders per event (competed/spectated/organized) ──
  const eventRiderCounts = useMemo(() => {
    const sets = new Map<string, Set<string>>()
    for (const c of catalog.claims) {
      if (!EVENT_PREDICATES.includes(c.predicate as EventPredicate)) continue
      if (!sets.has(c.object_id)) sets.set(c.object_id, new Set())
      sets.get(c.object_id)!.add(c.subject_id)
    }
    const counts = new Map<string, number>()
    for (const [id, s] of sets) counts.set(id, s.size)
    return counts
  }, [catalog.claims])

  const entriesSorted = useMemo(
    () =>
      [...visibleEvents].sort(
        (a, b) =>
          (eventRiderCounts.get(b.id) ?? 0) - (eventRiderCounts.get(a.id) ?? 0) ||
          (b.year ?? 0) - (a.year ?? 0)
      ),
    [visibleEvents, eventRiderCounts]
  )

  const isEmpty = visibleEvents.length === 0

  return (
    <div className="min-h-screen bg-background">
      <Nav />
      <div className="max-w-3xl mx-auto px-4 py-8">

        {/* Header */}
        <div className="bg-surface border border-border-default rounded-xl p-5 mb-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-foreground" style={{ fontFamily: "var(--font-wordmark)" }}>
              The Events That Brought Us Together
            </h1>
            <p className="text-sm text-muted mt-1 max-w-md">
              Contests, sessions, and trips, all remembered in pieces. You have your half of the day
              and someone else has the rest. Add an event you were at. Help fill in who was actually there.
            </p>
          </div>
          <div className="flex shrink-0">
            <button
              onClick={openAdd}
              className="px-4 py-2 rounded-lg bg-[#1C1917] text-sm font-medium text-white hover:bg-[#292524] transition-all whitespace-nowrap"
            >
              + Add event
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="relative mb-4">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted text-sm pointer-events-none">🔍</span>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search events by name, year, or location…"
            className="w-full bg-surface border border-border-default rounded-xl pl-9 pr-4 py-2.5 text-sm text-foreground placeholder-muted focus:outline-none focus:border-blue-500 transition-colors"
          />
          {search && (
            <button onClick={() => setSearch("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-foreground text-lg leading-none">×</button>
          )}
        </div>

        {/* Controls row: main tabs + type filters + mine toggle */}
        <div className="flex items-center justify-between gap-4 mb-5 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            {/* Main tabs: All / Series */}
            <div className="flex gap-1 bg-surface border border-border-default rounded-lg p-1">
              {([
                { key: "all" as MainTab, label: "All" },
                { key: "series" as MainTab, label: "Series" },
                { key: "entries" as MainTab, label: "Most entries" },
                { key: "videos" as MainTab, label: "Videos" },
              ]).map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => setMainTab(key)}
                  className={cn(
                    "px-4 py-1.5 rounded-md text-sm font-medium transition-all",
                    mainTab === key
                      ? "bg-surface-active text-foreground"
                      : "text-muted hover:text-foreground"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Group-by toggle (All tab only): segment the flat list by decade or continent */}
            {mainTab === "all" && (
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted uppercase tracking-widest">Group by</span>
                <div className="flex gap-1 bg-surface border border-border-default rounded-lg p-1">
                  {([
                    { key: "decade" as GroupMode, label: "Decade" },
                    { key: "continent" as GroupMode, label: "Continent" },
                  ]).map(({ key, label }) => (
                    <button
                      key={key}
                      onClick={() => setGroupMode(key)}
                      className={cn(
                        "px-3 py-1 rounded-md text-xs font-medium transition-all",
                        groupMode === key
                          ? "bg-surface-active text-foreground"
                          : "text-muted hover:text-foreground"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Mine filter */}
          {isAuth && (
            <button
              onClick={() => setMyOnly(!myOnly)}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border shrink-0",
                myOnly
                  ? "bg-[#1C1917]/15 border-[#1C1917]/30 text-foreground"
                  : "border-border-default text-muted hover:text-foreground hover:bg-surface-hover"
              )}
            >
              My Events{myOnly && myEventIds.size > 0 ? ` · ${myEventIds.size}` : ""}
            </button>
          )}
        </div>

        {/* ── All tab: one flat list, grouped by decade or continent ── */}
        {(mainTab === "all" || mainTab === "videos") && (
          <div className="space-y-8">
            {isEmpty ? (
              <div className="text-sm text-muted text-center py-12 border border-dashed border-border-default rounded-xl">
                No events found.{" "}
                <button onClick={openAdd} className="text-blue-500 hover:text-blue-400">Add one.</button>
              </div>
            ) : (
              groupedEvents.map(({ label, uppercase, events }) => (
                <div key={label}>
                  <SectionDivider label={label} uppercase={uppercase} />
                  <div className="space-y-2 mt-3">
                    {events.map((event) => event.event_type === "video"
                      ? <VideoCard key={event.id} event={event} />
                      : <EventCard key={event.id} event={event} />)}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* ── Most entries tab: flat list by rider count ── */}
        {mainTab === "entries" && (
          <div className="space-y-2">
            {isEmpty ? (
              <div className="text-sm text-muted text-center py-12 border border-dashed border-border-default rounded-xl">
                No events found.{" "}
                <button onClick={openAdd} className="text-blue-500 hover:text-blue-400">Add one.</button>
              </div>
            ) : (
              entriesSorted.map((event) => (
                <EventCard key={event.id} event={event} />
              ))
            )}
          </div>
        )}

        {/* ── Series tab: grouped by series ── */}
        {mainTab === "series" && (
          <div className="space-y-8">
            {isEmpty ? (
              <div className="text-sm text-muted text-center py-12 border border-dashed border-border-default rounded-xl">
                No events found for this filter.
              </div>
            ) : (
              <>
                {/* Series groups */}
                {seriesGroups.map(({ series, events }) => (
                  <div key={series.id}>
                    <div className="flex items-center gap-3 mb-3">
                      <SeriesCard series={series} filteredEventCount={events.length} />
                    </div>
                    <div className="space-y-2 mt-2 pl-2 border-l border-border-default">
                      {events.map((event) => (
                        <EventCard key={event.id} event={event} />
                      ))}
                    </div>
                  </div>
                ))}

                {/* Standalone events without a series */}
                {standaloneEvents.length > 0 && (
                  <div>
                    <SectionDivider label="Standalone events" />
                    <div className="space-y-2 mt-3">
                      {standaloneEvents.map((event) => (
                        <EventCard key={event.id} event={event} />
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {addOpen && (
        <AddEntityModal
          entityType="event"
          onClose={() => setAddOpen(false)}
          onAdded={() => setAddOpen(false)}
        />
      )}
      {signinPromptOpen && <SignInPrompt onClose={() => setSigninPromptOpen(false)} />}
    </div>
  )
}

export default function EventsPage() {
  return (
    <Suspense>
      <CatalogListGate>
        <EventsPageInner />
      </CatalogListGate>
    </Suspense>
  )
}
