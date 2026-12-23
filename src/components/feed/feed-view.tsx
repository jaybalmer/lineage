"use client"

import { useEffect, useMemo, useState } from "react"
import type { Claim, Mention, MentionSubjectType, Person, RidingDay, Story } from "@/types"
import { PostCard } from "@/components/feed/post-card"
import { DayPostCard } from "@/components/feed/day-post-card"
import { StoryCard } from "@/components/feed/story-card"
import { MentionRow } from "@/components/feed/mention-row"
import { MentionEpisodeGroup } from "@/components/feed/mention-episode-group"
import { MentionYearGroup } from "@/components/feed/mention-year-group"
import { fetchSubjectMentionYear, groupMentionsByEpisode, rollupEpisodesByYear } from "@/lib/mentions"
import type { EpisodeGroup, MentionYearStub } from "@/lib/mentions"
import { EpisodeCard } from "@/components/feed/episode-card"
import { episodeSortNum, type EpisodeCardData } from "@/lib/episode-cards"
import { StartCard } from "@/components/feed/start-card"
import { AddClaimModal } from "@/components/ui/add-claim-modal"
import { AddStoryModal } from "@/components/ui/add-story-modal"
import { BoardShelf } from "@/components/feed/board-shelf"
import { cn } from "@/lib/utils"
import { ENTITY_DOT_CLASS, dotClassForClaim } from "@/lib/entity-colors"
import { useLineageStore } from "@/store/lineage-store"
import { groupRodeAtCompanions, countTimelineEntries } from "@/lib/companion-grouping"
import { dateToSortNum, groupByDecade } from "@/lib/timeline-grouping"
import { MagazineCard } from "@/components/feed/magazine-card"
import type { MagazineIssueCredits } from "@/lib/magazine-credits"

// Staggered entrance for the first post-signup timeline reveal (Task 4).
// Runtime-injected to match the celebration keyframe pattern; reduced-motion
// shows everything immediately.
const ENTRANCE_KEYFRAMES = `
@keyframes feedItemIn { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) {
  .feed-item-animate { animation: none !important; opacity: 1 !important; transform: none !important; }
}
`

let entranceStyleInjected = false
function injectEntranceStyles() {
  if (entranceStyleInjected || typeof document === "undefined") return
  entranceStyleInjected = true
  const el = document.createElement("style")
  el.textContent = ENTRANCE_KEYFRAMES
  document.head.appendChild(el)
}

export type FilterType = "all" | "places" | "gear" | "people" | "orgs" | "events" | "stories" | "mentions" | "magazines"

const FILTER_PREDICATES: Record<Exclude<FilterType, "stories" | "mentions" | "magazines">, string[]> = {
  all: [],
  places: ["rode_at", "worked_at"],
  gear: ["owned_board"],
  people: ["rode_with", "coached_by", "shot_by"],
  orgs: ["sponsored_by", "part_of_team", "fan_of"],
  events: ["competed_at", "spectated_at", "organized_at"],
}

// Chip order mirrors the nav Row 3 category order (Riders, Events, Boards,
// Brands, Places) with Stories pulled to the front per the reporter (BUG-051),
// after the leading "All" tab. The chip row renders in this key order.
const FILTER_LABELS: Record<FilterType, string> = {
  all: "All",
  stories: "Stories",
  // Podcast mentions. Unlike every other chip this one is conditional: it only
  // renders when the timeline actually holds mentions, so a rider who has never
  // been named on an episode sees exactly the chip row they saw before.
  mentions: "Mentions",
  // Magazine issues this person is in. Conditional, like Mentions.
  magazines: "Magazines",
  people: "Riders",
  events: "Events",
  gear: "Boards",
  orgs: "Brands",
  places: "Places",
}

type FeedItem =
  | { kind: "claim"; claim: Claim; sortDate: number }
  | { kind: "day"; day: RidingDay; sortDate: number }
  | { kind: "story"; story: Story; sortDate: number }
  | { kind: "mention"; mentions: Mention[]; sortDate: number }
  | { kind: "mention_year"; year: string; groups?: EpisodeGroup<Mention>[]; stub?: MentionYearStub; mentionCount: number; sortDate: number }
  | { kind: "episode"; episode: EpisodeCardData; sortDate: number }
  | { kind: "magazine"; entry: MagazineIssueCredits; sortDate: number }
  | { kind: "riding_start"; year: number; sortDate: number }

// Timeline node color. Claims route through the shared entity palette (object
// type first, predicate fallback). The non-entity markers keep their own hues:
// the riding-start milestone (amber), the riding-day tint (emerald, out of the
// entity palette per the color-system brief), and the mention dot (fuchsia,
// matching the "Episode" label on the episode page header).
function nodeColor(item: FeedItem): string {
  if (item.kind === "riding_start") return "bg-amber-500"
  if (item.kind === "day") return "bg-emerald-600"
  if (item.kind === "story") return ENTITY_DOT_CLASS.story
  if (item.kind === "mention" || item.kind === "mention_year" || item.kind === "magazine" || item.kind === "episode") return "bg-fuchsia-500"
  return dotClassForClaim(item.claim)
}

// Within the same date, riding_start (-1) comes before boards (0), then places, people, events, orgs
function predicateRank(item: FeedItem): number {
  if (item.kind === "riding_start") return -1
  if (item.kind === "day") return 9
  if (item.kind === "story") return 8
  if (item.kind === "mention" || item.kind === "mention_year" || item.kind === "magazine") return 7
  if (item.kind === "episode") return 7
  const p = item.claim.predicate
  if (p === "owned_board") return 0
  if (p === "rode_at" || p === "worked_at") return 2
  if (p === "rode_with" || p === "shot_by" || p === "coached_by") return 3
  if (p === "competed_at" || p === "spectated_at" || p === "organized_at") return 4
  if (p === "sponsored_by" || p === "part_of_team" || p === "fan_of") return 5
  return 6
}

// Which predicate-driven filter bucket a claim belongs to (boards live in their
// own shelf, so owned_board returns null here). Normally keyed on the predicate,
// but worked_at is ambiguous: a person can work at a resort/shop (a place) or at
// a brand (an org), so disambiguate worked_at by the object entity type. This
// keeps a brand worked_at under Brands instead of Places (BUG-092). The filter
// and the counts both go through this helper so they always agree.
function claimCategory(claim: Claim): "places" | "people" | "orgs" | "events" | null {
  if (claim.predicate === "worked_at") {
    return claim.object_type === "org" ? "orgs" : "places"
  }
  if (FILTER_PREDICATES.places.includes(claim.predicate)) return "places"
  if (FILTER_PREDICATES.people.includes(claim.predicate)) return "people"
  if (FILTER_PREDICATES.orgs.includes(claim.predicate)) return "orgs"
  if (FILTER_PREDICATES.events.includes(claim.predicate)) return "events"
  return null
}

export function FeedView({
  claims,
  days = [],
  stories = [],
  mentions = [],
  mentionYears = [],
  mentionSubject,
  magazines = [],
  episodes = [],
  personName,
  isOwn,
  hideActionButtons = false,
  hideFilters = false,
  readOnly = false,
  ridingSince,
  person,
  onStoryAdded,
  onStoryDeleted,
  order = "desc",
  animateEntrance = false,
  filter: controlledFilter,
  onFilterChange,
}: {
  claims: Claim[]
  days?: RidingDay[]
  stories?: Story[]
  /** Podcast mentions of this person, already filtered to published upstream. */
  mentions?: Mention[]
  /** Folded years whose mentions were not downloaded with the page (a subject
   *  over SUBJECT_MENTION_CAP). Each renders as a year card that fetches its
   *  mentions from `mentionSubject` when opened. */
  mentionYears?: MentionYearStub[]
  mentionSubject?: { type: MentionSubjectType; id: string }
  /** Magazine issues this person is in, one card per issue, at the issue date. */
  magazines?: MagazineIssueCredits[]
  /** Published podcast episodes this person guested on, rendered as story-style
   *  cards. Shown under All and Stories. */
  episodes?: EpisodeCardData[]
  personName: string
  isOwn?: boolean
  hideActionButtons?: boolean
  hideFilters?: boolean
  readOnly?: boolean
  ridingSince?: number
  person?: Person
  onStoryAdded?: (s: Story) => void
  onStoryDeleted?: (id: string) => void
  order?: "asc" | "desc"
  animateEntrance?: boolean
  /** Optional controlled filter. When provided (with onFilterChange), the parent
   *  owns the active category so a sibling (the profile stat tiles, BUG-034) can
   *  drive it. Omit both to keep the internal uncontrolled state. */
  filter?: FilterType
  onFilterChange?: (f: FilterType) => void
}) {
  const [internalFilter, setInternalFilter] = useState<FilterType>("all")
  const filter = controlledFilter ?? internalFilter
  const applyFilter = (f: FilterType) => {
    if (onFilterChange) onFilterChange(f)
    else setInternalFilter(f)
  }
  const [addingClaim, setAddingClaim] = useState(false)
  const [addingStory, setAddingStory] = useState(false)
  const [entranceDone, setEntranceDone] = useState(false)

  // BUG-182 D3: an event claim written with no date (the "+ Add connection"
  // popover used to omit it) should sit in the event's decade, not Unknown.
  // Resolve the event's own date at render time so existing dateless rows are
  // fixed on sight with no data change. Narrow selector so this shared card only
  // re-renders when the events catalog itself changes.
  const catalogEvents = useLineageStore((s) => s.catalog.events)
  const eventDateById = useMemo(() => {
    const m = new Map<string, string>()
    for (const e of catalogEvents) m.set(e.id, e.start_date)
    return m
  }, [catalogEvents])
  const claimSortDateStr = (claim: Claim): string | undefined => {
    if (claim.start_date) return claim.start_date
    if (claim.object_type === "event") return eventDateById.get(claim.object_id)
    return undefined
  }

  // Bake the staggered entrance into its final state once the stagger window
  // elapses, so later re-renders (a queued celebration, a freshly added claim)
  // do not replay the whole reveal.
  useEffect(() => {
    if (!animateEntrance || entranceDone) return
    const t = setTimeout(() => setEntranceDone(true), 2600)
    return () => clearTimeout(t)
  }, [animateEntrance, entranceDone])

  // Fold companion `rode_with` rows into their matching `rode_at` row so the
  // timeline renders one card per place visit. See companion-grouping.ts.
  const { groupedClaims, companionMap } = useMemo(() => {
    const result = groupRodeAtCompanions(claims)
    return { groupedClaims: result.claims, companionMap: result.companionMap }
  }, [claims])

  const items = useMemo((): FeedItem[] => {
    const claimItems: FeedItem[] = (() => {
      // Boards live in their own shelf (the gear branch below), never the timeline.
      if (filter === "stories" || filter === "gear") return []
      const base = groupedClaims.filter((c) => c.predicate !== "owned_board")
      // Bucket by claimCategory so a worked_at against a brand filters under
      // Brands, not Places (BUG-092); the counts below use the same helper.
      const filtered = filter === "all"
        ? base
        : base.filter((c) => claimCategory(c) === filter)
      return filtered.map((claim) => ({
        kind: "claim" as const,
        claim,
        sortDate: dateToSortNum(claimSortDateStr(claim)),
      }))
    })()

    const dayItems: FeedItem[] = filter === "all"
      ? days.map((day) => ({
          kind: "day" as const,
          day,
          sortDate: dateToSortNum(day.date),
        }))
      : []

    const storyItems: FeedItem[] = filter === "all" || filter === "stories"
      ? stories.map((story) => ({
          kind: "story" as const,
          story,
          sortDate: dateToSortNum(story.story_date),
        }))
      : []

    // Mentions from the same episode fold into one card (BUG-172), sitting on
    // the shared episode date, padded like every other partial date. A lone
    // mention stays a bare row (the render branch renders a group of 1 as one).
    // A year with more than three episodes folds again into one year card,
    // placed at that year's latest episode date (rollupEpisodesByYear).
    const mentionItems: FeedItem[] = filter === "all" || filter === "mentions"
      ? rollupEpisodesByYear(
          groupMentionsByEpisode(mentions),
          (g) => g.items[0].episode?.start_date?.slice(0, 4) || null,
        ).map((r): FeedItem =>
          r.kind === "episode"
            ? { kind: "mention", mentions: r.group.items, sortDate: dateToSortNum(r.group.items[0].episode?.start_date) }
            : {
                kind: "mention_year",
                year: r.year,
                groups: r.groups,
                mentionCount: r.mentionCount,
                sortDate: Math.max(...r.groups.map((g) => dateToSortNum(g.items[0].episode?.start_date))),
              },
        ).concat(
          mentionSubject
            ? mentionYears.map((y): FeedItem => ({
                kind: "mention_year",
                year: y.year,
                stub: y,
                mentionCount: y.mentionCount,
                sortDate: dateToSortNum(y.latestDate),
              }))
            : [],
        )
      : []

    const magazineItems: FeedItem[] = filter === "all" || filter === "magazines"
      ? magazines.map((entry) => ({ kind: "magazine" as const, entry, sortDate: dateToSortNum(String(entry.year)) }))
      : []

    const episodeItems: FeedItem[] = filter === "all" || filter === "stories"
      ? episodes.map((episode) => ({ kind: "episode" as const, episode, sortDate: episodeSortNum(episode) }))
      : []

    // Inject "Riding Since" milestone at Jan 1 of that year — visible on "all" filter only
    const ridingStartItem: FeedItem[] =
      ridingSince && filter === "all"
        ? [{ kind: "riding_start" as const, year: ridingSince, sortDate: ridingSince * 10000 + 101 }]
        : []

    return [...claimItems, ...dayItems, ...storyItems, ...mentionItems, ...magazineItems, ...episodeItems, ...ridingStartItem].sort((a, b) => {
      const dir = order === "asc" ? 1 : -1
      if (a.sortDate !== b.sortDate) return dir * (a.sortDate - b.sortDate)
      return predicateRank(a) - predicateRank(b)
    })
  }, [groupedClaims, days, stories, mentions, mentionYears, mentionSubject, magazines, episodes, filter, ridingSince, order, eventDateById])

  const grouped = useMemo(() => groupByDecade(items), [items])
  const decades = Object.keys(grouped).sort((a, b) => {
    // Undated items land in the "Unknown" group. As a plain string it sorts
    // above every digit, so in the default descending order it would render at
    // the very TOP of the timeline (BUG-181). Pin it last in both directions.
    if (a === "Unknown") return 1
    if (b === "Unknown") return -1
    return order === "asc" ? a.localeCompare(b) : b.localeCompare(a)
  })

  const emitEntrance = animateEntrance && !entranceDone
  if (emitEntrance) injectEntranceStyles()

  // Running stagger index for the first-visit reveal. Mutated during this single
  // synchronous render pass; each timeline item follows 150ms behind the last
  // (capped 2.4s).
  let entranceIdx = 0
  const entranceClass = () => (emitEntrance ? "feed-item-animate" : undefined)
  const entranceStyle = () =>
    emitEntrance ? { animation: `feedItemIn 0.45s ease ${Math.min(entranceIdx++ * 150, 2400)}ms both` } : undefined

  // Count per filter tab — uses the grouped claim set so the counts match
  // what the user sees after the rode_with fold.
  const filterCounts = useMemo((): Record<FilterType, number> => {
    const countCat = (cat: "places" | "people" | "orgs" | "events") =>
      groupedClaims.filter((c) => claimCategory(c) === cat).length
    const boardClaims = groupedClaims.filter((c) => c.predicate === "owned_board")
    return {
      // Boards are excluded from the "all" timeline, so they are excluded from its
      // count. Shared with the owner panel's "Entry #N" celebration (BUG-104).
      all: countTimelineEntries(groupedClaims, days.length, stories.length),
      places: countCat("places"),
      // gear = distinct boards (one shelf row per board), matching BoardShelf.
      gear: new Set(boardClaims.map((c) => c.object_id)).size,
      people: countCat("people"),
      orgs: countCat("orgs"),
      events: countCat("events"),
      stories: stories.length + episodes.length,
      // Deliberately NOT folded into `all`: countTimelineEntries also drives the
      // owner's "Entry #N" celebration, and a mention is something someone else
      // said about you, not an entry you made.
      mentions: mentions.length + mentionYears.reduce((n, y) => n + y.mentionCount, 0),
      // Issues, not lines, and out of `all` for the same reason.
      magazines: magazines.length,
    }
  }, [groupedClaims, days, stories, mentions, mentionYears, magazines, episodes])

  return (
    <div>
      {addingClaim && isOwn && (
        <AddClaimModal
          defaultFilter={filter}
          onClose={() => setAddingClaim(false)}
        />
      )}
      {addingStory && isOwn && onStoryAdded && (
        <AddStoryModal onClose={() => setAddingStory(false)} onSaved={(s) => { onStoryAdded(s); setAddingStory(false) }} />
      )}

      {/* Header — only shown when action buttons are present (non-profile contexts) */}
      {!hideActionButtons && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            {claims.length} claims · {stories.length} stor{stories.length !== 1 ? "ies" : "y"}
          </p>
          {isOwn && (
            <div className="flex gap-2 flex-shrink-0">
              <button
                onClick={() => setAddingStory(true)}
                className="px-3 py-2 rounded-lg bg-violet-700 text-white text-sm font-medium hover:bg-violet-600 transition-colors"
              >
                ✍ Add story
              </button>
              <button
                onClick={() => setAddingClaim(true)}
                className="px-3 py-2 rounded-lg bg-[#1C1917] text-white text-sm font-medium hover:bg-[#292524] transition-colors"
              >
                + Add claim
              </button>
            </div>
          )}
        </div>
      )}

      {/* Filter chips with counts */}
      {!hideFilters && (
      <div className="flex gap-2 flex-wrap mb-6">
        {(Object.keys(FILTER_LABELS) as FilterType[]).filter((f) => (f !== "mentions" && f !== "magazines") || filterCounts[f] > 0).map((f) => {
          const isStoriesChip = f === "stories"
          const count = filterCounts[f]
          const active = filter === f
          return (
            <button
              key={f}
              onClick={() => applyFilter(f)}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition-all flex items-center gap-1.5 ${
                active
                  ? isStoriesChip
                    ? "bg-violet-700 border-violet-700 text-white"
                    : "bg-[#1C1917] border-[#1C1917] text-white"
                  : "border-border-default text-muted hover:border-border-default hover:text-foreground"
              }`}
            >
              {FILTER_LABELS[f]}
              {count > 0 && (
                <span className={`text-[10px] tabular-nums ${
                  active ? "text-blue-200" : "text-muted"
                }`}>
                  {count}
                </span>
              )}
            </button>
          )
        })}
      </div>
      )}

      {/* Boards have their own shelf (Change 3/4); everything else is the decade timeline */}
      {filter === "gear" ? (
        <BoardShelf claims={claims} isOwn={isOwn} readOnly={readOnly} personName={personName} />
      ) : (
        <>
          {decades.length === 0 && (
            <div className="text-center text-muted py-16">
              <div className="text-3xl mb-3">🏂</div>
              <div className="text-sm">
                {filter === "stories"
                    ? isOwn ? "No stories yet. Add one to capture a moment." : `${personName} hasn't added any stories yet.`
                    : isOwn
                      ? "No claims yet. Start building your linestry."
                      : `${personName} hasn't added any claims yet.`}
              </div>
            </div>
          )}

          {decades.length > 0 && (
            <div className="relative">
              {/* Continuous vertical timeline line */}
              <div className="absolute left-[12px] top-6 bottom-6 w-2 bg-border-default rounded-full" />

              {decades.map((decade) => (
                <div key={decade} className="mb-8">
                  {/* Decade header — shifted right of timeline gutter */}
                  <div className="pl-9 mb-4 flex items-center gap-3">
                    <span className="text-3xl text-foreground" style={{ fontFamily: "var(--font-display)" }}>{decade}</span>
                    <div className="flex-1 h-px bg-surface-active" />
                    <span className="text-xs text-muted">{grouped[decade].length} entries</span>
                  </div>

                  {/* Items with timeline nodes */}
                  <div>
                    {grouped[decade].map((item) => {
                      const key = item.kind === "claim" ? item.claim.id
                        : item.kind === "day" ? item.day.id
                        : item.kind === "story" ? `story-${item.story.id}`
                        : item.kind === "mention" ? `mention-${item.mentions[0]?.id}`
                        : item.kind === "mention_year" ? `mention-year-${item.year}`
                        : item.kind === "magazine" ? `magazine-${item.entry.slug}`
                        : item.kind === "episode" ? `episode-${item.episode.id}`
                        : `riding-start-${item.year}`
                      return (
                        <div key={key} className={cn("relative pl-9", entranceClass())} style={entranceStyle()}>
                          {/* Node — amber star for riding_start, coloured circle for everything else */}
                          {item.kind === "riding_start" ? (
                            <div className="absolute left-[7px] top-[18px] w-[22px] h-[22px] rounded-full bg-background border-[3px] border-amber-500 flex items-center justify-center z-10 text-amber-400 text-[11px] leading-none">
                              ★
                            </div>
                          ) : (
                            <div className={cn(
                              "absolute left-[7px] top-[20px] w-[22px] h-[22px] rounded-full border-[3px] border-background z-10",
                              nodeColor(item)
                            )} />
                          )}
                          {item.kind === "claim" ? (
                            <PostCard
                              claim={item.claim}
                              isOwn={isOwn}
                              readOnly={readOnly}
                              explicitCompanionIds={companionMap.get(item.claim.id)}
                            />
                          ) : item.kind === "day" ? (
                            <DayPostCard day={item.day} isOwn={isOwn} />
                          ) : item.kind === "story" ? (
                            <StoryCard story={item.story} isOwn={isOwn} onDelete={onStoryDeleted} />
                          ) : item.kind === "magazine" ? (
                            <MagazineCard entry={item.entry} isOwn={isOwn} />
                          ) : item.kind === "episode" ? (
                            <EpisodeCard episode={item.episode} />
                          ) : item.kind === "mention" ? (
                            item.mentions.length === 1 ? (
                              <MentionRow mention={item.mentions[0]} context="timeline" />
                            ) : (
                              <MentionEpisodeGroup mentions={item.mentions} />
                            )
                          ) : item.kind === "mention_year" ? (
                            item.stub && mentionSubject ? (
                              <MentionYearGroup
                                year={item.year}
                                mentionCount={item.mentionCount}
                                episodeCount={item.stub.episodeCount}
                                showName={item.stub.showName}
                                load={() => fetchSubjectMentionYear(mentionSubject.type, mentionSubject.id, item.year)}
                              />
                            ) : (
                              <MentionYearGroup year={item.year} groups={item.groups} mentionCount={item.mentionCount} />
                            )
                          ) : person ? (
                            <StartCard person={person} claims={claims} isOwn={isOwn} />
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
