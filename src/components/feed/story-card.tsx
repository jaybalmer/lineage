"use client"

import { useState } from "react"
import { CommunityLink } from "@/components/ui/community-link"
import { cn, parseYouTubeId, formatStoryDate, type StoryDatePrecision } from "@/lib/utils"
import { DateSelect } from "@/components/ui/date-select"
import { orgSlug, placeSlug, eventSlug, boardSlug } from "@/lib/mock-data"
import { personHref } from "@/lib/entity-links"
import { ImageLightbox } from "@/components/ui/image-lightbox"
import { AddStoryModal } from "@/components/ui/add-story-modal"
import { ReportTagModal } from "@/components/ui/report-tag-modal"
import { StoryInteractions } from "@/components/feed/story-interactions"
import { AddConnectionsPopover, type StoryConnectionType } from "@/components/feed/add-connections-popover"
import { useLineageStore, isAuthUser } from "@/store/lineage-store"
import { getRiderTier, RIDER_TIER_CHIP_CLASS } from "@/components/ui/rider-avatar"
import { MemberBadge } from "@/components/ui/member-badge"
import { ENTITY_CHIP_CLASS, ENTITY_DOT_CLASS, ENTITY_FRAME_CLASS } from "@/lib/entity-colors"
import { creditOf, isInStory, tookPhotos, withCredit } from "@/lib/photo-credits"
import type { Board, Story, StoryCredit, TagEventDeclineCategory } from "@/types"
import { useSenditMirrors, pickVariant } from "@/lib/use-sendit"
import { useBoardImage } from "@/hooks/use-board-image"
import { isSenditImage } from "@/lib/senditdb-shared"

interface StoryCardProps {
  story: Story
  isOwn?: boolean
  onDelete?: (id: string) => void
  /** Auto-expand the comment section (focus pin on the stories page). */
  expandComments?: boolean
}

export function StoryCard({ story, isOwn, onDelete, expandComments }: StoryCardProps) {
  const { catalog, activePersonId, addToast, membership } = useLineageStore()
  const [displayStory, setDisplayStory] = useState(story)
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [editing, setEditing] = useState(false)

  // Editor "Fix date" (moderator repair of the date only; never the words,
  // photos, boards, or rider tags). Seeded from the current story on open.
  const [fixDateOpen, setFixDateOpen] = useState(false)
  const [fixDate, setFixDate] = useState("")
  const [fixPrecision, setFixPrecision] = useState<StoryDatePrecision>("day")
  const [savingDate, setSavingDate] = useState(false)

  // Story Connections: + Connect popover + community chip removal state.
  const [connectOpen, setConnectOpen] = useState(false)
  const [removingKey, setRemovingKey] = useState<string | null>(null)

  // PB-009 Phase 3 — per-rider abuse-report flow. Any signed-in member (other
  // than the rider themselves) can report a tag they see on the card. The
  // lookup endpoint resolves (story_id, rider_id) → tag_event_id; the report
  // endpoint posts the category. Author can also report — Q1 said "any
  // logged-in member can report any tag" without an author carve-out.
  const [reportTarget, setReportTarget] = useState<{ tagEventId: string; riderName: string } | null>(null)
  const [reportSubmitting, setReportSubmitting] = useState(false)
  const [reportOpening, setReportOpening] = useState<string | null>(null)  // rider id while loading
  const viewerSignedIn = isAuthUser(activePersonId)

  // Moderator takedown: an editor (is_editor) can delete ANY story, not just
  // their own. Owners keep the full edit + delete menu; a moderator viewing
  // someone else's story gets a delete-only affordance with clearer confirm
  // copy. Mirrors the server's requireModerator() boundary (is_editor, not
  // founding tier) — see DELETE /api/stories.
  const canModerate = !isOwn && !!membership?.is_editor
  const showMenu = isOwn || canModerate

  async function openReportForRider(riderId: string, riderName: string) {
    setReportOpening(riderId)
    try {
      const r = await fetch(`/api/me/lookup-tag-event?story_id=${displayStory.id}&rider_id=${riderId}`)
      if (!r.ok) {
        addToast("Couldn't find a tag to report for this rider.", "error")
        return
      }
      const j = await r.json() as { tag_event_id: string }
      setReportTarget({ tagEventId: j.tag_event_id, riderName })
    } catch {
      addToast("Report lookup failed.", "error")
    } finally {
      setReportOpening(null)
    }
  }

  async function submitReport(category: TagEventDeclineCategory, note?: string) {
    if (!reportTarget) return
    setReportSubmitting(true)
    try {
      const r = await fetch(`/api/me/tags/${reportTarget.tagEventId}/report`, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ category, note }),
      })
      if (!r.ok) {
        const { error } = await r.json().catch(() => ({ error: "Report failed" }))
        addToast(error ?? "Report failed", "error")
        return
      }
      const j = await r.json() as { already_reported?: boolean }
      if (j.already_reported) {
        addToast("You've already reported this tag.")
      } else {
        addToast("Thanks — your report is in the editor queue.")
      }
      setReportTarget(null)
    } finally {
      setReportSubmitting(false)
    }
  }

  const photos = displayStory.photos ?? []

  // Resolve linked entities for chips
  const linkedPlace = displayStory.linked_place_id
    ? catalog.places.find((p) => p.id === displayStory.linked_place_id)
    : null
  const linkedEvent = displayStory.linked_event_id
    ? catalog.events.find((e) => e.id === displayStory.linked_event_id)
    : null
  const linkedOrg = displayStory.linked_org_id
    ? catalog.orgs.find((o) => o.id === displayStory.linked_org_id)
    : null
  // Send It DB Part B: mirror rows for the picks that name a colourway (D29).
  const { mirrors: senditMirrors, configured: senditConfigured } = useSenditMirrors(
    (displayStory.board_picks ?? []).map((p) => p.senditdb_id),
  )
  const linkedBoards = (displayStory.board_ids ?? [])
    .map((id) => catalog.boards.find((b) => b.id === id))
    .filter(Boolean)
  const taggedRiders = (displayStory.rider_ids ?? [])
    .map((id) => catalog.people.find((p) => p.id === id))
    .filter(Boolean)

  // Riders first, then whoever took the photos.
  const personChips = taggedRiders
    .map((person) => ({ person, credit: person ? creditOf(displayStory, person.id) : ("rider" as const) }))
    .sort((a, b) => Number(tookPhotos(a.credit)) - Number(tookPhotos(b.credit)))

  // Curated Member Profile T2: resolve the author's membership tier from the
  // people catalog (profiles are merged in) so the story header can mark a
  // member. The denormalised story.author carries only name + avatar, not tier.
  const authorTier = catalog.people.find((p) => p.id === displayStory.author_id)?.membership_tier

  // Story Connections: community-added chips render the union with the
  // author's own links, deduped by id, identical styling. Attribution lives
  // in a title tooltip; the adder resolves through the catalog (no tooltip
  // when unresolved, e.g. a deleted profile).
  const communityPlaceChips = (displayStory.community_places ?? [])
    .filter((cp) => cp.place_id !== displayStory.linked_place_id)
    .flatMap((cp) => {
      const place = catalog.places.find((p) => p.id === cp.place_id)
      return place ? [{ conn: cp, place }] : []
    })
  const communityEventChips = (displayStory.community_events ?? [])
    .filter((ce) => ce.event_id !== displayStory.linked_event_id)
    .flatMap((ce) => {
      const event = catalog.events.find((e) => e.id === ce.event_id)
      return event ? [{ conn: ce, event }] : []
    })
  const communityOrgChips = (displayStory.community_orgs ?? [])
    .filter((co) => co.org_id !== displayStory.linked_org_id)
    .flatMap((co) => {
      const org = catalog.orgs.find((o) => o.id === co.org_id)
      return org ? [{ conn: co, org }] : []
    })

  // Removal rights. Rider chips deliberately skip the adder lookup (the GET
  // payload carries no asserter info in v1): author, editor, and the viewer's
  // own chip get the x; an adder removing their own pick on someone else
  // folds into /me/tags and editor surfaces. The whole affordance sits behind
  // the same came-from-the-API gate as the interaction row.
  const interactive = displayStory.comment_count !== undefined
  const viewerIsEditor = !!membership?.is_editor || membership?.tier === "founding"
  const isAuthorViewer = viewerSignedIn && displayStory.author_id === activePersonId
  const canRemoveCommunityLink = (addedBy: string | null) =>
    interactive && viewerSignedIn && (addedBy === activePersonId || isAuthorViewer || viewerIsEditor)
  const canRemoveRiderChip = (riderId: string) =>
    interactive && viewerSignedIn && (isAuthorViewer || viewerIsEditor || riderId === activePersonId)

  const adderName = (addedBy: string | null) =>
    addedBy ? catalog.people.find((p) => p.id === addedBy)?.display_name : undefined

  function handleConnectionAdded(type: StoryConnectionType, entityId: string, credit: StoryCredit = "rider") {
    setDisplayStory((prev) => {
      if (type === "rider") {
        const ids = prev.rider_ids ?? []
        return {
          ...prev,
          rider_ids: ids.includes(entityId) ? ids : [...ids, entityId],
          photo_credits: withCredit(prev.photo_credits, entityId, credit),
        }
      }
      if (type === "place") {
        if (entityId === prev.linked_place_id) return prev
        if ((prev.community_places ?? []).some((p) => p.place_id === entityId)) return prev
        return {
          ...prev,
          community_places: [...(prev.community_places ?? []), { place_id: entityId, added_by: activePersonId }],
        }
      }
      if (type === "org") {
        if (entityId === prev.linked_org_id) return prev
        if ((prev.community_orgs ?? []).some((o) => o.org_id === entityId)) return prev
        return {
          ...prev,
          community_orgs: [...(prev.community_orgs ?? []), { org_id: entityId, added_by: activePersonId }],
        }
      }
      if (entityId === prev.linked_event_id) return prev
      if ((prev.community_events ?? []).some((e) => e.event_id === entityId)) return prev
      return {
        ...prev,
        community_events: [...(prev.community_events ?? []), { event_id: entityId, added_by: activePersonId }],
      }
    })
  }

  async function removeConnection(type: StoryConnectionType, entityId: string) {
    if (removingKey) return
    setRemovingKey(`${type}:${entityId}`)
    const prev = displayStory
    setDisplayStory((p) =>
      type === "rider"
        ? { ...p, rider_ids: (p.rider_ids ?? []).filter((r) => r !== entityId) }
        : type === "place"
          ? { ...p, community_places: (p.community_places ?? []).filter((c) => c.place_id !== entityId) }
          : type === "event"
            ? { ...p, community_events: (p.community_events ?? []).filter((c) => c.event_id !== entityId) }
            : { ...p, community_orgs: (p.community_orgs ?? []).filter((c) => c.org_id !== entityId) })
    try {
      const r = await fetch(
        `/api/stories/${displayStory.id}/connections?type=${type}&entity_id=${encodeURIComponent(entityId)}`,
        { method: "DELETE" },
      )
      if (!r.ok) {
        setDisplayStory(prev)
        if (r.status === 403 && type === "rider" && entityId === activePersonId) {
          // The viewer is the tagged subject but not the adder: undoing is a
          // decline, which lives in the tag inbox rather than this route.
          addToast("This tag was added by someone else. You can decline it from your tag inbox at /me/tags.", "info")
        } else {
          const { error } = await r.json().catch(() => ({ error: null }))
          addToast(error ?? "Could not remove the connection.", "error")
        }
      }
    } catch {
      setDisplayStory(prev)
      addToast("Could not remove the connection.", "error")
    } finally {
      setRemovingKey(null)
    }
  }

  const hasLinks = linkedPlace || linkedEvent || linkedOrg || linkedBoards.length > 0
    || taggedRiders.length > 0 || communityPlaceChips.length > 0 || communityEventChips.length > 0
    || communityOrgChips.length > 0

  function openFixDate() {
    setFixDate(displayStory.story_date)
    setFixPrecision(displayStory.date_precision ?? "day")
    setFixDateOpen(true)
  }

  async function handleFixDate() {
    if (!fixDate) { addToast("Please set at least the year.", "error"); return }
    setSavingDate(true)
    const r = await fetch("/api/stories", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: displayStory.id, story_date: fixDate, date_precision: fixPrecision, moderator_fix: true }),
    })
    setSavingDate(false)
    if (!r.ok) {
      addToast("Couldn't update the date.", "error")
      return
    }
    // The moderator branch echoes the normalized anchor + precision; trust it.
    const j = await r.json().catch(() => ({})) as { story_date?: string; date_precision?: StoryDatePrecision }
    setDisplayStory((prev) => ({
      ...prev,
      story_date:     j.story_date ?? fixDate,
      date_precision: j.date_precision ?? fixPrecision,
    }))
    setFixDateOpen(false)
    addToast("Date updated.")
  }

  async function handleDelete() {
    setDeleting(true)
    const r = await fetch(`/api/stories?id=${displayStory.id}`, { method: "DELETE" })
    setDeleting(false)
    setConfirmDelete(false)
    if (!r.ok) {
      addToast("Couldn't delete this story.", "error")
      return
    }
    onDelete?.(displayStory.id)
  }

  return (
    <>
    {editing && (
      <AddStoryModal
        editStory={displayStory}
        onClose={() => setEditing(false)}
        onSaved={(updated) => {
          // The PATCH response carries no reaction/comment joins; keep the
          // counts from the pre-edit story so the interaction row survives
          // an edit (the rows themselves are untouched by edits).
          setDisplayStory((prev) => ({
            ...updated,
            reaction_summary: updated.reaction_summary ?? prev.reaction_summary,
            viewer_reaction: updated.viewer_reaction ?? prev.viewer_reaction,
            comment_count: updated.comment_count ?? prev.comment_count,
          }))
          setEditing(false)
        }}
      />
    )}

    <div className={cn("postcard group bg-surface border-2 rounded-xl p-5 mb-4 transition-all", ENTITY_FRAME_CLASS.story)}>

      {/* ── Header row ──
          BUG-158: at 414px the right badge group (Only you + Story + date + menu)
          filled the row, and because the author name carried no truncate the left
          group overflowed its min-w-0 box and the Lifetime MemberBadge overlapped
          the "Only you" badge. Truncate the name, keep the badge whole, and let
          the row wrap so the metadata group drops to its own line when tight. */}
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          {/* Author avatar */}
          {displayStory.author?.avatar_url ? (
            <img
              src={displayStory.author.avatar_url}
              alt={displayStory.author.display_name}
              className="w-7 h-7 rounded-full object-cover flex-shrink-0"
            />
          ) : (
            <div className="w-7 h-7 rounded-full bg-violet-100 flex items-center justify-center flex-shrink-0 text-[10px] font-bold text-violet-600">
              {(displayStory.author?.display_name ?? "?")[0].toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted truncate">
              {displayStory.author?.display_name ?? "Rider"}
            </span>
            <MemberBadge tier={authorTier} className="text-[9px] px-1 py-0 flex-shrink-0" />
          </div>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          {/* BUG-157: a story saved as "Only me" looked identical to a public
              one, so an author who set one to private read its absence from the
              community lists as the story being lost. The author (and only the
              author, who is the only viewer these rows are returned to) now
              sees who can read it. */}
          {isAuthorViewer && displayStory.visibility !== "public" && (
            <span
              className="text-[10px] uppercase tracking-widest font-semibold rounded px-1.5 py-0.5 border"
              style={{ color: "#2563EB", borderColor: "#2563EB40", background: "#3B82F615" }}
              title="Only you can see this story. Other riders will not see it on the feed, the stories index, or your public profile."
            >
              🔒 Only you
            </span>
          )}
          <span className="text-[10px] uppercase tracking-widest font-semibold text-muted bg-surface-hover border border-border-default rounded px-1.5 py-0.5">
            Story
          </span>
          <span className="text-xs text-muted">{formatStoryDate(displayStory.story_date, displayStory.date_precision)}</span>

          {showMenu && (
            <div className="relative">
              <button
                onClick={() => setMenuOpen((o) => !o)}
                // BUG-044: hover-reveal only works with a mouse. Touch devices
                // have no hover, so gate the hidden-until-hover behaviour behind
                // (hover: hover) and keep the trigger visible (muted) on touch
                // so owners and moderators can reach the menu on mobile.
                className="[@media(hover:hover)]:opacity-0 [@media(hover:none)]:opacity-100 group-hover:opacity-100 text-muted hover:text-foreground transition-all text-lg leading-none px-1"
                aria-label="Story menu"
              >
                ⋯
              </button>
              {menuOpen && (
                <div className="absolute right-0 top-6 z-50 bg-surface border border-border-default rounded-lg shadow-xl min-w-[130px] py-1">
                  {isOwn && (
                    <>
                      <button
                        onClick={() => { setMenuOpen(false); setEditing(true) }}
                        className="w-full text-left px-3 py-2 text-xs text-foreground hover:bg-surface-hover transition-colors"
                      >
                        Edit story
                      </button>
                      <div className="border-t border-border-default mx-2" />
                    </>
                  )}
                  {canModerate && (
                    <>
                      <button
                        onClick={() => { setMenuOpen(false); openFixDate() }}
                        className="w-full text-left px-3 py-2 text-xs text-foreground hover:bg-surface-hover transition-colors"
                      >
                        Fix date
                      </button>
                      <div className="border-t border-border-default mx-2" />
                    </>
                  )}
                  <button
                    onClick={() => { setMenuOpen(false); setConfirmDelete(true) }}
                    className="w-full text-left px-3 py-2 text-xs text-red-400 hover:bg-surface-hover transition-colors"
                  >
                    {canModerate ? "Delete (moderator)" : "Delete story"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Title ── */}
      {displayStory.title && (
        <h3 className="font-bold text-foreground text-base leading-snug mb-2 break-words">{displayStory.title}</h3>
      )}

      {/* ── Body text ── */}
      {/* break-words so a long unbroken string (e.g. a pasted URL) wraps inside
          the card instead of forcing the page wider than the viewport (BUG-141). */}
      {displayStory.body && (
        <p className="text-sm text-muted leading-relaxed mb-3 whitespace-pre-wrap break-words">{displayStory.body}</p>
      )}

      {/* ── URL link ── */}
      {displayStory.url && (
        <a
          href={displayStory.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-sm text-blue-400 hover:text-blue-300 transition-colors mb-3 break-all"
        >
          🔗 {displayStory.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
        </a>
      )}

      {/* ── YouTube embed ── */}
      {displayStory.youtube_url && parseYouTubeId(displayStory.youtube_url) && (
        <div className="mt-3 mb-3 rounded-xl overflow-hidden aspect-video bg-black">
          <iframe
            src={`https://www.youtube.com/embed/${parseYouTubeId(displayStory.youtube_url)}`}
            className="w-full h-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            loading="lazy"
            title="Story video"
          />
        </div>
      )}

      {/* ── Photo grid ── */}
      {photos.length > 0 && (
        <div className={cn(
          "grid gap-1.5 mb-3 rounded-lg overflow-hidden",
          // Balanced grids per count (BUG-080): 3 photos sit on one equal row,
          // 4 photos form a 2x2, 5+ stay on the 3-col grid with the +N overflow.
          photos.length === 1 ? "grid-cols-1" :
          photos.length === 2 ? "grid-cols-2" :
          photos.length === 3 ? "grid-cols-3" :
          photos.length === 4 ? "grid-cols-2" : "grid-cols-3"
        )}>
          {photos.slice(0, 6).map((photo, i) => (
            <div
              key={photo.id}
              className={cn(
                "relative cursor-pointer overflow-hidden bg-surface-hover",
                // BUG-191: a single photo renders at its natural aspect, height
                // capped and centred, so a vertical shot is shown whole instead
                // of being cropped top and bottom by a fixed 16/9 box. Multi
                // photo tiles stay a square collage (BUG-080 counts above).
                photos.length === 1 ? "mx-auto w-fit max-w-full rounded-lg" : "aspect-square"
              )}
              onClick={() => setLightboxIdx(i)}
            >
              <img
                src={photo.url}
                alt={photo.caption ?? `Photo ${i + 1}`}
                className={cn(
                  photos.length === 1
                    // No hover scale on the single photo: the wrapper hugs the
                    // image, so scaling would clip the edges it just stopped
                    // cropping.
                    ? "block w-auto h-auto max-w-full max-h-[560px] object-contain"
                    : "w-full h-full object-cover hover:scale-105 transition-transform duration-300"
                )}
              />
              {i === 5 && photos.length > 6 && (
                <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                  <span className="text-white font-bold text-lg">+{photos.length - 6}</span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ── Linked entity chips ── */}
      {hasLinks && (
        <div className="flex flex-wrap gap-1.5 mt-2">
          {linkedPlace && (
            <CommunityLink
              href={`/places/${placeSlug(linkedPlace)}`}
              className={cn("inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full", ENTITY_CHIP_CLASS.place)}
            >
              <div className={cn("w-2 h-2 rounded-full flex-shrink-0", ENTITY_DOT_CLASS.place)} /> {linkedPlace.name}
            </CommunityLink>
          )}
          {communityPlaceChips.map(({ conn, place }) => {
            const canRemove = canRemoveCommunityLink(conn.added_by)
            const busy = removingKey === `place:${place.id}`
            const connectedBy = adderName(conn.added_by)
            return (
              <span key={`cp-${place.id}`} className="inline-flex items-center">
                <CommunityLink
                  href={`/places/${placeSlug(place)}`}
                  title={connectedBy ? `Connected by ${connectedBy}` : undefined}
                  className={cn(
                    "inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full",
                    ENTITY_CHIP_CLASS.place,
                    canRemove && "rounded-r-none",
                  )}
                >
                  <div className={cn("w-2 h-2 rounded-full flex-shrink-0", ENTITY_DOT_CLASS.place)} /> {place.name}
                </CommunityLink>
                {canRemove && (
                  <button
                    type="button"
                    onClick={() => removeConnection("place", place.id)}
                    disabled={busy}
                    className={cn("inline-flex items-center text-[11px] px-1.5 py-0.5 rounded-full rounded-l-none border-l-0", ENTITY_CHIP_CLASS.place)}
                    title={`Remove ${place.name} from this story`}
                    aria-label={`Remove ${place.name} from this story`}
                  >
                    {busy ? "…" : "×"}
                  </button>
                )}
              </span>
            )
          })}
          {linkedEvent && (
            <CommunityLink
              href={`/events/${eventSlug(linkedEvent)}`}
              className={cn("inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full", ENTITY_CHIP_CLASS.event)}
            >
              <div className={cn("w-2 h-2 rounded-full flex-shrink-0", ENTITY_DOT_CLASS.event)} /> {linkedEvent.name}
            </CommunityLink>
          )}
          {communityEventChips.map(({ conn, event }) => {
            const canRemove = canRemoveCommunityLink(conn.added_by)
            const busy = removingKey === `event:${event.id}`
            const connectedBy = adderName(conn.added_by)
            return (
              <span key={`ce-${event.id}`} className="inline-flex items-center">
                <CommunityLink
                  href={`/events/${eventSlug(event)}`}
                  title={connectedBy ? `Connected by ${connectedBy}` : undefined}
                  className={cn(
                    "inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full",
                    ENTITY_CHIP_CLASS.event,
                    canRemove && "rounded-r-none",
                  )}
                >
                  <div className={cn("w-2 h-2 rounded-full flex-shrink-0", ENTITY_DOT_CLASS.event)} /> {event.name}
                </CommunityLink>
                {canRemove && (
                  <button
                    type="button"
                    onClick={() => removeConnection("event", event.id)}
                    disabled={busy}
                    className={cn("inline-flex items-center text-[11px] px-1.5 py-0.5 rounded-full rounded-l-none border-l-0", ENTITY_CHIP_CLASS.event)}
                    title={`Remove ${event.name} from this story`}
                    aria-label={`Remove ${event.name} from this story`}
                  >
                    {busy ? "…" : "×"}
                  </button>
                )}
              </span>
            )
          })}
          {linkedOrg && (
            <CommunityLink
              href={`/brands/${orgSlug(linkedOrg)}`}
              className={cn("inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full", ENTITY_CHIP_CLASS.brand)}
            >
              <div className={cn("w-2 h-2 rounded-full flex-shrink-0", ENTITY_DOT_CLASS.brand)} /> {linkedOrg.name}
            </CommunityLink>
          )}
          {communityOrgChips.map(({ conn, org }) => {
            const canRemove = canRemoveCommunityLink(conn.added_by)
            const busy = removingKey === `org:${org.id}`
            const connectedBy = adderName(conn.added_by)
            return (
              <span key={`co-${org.id}`} className="inline-flex items-center">
                <CommunityLink
                  href={`/brands/${orgSlug(org)}`}
                  title={connectedBy ? `Connected by ${connectedBy}` : undefined}
                  className={cn(
                    "inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full",
                    ENTITY_CHIP_CLASS.brand,
                    canRemove && "rounded-r-none",
                  )}
                >
                  <div className={cn("w-2 h-2 rounded-full flex-shrink-0", ENTITY_DOT_CLASS.brand)} /> {org.name}
                </CommunityLink>
                {canRemove && (
                  <button
                    type="button"
                    onClick={() => removeConnection("org", org.id)}
                    disabled={busy}
                    className={cn("inline-flex items-center text-[11px] px-1.5 py-0.5 rounded-full rounded-l-none border-l-0", ENTITY_CHIP_CLASS.brand)}
                    title={`Remove ${org.name} from this story`}
                    aria-label={`Remove ${org.name} from this story`}
                  >
                    {busy ? "…" : "×"}
                  </button>
                )}
              </span>
            )
          })}
          {linkedBoards.map((board) => board && (
            <CommunityLink
              key={board.id}
              href={`/boards/${boardSlug(board)}`}
              className={cn("inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full", ENTITY_CHIP_CLASS.board)}
            >
              {(() => {
                // D29: the colourway the author picked, from the Send It DB mirror;
                // its picture (else the record's, else the board's own) leads the chip.
                const p = displayStory.board_picks?.find((x) => x.board_id === board.id)
                const m = p ? senditMirrors.get(p.senditdb_id ?? -1) : undefined
                const v = p ? pickVariant(m, p.variant_key) : null
                const picked = senditConfigured ? (v?.thumbUrl ?? m?.thumb_url ?? undefined) : undefined
                return (
                  <>
                    <BoardChipThumb board={board} src={picked} />
                    {board.brand} {board.model} &apos;{String(board.model_year).slice(2)}
                    {v ? <> · {v.name}</> : null}
                  </>
                )
              })()}
            </CommunityLink>
          ))}
          {personChips.map(({ person: rider, credit }) => {
            if (!rider) return null
            const riderTier = getRiderTier(rider)
            const isUnclaimed = riderTier === "unclaimed" || riderTier === "catalog"
            const canReport = viewerSignedIn && activePersonId !== rider.id
            const canRemove = canRemoveRiderChip(rider.id)
            const isLoading = reportOpening === rider.id
            const removeBusy = removingKey === `rider:${rider.id}`
            const appendageCls = RIDER_TIER_CHIP_CLASS[riderTier]
            return (
              <span key={rider.id} className="inline-flex items-center">
                <CommunityLink
                  href={personHref(rider, catalog.people)}
                  className={cn(
                    "inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full",
                    (canReport || canRemove) ? "rounded-r-none" : "",
                    appendageCls,
                  )}
                  title={[
                    tookPhotos(credit) ? (isInStory(credit) ? "In the story and took the photos" : "Photographer") : null,
                    isUnclaimed ? `${rider.display_name} hasn't joined yet` : null,
                  ].filter(Boolean).join(". ") || undefined}
                >
                  <span aria-hidden>{isInStory(credit) ? "👤" : ""}{tookPhotos(credit) ? "📷" : ""}</span>
                  {tookPhotos(credit) && <span className="sr-only">Photo by</span>}
                  {rider.display_name}
                </CommunityLink>
                {canReport && (
                  <button
                    type="button"
                    onClick={() => openReportForRider(rider.id, rider.display_name)}
                    disabled={isLoading}
                    className={cn(
                      "inline-flex items-center text-[11px] px-1.5 py-0.5 rounded-full rounded-l-none border-l-0 transition-colors",
                      canRemove && "rounded-r-none",
                      appendageCls
                    )}
                    title={`Report tag of ${rider.display_name}`}
                    aria-label={`Report tag of ${rider.display_name}`}
                  >
                    {isLoading ? "…" : "⚑"}
                  </button>
                )}
                {canRemove && (
                  <button
                    type="button"
                    onClick={() => removeConnection("rider", rider.id)}
                    disabled={removeBusy}
                    className={cn(
                      "inline-flex items-center text-[11px] px-1.5 py-0.5 rounded-full rounded-l-none border-l-0 transition-colors",
                      appendageCls
                    )}
                    title={`Remove tag of ${rider.display_name}`}
                    aria-label={`Remove tag of ${rider.display_name}`}
                  >
                    {removeBusy ? "…" : "×"}
                  </button>
                )}
              </span>
            )
          })}
        </div>
      )}

      {/* ── Reactions + comments + connect ── */}
      {displayStory.comment_count !== undefined && (
        <div className="relative">
          <StoryInteractions
            story={displayStory}
            defaultExpanded={expandComments}
            showConnect={viewerSignedIn}
            onConnect={() => setConnectOpen((o) => !o)}
          />
          {connectOpen && (
            <AddConnectionsPopover
              story={displayStory}
              onClose={() => setConnectOpen(false)}
              onAdded={handleConnectionAdded}
            />
          )}
        </div>
      )}

      {/* ── Editor Fix date ── */}
      {fixDateOpen && (
        <div className="mt-3 pt-3 border-t border-border-default">
          <label className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">Fix date</label>
          <DateSelect
            value={fixDate}
            onChange={setFixDate}
            partial
            precision={fixPrecision}
            onPartialChange={(v, p) => { setFixDate(v); setFixPrecision(p) }}
          />
          <p className="text-[11px] text-muted mt-1.5">Only the year is required. Editing the date does not touch the story&apos;s words, photos, or tags.</p>
          <div className="flex items-center justify-end gap-3 mt-2.5">
            <button
              onClick={() => setFixDateOpen(false)}
              className="text-xs text-muted hover:text-foreground transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleFixDate}
              disabled={savingDate}
              className="text-xs text-blue-400 hover:text-blue-300 font-medium transition-colors"
            >
              {savingDate ? "Saving…" : "Save date"}
            </button>
          </div>
        </div>
      )}

      {/* ── Delete confirm ── */}
      {confirmDelete && (
        <div className="mt-3 pt-3 border-t border-border-default flex items-center gap-3">
          <span className="text-xs text-muted flex-1">
            {canModerate ? "Delete this member's story? It will be removed for everyone." : "Delete this story?"}
          </span>
          <button
            onClick={() => setConfirmDelete(false)}
            className="text-xs text-muted hover:text-foreground transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleDelete}
            disabled={deleting}
            className="text-xs text-red-400 hover:text-red-300 font-medium transition-colors"
          >
            {deleting ? "Deleting…" : "Delete"}
          </button>
        </div>
      )}

      {/* ── Lightbox ── */}
      {lightboxIdx !== null && (
        <ImageLightbox
          src={photos[lightboxIdx].url}
          alt={photos[lightboxIdx].caption ?? "Story photo"}
          onClose={() => setLightboxIdx(null)}
        />
      )}

      {/* ── PB-009 Phase 3 — report tag modal ── */}
      <ReportTagModal
        open={reportTarget !== null}
        onCancel={() => setReportTarget(null)}
        onConfirm={async (category, note) => submitReport(category, note)}
        submitting={reportSubmitting}
      />
    </div>
    </>
  )
}


/**
 * A tiny board picture at the start of a story's board chip: the Send It DB
 * pick when there is one, else the board's cover (stored or looked up). Send It
 * DB pictures sit on white, as on their site. No picture keeps the old emoji.
 */
function BoardChipThumb({ board, src }: { board: Board; src?: string }) {
  const direct = src ?? board.image_url ?? undefined
  const auto = useBoardImage(direct ? undefined : board.brand, direct ? undefined : board.model, board.model_year, board.id)
  const url = direct ?? (auto || undefined)
  const [broken, setBroken] = useState<string | null>(null)
  if (!url || broken === url) return <span aria-hidden>🏂</span>
  return (
    <span className={cn("inline-block h-5 w-4 overflow-hidden rounded-sm border border-black/10 shrink-0", isSenditImage(url) ? "bg-white" : "bg-surface-2")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="" loading="lazy" onError={() => setBroken(url)} className="h-full w-full object-contain" />
    </span>
  )
}
