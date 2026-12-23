"use client"

import { creditOf, isInStory } from "@/lib/photo-credits"
import { use, useState, useEffect, useRef, useMemo } from "react"
import Link from "next/link"
import { CommunityLink } from "@/components/ui/community-link"
import { notFound } from "next/navigation"
import { CatalogGate } from "@/components/ui/catalog-gate"
import { Nav } from "@/components/ui/nav"
import { ImageLightbox } from "@/components/ui/image-lightbox"
import { useLineageStore, isAuthUser } from "@/store/lineage-store"
import { personHref } from "@/lib/entity-links"
import { usePersonHref } from "@/lib/use-person-href"
import { useCanonicalPath } from "@/lib/use-canonical-path"
import { supabase } from "@/lib/supabase"
import { EVENTS, EVENT_SERIES, eventSlug, eventMatchesSlug, seriesSlug, placeSlug } from "@/lib/mock-data"
import { AddEntityModal } from "@/components/ui/add-entity-modal"
import { RiderAvatar } from "@/components/ui/rider-avatar"
import type { Event, Story, Claim, EventResult } from "@/types"
import { eventLocationText } from "@/lib/continents"
import { StoryCard } from "@/components/feed/story-card"
import { AddStoryModal } from "@/components/ui/add-story-modal"
import { EditEventModal } from "@/components/ui/edit-event-modal"
import { EpisodeView } from "@/components/events/episode-page"
import { VideoView } from "@/components/events/video-page"
import { EntityMentions } from "@/components/feed/entity-mentions"
import { EntityMagazines } from "@/components/magazines/entity-magazines"
import { cn, parseYouTubeId, formatEventDateRange } from "@/lib/utils"

const EVENT_PREDICATES = ["competed_at", "spectated_at", "organized_at"] as const

function parseResult(result?: string): number {
  if (!result) return 9999
  const n = parseInt(result)
  return isNaN(n) ? 9999 : n
}

/** Riders tagged in this event's stories, in first-seen order. rider_ids come
 *  from story_riders_public, so a declined or consent-gated tag never shows. */
function storyTaggedRiderIds(stories: Story[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const s of stories) {
    for (const rid of s.rider_ids ?? []) {
      // A photographer was not competing.
      if (seen.has(rid) || !isInStory(creditOf(s, rid))) continue
      seen.add(rid)
      out.push(rid)
    }
  }
  return out
}

function AttendeeList({
  eventId,
  storyRiderIds = [],
  eventType,
}: {
  eventId: string
  /** Riders tagged in stories linked to this event. Anyone without an explicit
   *  claim at the event is listed as inferred: under Competitors for a contest,
   *  otherwise in a "Tagged in stories" group. Derived on read, never written. */
  storyRiderIds?: string[]
  eventType?: string
}) {
  const { catalog, sessionClaims, dbClaims, membership, removeClaim } = useLineageStore()
  const isEditor = membership.is_editor
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const allClaims = [...catalog.claims, ...sessionClaims, ...dbClaims]
  // Deduplicate by claim id, then by subject+predicate (keep first occurrence)
  const byId = Array.from(new Map(allClaims.map((c) => [c.id, c])).values())
  const eventClaims = byId.filter(
    (c) => c.object_id === eventId && EVENT_PREDICATES.includes(c.predicate as typeof EVENT_PREDICATES[number])
  )
  // Deduplicate: same person + same role = keep only first (prevents duplicate entries)
  const seen = new Set<string>()
  const claims = eventClaims.filter((c) => {
    const key = `${c.subject_id}:${c.predicate}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  const competitors = claims
    .filter((c) => c.predicate === "competed_at")
    .sort((a, b) => parseResult(a.result) - parseResult(b.result))
  const attendees = claims.filter((c) => c.predicate === "spectated_at")
  const organizers = claims.filter((c) => c.predicate === "organized_at")

  // Story-tagged riders who have no explicit role here. An explicit claim wins,
  // so an attendee tagged in a group shot stays an attendee.
  const claimedSubjects = new Set(claims.map((c) => c.subject_id))
  const inferred: Claim[] = storyRiderIds
    .filter((rid) => !claimedSubjects.has(rid) && catalog.people.some((p) => p.id === rid))
    .map((rid) => ({
      id: `story-tag:${rid}`,
      subject_id: rid,
      predicate: "competed_at",
      object_id: eventId,
    }) as Claim)
  const inferCompetitors = eventType === "contest"
  const allCompetitors = inferCompetitors ? [...competitors, ...inferred] : competitors
  const taggedOnly = inferCompetitors ? [] : inferred

  if (claims.length === 0 && inferred.length === 0) {
    return <div className="text-xs text-muted italic py-2">No participants documented</div>
  }

  function handleDelete(claimId: string) {
    setDeleting(true)
    removeClaim(claimId)
    setConfirmDeleteId(null)
    setDeleting(false)
  }

  const RiderChip = ({ claim }: { claim: Claim }) => {
    const person = catalog.people.find((p) => p.id === claim.subject_id)
    if (!person) return null
    const isInferred = claim.id.startsWith("story-tag:")
    const isConfirming = confirmDeleteId === claim.id
    return (
      <div className="relative">
        <div
          role="link"
          onClick={(e) => {
            if (isConfirming) return
            e.preventDefault(); e.stopPropagation(); window.location.href = personHref(person, catalog.people)
          }}
          className="flex items-center gap-2 px-3 py-2 bg-surface border border-border-default rounded-xl hover:border-blue-500/40 transition-all group cursor-pointer"
        >
          <RiderAvatar person={person} size="sm" ring={!!(person.membership_tier && person.membership_tier !== "free")} />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-foreground group-hover:text-blue-400 transition-colors leading-tight">
              {person.display_name}
            </div>
            {isInferred && (
              <div className="text-[10px] text-muted leading-tight mt-0.5">Tagged in a story</div>
            )}
            {(claim.division || claim.result) && (
              <div className="text-[10px] text-muted leading-tight mt-0.5 flex items-center gap-1">
                {claim.result && (
                  <span className="font-semibold text-amber-400">{claim.result}</span>
                )}
                {claim.result && claim.division && <span>·</span>}
                {claim.division && <span>{claim.division}</span>}
              </div>
            )}
          </div>
          {isEditor && !isConfirming && !isInferred && (
            <button
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setConfirmDeleteId(claim.id) }}
              className="opacity-0 group-hover:opacity-100 shrink-0 w-5 h-5 flex items-center justify-center rounded-full text-muted hover:text-red-400 hover:bg-red-500/10 transition-all text-xs"
              title="Remove from event"
            >
              ✕
            </button>
          )}
        </div>
        {isConfirming && (
          <div className="mt-1 p-2 bg-surface border border-border-default rounded-lg flex items-center gap-2">
            <span className="text-[10px] text-muted flex-1">Remove {person.display_name}? This is permanent.</span>
            <button
              onClick={() => setConfirmDeleteId(null)}
              className="text-[10px] text-muted hover:text-foreground transition-colors px-1.5 py-0.5"
            >
              Cancel
            </button>
            <button
              onClick={() => handleDelete(claim.id)}
              disabled={deleting}
              className="text-[10px] text-red-400 hover:text-red-300 font-medium transition-colors px-1.5 py-0.5"
            >
              {deleting ? "Deleting\u2026" : "Delete"}
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {allCompetitors.length > 0 && (
        <div>
          <div className="text-[10px] font-semibold text-muted uppercase tracking-widest mb-2 flex items-center gap-1.5">
            <span className="text-amber-400">🏆</span> Competitors
            <span className="text-muted font-normal">({allCompetitors.length})</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {allCompetitors.map((c) => <RiderChip key={c.id} claim={c} />)}
          </div>
        </div>
      )}
      {attendees.length > 0 && (
        <div>
          <div className="text-[10px] font-semibold text-muted uppercase tracking-widest mb-2 flex items-center gap-1.5">
            <span>👁</span> Attendees
            <span className="text-muted font-normal">({attendees.length})</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {attendees.map((c) => <RiderChip key={c.id} claim={c} />)}
          </div>
        </div>
      )}
      {organizers.length > 0 && (
        <div>
          <div className="text-[10px] font-semibold text-muted uppercase tracking-widest mb-2 flex items-center gap-1.5">
            <span>🎬</span> Organizers
            <span className="text-muted font-normal">({organizers.length})</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {organizers.map((c) => <RiderChip key={c.id} claim={c} />)}
          </div>
        </div>
      )}
      {taggedOnly.length > 0 && (
        <div>
          <div className="text-[10px] font-semibold text-muted uppercase tracking-widest mb-2 flex items-center gap-1.5">
            <span>📸</span> Tagged in stories
            <span className="text-muted font-normal">({taggedOnly.length})</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {taggedOnly.map((c) => <RiderChip key={c.id} claim={c} />)}
          </div>
        </div>
      )}
    </div>
  )
}

/** Count card that scrolls to a section further down the event page. Styled
 *  to match the StatCard row on the community landing. */
function JumpCard({ label, value, target, disabled = false }: {
  label: string
  value: number | string
  target: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      disabled={disabled || value === 0}
      onClick={() => document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" })}
      className="text-left bg-surface border border-border-default rounded-xl p-4 transition-colors enabled:hover:border-foreground/30 disabled:opacity-60 disabled:cursor-default"
    >
      <div className="text-2xl font-bold text-foreground tabular-nums">{value}</div>
      <div className="text-xs text-muted mt-1">{label}</div>
    </button>
  )
}

function InstanceRow({ event }: { event: Event }) {
  const { catalog } = useLineageStore()
  const place = event.place_id ? catalog.places.find((p) => p.id === event.place_id) : null
  const attendeeCount = catalog.claims.filter(
    (c) => c.object_id === event.id && EVENT_PREDICATES.includes(c.predicate as typeof EVENT_PREDICATES[number])
  ).length

  return (
    <div
      role="link"
      onClick={() => { window.location.href = `/events/${event.id}` }}
      className="block cursor-pointer border border-border-default bg-background rounded-xl overflow-hidden hover:border-blue-500/40 transition-all"
    >
      <div className="px-4 py-3 border-b border-border-default flex items-center justify-between">
        <div>
          <div className="text-sm font-semibold text-foreground">{event.name}</div>
          <div className="text-xs text-muted mt-0.5">
            {formatEventDateRange(event.start_date, event.end_date)}
            {place && <span className="text-muted"> · {place.name}</span>}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-lg font-bold text-foreground">{attendeeCount}</div>
          <div className="text-[10px] text-muted">participant{attendeeCount !== 1 ? "s" : ""}</div>
        </div>
      </div>
      <div className="px-4 py-3">
        <AttendeeList eventId={event.id} />
      </div>
    </div>
  )
}

// ─── Photo system for individual event instances ──────────────────────────────

type VoteRow = { id: string; vote: string; user_id: string; suggested_image_url?: string | null }

// BUG-143: this renders the whole header row (thumbnail column + info column) so the
// photo editor can sit inside the info column, the way the place and board detail
// pages already do it. Keeping the editor in the narrow thumbnail column let the URL
// input's intrinsic width widen a `shrink-0` column and squeeze the info block.
function EventInstanceHeader({ eventId, eventName, activePersonId, children }: {
  eventId: string
  eventName: string
  activePersonId: string
  children: React.ReactNode
}) {
  const isAuth = isAuthUser(activePersonId)

  const [imageVoteRows, setImageVoteRows] = useState<VoteRow[]>([])
  const [imageVotes, setImageVotes] = useState<{ up: number; flag: number; userVote: "up" | "flag" | null; userVoteId: string | null }>({ up: 0, flag: 0, userVote: null, userVoteId: null })
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [showSuggestForm, setShowSuggestForm] = useState(false)
  const [suggestUrl, setSuggestUrl] = useState("")
  const [suggesting, setSuggesting] = useState(false)
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [removingPhoto, setRemovingPhoto] = useState(false)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const fetchedForEvent = useRef<string | null>(null)

  const suggestedImageUrl = imageVoteRows.find((r) => r.suggested_image_url)?.suggested_image_url ?? null
  const myImageVoteRow = imageVoteRows.find((r) => r.user_id === activePersonId && r.suggested_image_url)
  const displayImageUrl = suggestedImageUrl ?? null

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useMemo(() => {
    if (fetchedForEvent.current === eventId) return
    fetchedForEvent.current = eventId
    supabase.from("event_image_votes").select("id, vote, user_id, suggested_image_url")
      .eq("event_id", eventId).order("created_at", { ascending: false })
      .then(({ data }) => {
        if (!data) return
        const rows = data as VoteRow[]
        const up = rows.filter((v) => v.vote === "up").length
        const flag = rows.filter((v) => v.vote === "flag").length
        const mine = rows.find((v) => v.user_id === activePersonId)
        setImageVotes({ up, flag, userVote: (mine?.vote as "up" | "flag") ?? null, userVoteId: mine?.id ?? null })
        setImageVoteRows(rows)
      })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId])

  async function handleVote(vote: "up" | "flag") {
    if (!isAuth) return
    if (imageVotes.userVote === vote) {
      if (imageVotes.userVoteId) {
        await supabase.from("event_image_votes").delete().eq("id", imageVotes.userVoteId)
        setImageVotes((v) => ({ ...v, [vote]: v[vote] - 1, userVote: null, userVoteId: null }))
      }
      return
    }
    const prev = imageVotes.userVote
    const { data } = await supabase.from("event_image_votes").upsert(
      { event_id: eventId, user_id: activePersonId, vote },
      { onConflict: "event_id,user_id" }
    ).select("id").single()
    setImageVotes((v) => ({
      up:   vote === "up"   ? v.up + 1   : prev === "up"   ? v.up - 1   : v.up,
      flag: vote === "flag" ? v.flag + 1 : prev === "flag" ? v.flag - 1 : v.flag,
      userVote: vote,
      userVoteId: (data as { id: string } | null)?.id ?? v.userVoteId,
    }))
  }

  async function saveImageUrl(permanentUrl: string) {
    const { data, error } = await supabase.from("event_image_votes").upsert(
      { event_id: eventId, user_id: activePersonId, vote: "up", suggested_image_url: permanentUrl },
      { onConflict: "event_id,user_id" }
    ).select("id, vote, user_id, suggested_image_url").single()
    if (!error && data) {
      setImageVoteRows((prev) => {
        const without = prev.filter((r) => r.user_id !== activePersonId)
        return [data as VoteRow, ...without]
      })
    }
  }

  async function handleRemovePhoto() {
    if (!myImageVoteRow || removingPhoto) return
    setRemovingPhoto(true)
    const { error } = await supabase.from("event_image_votes")
      .update({ suggested_image_url: null }).eq("id", myImageVoteRow.id)
    if (!error) {
      setImageVoteRows((prev) =>
        prev.map((r) => r.id === myImageVoteRow.id ? { ...r, suggested_image_url: null } : r)
      )
    }
    setRemovingPhoto(false)
  }

  async function handleSuggestImage(e: React.FormEvent) {
    e.preventDefault()
    if (!suggestUrl.trim() || suggesting) return
    setSuggesting(true)
    setPhotoError(null)
    try {
      const res = await fetch("/api/events/archive-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: suggestUrl.trim(), event_id: eventId }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? "Archive failed")
      await saveImageUrl(json.url)
      setSuggestUrl("")
      setShowSuggestForm(false)
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "Failed to save image")
    } finally {
      setSuggesting(false)
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 10 * 1024 * 1024) { setPhotoError("File too large — max 10 MB"); return }
    if (!file.type.startsWith("image/")) { setPhotoError("Please select an image file"); return }
    setUploadingPhoto(true)
    setPhotoError(null)
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "jpg"
      const path = `events/${eventId}/${activePersonId}-${Date.now()}.${ext}`
      const { data: uploadData, error: uploadError } = await supabase.storage
        .from("event-images").upload(path, file, { contentType: file.type, upsert: false })
      if (uploadError || !uploadData) throw new Error(uploadError?.message ?? "Upload failed")
      const { data: { publicUrl } } = supabase.storage.from("event-images").getPublicUrl(uploadData.path)
      await saveImageUrl(publicUrl)
      setShowSuggestForm(false)
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "Upload failed")
    } finally {
      setUploadingPhoto(false)
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  return (
    <>
      {lightboxOpen && displayImageUrl && (
        <ImageLightbox src={displayImageUrl} alt={eventName} onClose={() => setLightboxOpen(false)} />
      )}
      <div className="flex items-start gap-5">
        {/* Photo thumbnail. Width is pinned so nothing below it can widen the column. */}
        <div className="shrink-0 w-24">
          {displayImageUrl ? (
            <button
              onClick={() => setLightboxOpen(true)}
              className="block w-24 h-24 rounded-lg overflow-hidden focus:outline-none focus:ring-2 focus:ring-blue-500 group relative"
              title="Click to enlarge"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={displayImageUrl}
                alt={eventName}
                className="w-full h-full object-cover bg-surface-hover transition-transform group-hover:scale-105"
                onError={(e) => { (e.target as HTMLImageElement).closest("button")!.style.display = "none" }}
              />
              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                <span className="opacity-0 group-hover:opacity-100 text-white text-xs font-medium transition-opacity drop-shadow">⤢ enlarge</span>
              </div>
            </button>
          ) : (
            <div className="w-24 h-24 rounded-lg bg-surface-hover border border-border-default flex items-center justify-center text-4xl">🏆</div>
          )}
          {isAuth && (
            <div className="flex gap-1 mt-2 justify-center">
              <button
                onClick={() => handleVote("up")}
                title="Confirm image is correct"
                className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] transition-colors ${imageVotes.userVote === "up" ? "bg-emerald-800/60 text-emerald-300 border border-emerald-700/50" : "bg-surface border border-border-default text-muted hover:text-foreground"}`}
              >
                👍{imageVotes.up > 0 && <span className="ml-0.5">{imageVotes.up}</span>}
              </button>
              <button
                onClick={() => handleVote("flag")}
                title="Flag as wrong image"
                className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] transition-colors ${imageVotes.userVote === "flag" ? "bg-red-900/60 text-red-300 border border-red-800/50" : "bg-surface border border-border-default text-muted hover:text-foreground"}`}
              >
                🚩{imageVotes.flag > 0 && <span className="ml-0.5">{imageVotes.flag}</span>}
              </button>
            </div>
          )}
          {isAuth && myImageVoteRow && (
            <div className="mt-1.5 flex justify-center">
              <button
                onClick={handleRemovePhoto}
                disabled={removingPhoto}
                className="text-[10px] text-muted hover:text-red-400 transition-colors disabled:opacity-50"
              >
                {removingPhoto ? "removing…" : "remove my photo"}
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 min-w-0">
          {children}

          {/* Photo upload / URL suggestion. Lives here, not in the thumbnail column,
              so the form has the full column width to lay out in. */}
          {isAuth && (
            <div className="mt-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={handleFileUpload}
              />
              {!showSuggestForm ? (
                <button
                  onClick={() => { setShowSuggestForm(true); setPhotoError(null) }}
                  className="text-xs text-muted hover:text-foreground transition-colors"
                >
                  {displayImageUrl ? "+ Update photo" : "+ Add a photo"}
                </button>
              ) : (
                <div className="space-y-2 mt-1">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadingPhoto || suggesting}
                    className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-dashed border-border-default text-xs text-muted hover:text-foreground hover:border-blue-600 disabled:opacity-50 transition-colors w-full justify-center"
                  >
                    {uploadingPhoto ? (
                      <span className="animate-pulse">Uploading…</span>
                    ) : (
                      <><span>📁</span> Upload a photo from your device</>
                    )}
                  </button>
                  <div className="flex items-center gap-2 text-[10px] text-muted">
                    <div className="flex-1 h-px bg-border-default" />
                    <span>or paste an image URL</span>
                    <div className="flex-1 h-px bg-border-default" />
                  </div>
                  <form onSubmit={handleSuggestImage} className="flex gap-2">
                    <input
                      value={suggestUrl}
                      onChange={(e) => setSuggestUrl(e.target.value)}
                      placeholder="https://…"
                      className="flex-1 min-w-0 bg-surface-hover border border-border-default rounded-lg px-3 py-1.5 text-xs text-foreground placeholder-zinc-600 outline-none focus:border-blue-600"
                    />
                    <button
                      type="submit"
                      disabled={suggesting || uploadingPhoto || !suggestUrl.trim()}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-[#1C1917] text-white text-xs font-medium hover:bg-[#292524] disabled:opacity-50 transition-colors"
                    >
                      {suggesting ? "Saving…" : "Save"}
                    </button>
                  </form>
                  {photoError && <p className="text-xs text-red-400">{photoError}</p>}
                  <button
                    type="button"
                    onClick={() => { setShowSuggestForm(false); setPhotoError(null) }}
                    className="text-xs text-muted hover:text-foreground transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
}

// ─── Add Rider to Event ────────────────────────────────────────────────────────

const ROLE_OPTIONS = [
  { value: "competed_at" as const, label: "Competed", icon: "🏆" },
  { value: "spectated_at" as const, label: "Spectated", icon: "👁" },
  { value: "organized_at" as const, label: "Organized", icon: "🎬" },
]

function AddRiderToEvent({
  eventId, eventStartDate, riderQuery, setRiderQuery, riderRole, setRiderRole, addClaim, activePersonId, catalog, onDone,
}: {
  eventId: string
  eventStartDate?: string | null
  riderQuery: string
  setRiderQuery: (q: string) => void
  riderRole: "competed_at" | "spectated_at" | "organized_at"
  setRiderRole: (r: "competed_at" | "spectated_at" | "organized_at") => void
  addClaim: (claim: Claim) => void
  activePersonId: string | null
  catalog: { people: { id: string; display_name: string }[]; claims: Claim[] }
  onDone: () => void
}) {
  const { sessionClaims, dbClaims, catalogLoaded } = useLineageStore()
  // Name to seed a new-rider create with, or null when not creating. Creation
  // is routed through AddEntityModal so the near-match warning (Phase 2 §3.2)
  // catches a duplicate person before it is minted, rather than a bespoke
  // inline create that bypasses the check.
  const [addingPersonName, setAddingPersonName] = useState<string | null>(null)

  const allClaims = [...catalog.claims, ...sessionClaims, ...dbClaims]
  const existingRiderIds = new Set(
    allClaims
      .filter((c) => c.object_id === eventId && EVENT_PREDICATES.includes(c.predicate as typeof EVENT_PREDICATES[number]))
      .map((c) => c.subject_id)
  )

  const matches = riderQuery.trim()
    ? catalog.people
        .filter((p) => p.display_name.toLowerCase().includes(riderQuery.toLowerCase()))
        .slice(0, 8)
    : []

  function addRiderClaim(riderId: string) {
    const claimId = `claim_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    addClaim({
      id: claimId,
      subject_id: riderId,
      subject_type: "person",
      predicate: riderRole,
      object_id: eventId,
      object_type: "event",
      start_date: eventStartDate ?? undefined,
      confidence: "self-reported",
      visibility: "public",
      asserted_by: activePersonId ?? riderId,
      created_at: new Date().toISOString(),
    })
    setRiderQuery("")
  }

  return (
    <div className="mb-3 p-3 border border-blue-500/30 rounded-xl bg-blue-950/10 space-y-2">
      <div className="flex gap-1.5 mb-2">
        {ROLE_OPTIONS.map(({ value, label, icon }) => (
          <button
            key={value}
            onClick={() => setRiderRole(value)}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all border ${
              riderRole === value
                ? "bg-[#1C1917]/15 border-[#1C1917]/30 text-foreground"
                : "border-border-default text-muted hover:text-foreground"
            }`}
          >
            {icon} {label}
          </button>
        ))}
      </div>

      {/* Add myself shortcut */}
      {activePersonId && !existingRiderIds.has(activePersonId) && (
        <button
          onClick={() => addRiderClaim(activePersonId)}
          className="w-full text-left px-3 py-2 text-sm text-blue-400 hover:bg-surface-hover rounded-lg transition-colors"
        >
          + Add myself
        </button>
      )}

      {/* Search for existing riders */}
      <div className="relative">
        <input
          type="text"
          value={riderQuery}
          onChange={(e) => setRiderQuery(e.target.value)}
          placeholder="Search riders by name…"
          className="w-full bg-background border border-border-default rounded-lg px-3 py-2 text-sm text-foreground placeholder-zinc-600 focus:outline-none focus:border-blue-500"
          autoFocus
        />
        {riderQuery.trim().length > 0 && (
          <div className="absolute z-10 w-full mt-1 bg-surface border border-border-default rounded-lg shadow-xl max-h-48 overflow-y-auto">
            {!catalogLoaded ? (
              <div className="px-3 py-2 text-sm text-muted italic">Loading riders…</div>
            ) : (
              <>
            {matches.map((p) => (
              <button
                key={p.id}
                onClick={() => addRiderClaim(p.id)}
                disabled={existingRiderIds.has(p.id)}
                className={`w-full text-left px-3 py-2 text-sm transition-colors ${
                  existingRiderIds.has(p.id)
                    ? "text-muted/50 cursor-not-allowed"
                    : "text-muted hover:bg-surface-hover hover:text-foreground"
                }`}
              >
                {p.display_name}
                {existingRiderIds.has(p.id) && <span className="text-xs ml-2">(already added)</span>}
              </button>
            ))}
            <button
              onClick={() => { setAddingPersonName(riderQuery.trim()); setRiderQuery("") }}
              className="w-full text-left px-3 py-2 text-sm text-blue-400 hover:bg-surface-hover transition-colors flex items-center gap-2"
            >
              <span className="font-bold">+</span> Add &ldquo;{riderQuery.trim()}&rdquo; as new rider
            </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Create new rider: routed through AddEntityModal so the near-match
          warning runs before a duplicate person is minted (Phase 2 §3.2). */}
      {addingPersonName !== null && (
        <AddEntityModal
          entityType="person"
          initialName={addingPersonName}
          onClose={() => setAddingPersonName(null)}
          onAdded={(id) => { addRiderClaim(id); setAddingPersonName(null) }}
        />
      )}

      <button onClick={onDone} className="text-xs text-muted hover:text-foreground transition-colors">
        Done
      </button>
    </div>
  )
}

// ─── Podium results (read-only) ─────────────────────────────────────────────
// Renders public.event_results grouped by discipline then division. rider_name is
// always shown as the source printed it; where scripts/link-event-results.mjs set
// person_id it links to that person, and unlinked names stay plain text. This
// section states the record, it does not claim.

const PLACE_MEDAL: Record<number, string> = { 1: "🥇", 2: "🥈", 3: "🥉" }
const CLASS_LABEL: Record<string, string> = {
  pro: "Pro", amateur: "Amateur", masters: "Masters", junior: "Junior",
  grom: "Grom", legends: "Legends", para: "Para", open: "Open",
}

function divisionName(r: EventResult): string {
  if (r.division_label) return r.division_label
  const gender = r.division_gender && r.division_gender !== "unspecified"
    ? r.division_gender[0].toUpperCase() + r.division_gender.slice(1)
    : ""
  const cls = r.division_class ? (CLASS_LABEL[r.division_class] ?? r.division_class) : ""
  return [gender, cls].filter(Boolean).join(" ") || "Overall"
}

function ResultsSection({ results }: { results: EventResult[] }) {
  const personLink = usePersonHref()
  const groups = useMemo(() => {
    // discipline -> division -> rows (sorted by place)
    const byDiscipline = new Map<string, Map<string, EventResult[]>>()
    for (const r of results) {
      const disc = r.discipline || "Results"
      const div = divisionName(r)
      if (!byDiscipline.has(disc)) byDiscipline.set(disc, new Map())
      const divs = byDiscipline.get(disc)!
      if (!divs.has(div)) divs.set(div, [])
      divs.get(div)!.push(r)
    }
    return [...byDiscipline.entries()].map(([discipline, divs]) => ({
      discipline,
      divisions: [...divs.entries()]
        .map(([division, rows]) => ({
          division,
          rows: [...rows].sort((a, b) => a.place - b.place),
        }))
        .sort((a, b) => a.division.localeCompare(b.division)),
    }))
  }, [results])

  if (results.length === 0) return null

  return (
    <section className="mb-8">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs font-semibold text-muted uppercase tracking-widest">Podium</h2>
        <span className="text-[10px] text-muted">{results.length} placing{results.length !== 1 ? "s" : ""}</span>
      </div>
      <div className="space-y-5">
        {groups.map((g) => (
          <div key={g.discipline}>
            {groups.length > 1 && (
              <div className="text-sm font-semibold text-foreground mb-2">{g.discipline}</div>
            )}
            <div className="space-y-4">
              {g.divisions.map((d) => (
                <div key={d.division}>
                  <div className="text-[11px] font-medium text-muted uppercase tracking-wider mb-1.5">{d.division}</div>
                  <div className="bg-surface border border-border-default rounded-xl divide-y divide-border-default overflow-hidden">
                    {d.rows.map((r) => (
                      <div key={r.id} className="flex items-center gap-3 px-3 py-2">
                        <span className="w-7 shrink-0 text-center text-sm">
                          {PLACE_MEDAL[r.place] ?? <span className="text-muted">{r.place}</span>}
                        </span>
                        <span className="flex-1 min-w-0 text-sm text-foreground truncate">
                          {r.person_id ? (
                            <Link href={personLink(r.person_id)} className="underline decoration-border-default underline-offset-4 hover:text-violet-500 hover:decoration-current transition-colors">
                              {r.rider_name}
                            </Link>
                          ) : r.rider_name}
                          {r.nationality && <span className="text-muted text-xs ml-1.5">{r.nationality}</span>}
                        </span>
                        {r.score_or_time && (
                          <span className="shrink-0 text-xs text-muted tabular-nums">{r.score_or_time}</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

// ─── Main page ─────────────────────────────────────────────────────────────────

export default function EventPage(props: { params: Promise<{ community: string; id: string }> }) {
  // Gate on catalogLoaded so a fresh load (e.g. an event card opened in a new tab)
  // renders a loader (HTTP 200) instead of 404ing before the catalog hydrates (BUG-001).
  return (
    <CatalogGate>
      <EventPageInner {...props} />
    </CatalogGate>
  )
}

function EventPageInner({ params }: { params: Promise<{ community: string; id: string }> }) {
  const { community, id } = use(params)
  const { catalog, userEntities, activePersonId, membership } = useLineageStore()
  const isAuth = isAuthUser(activePersonId)
  const isEditor = membership.is_editor
  const [showAddEdition, setShowAddEdition] = useState(false)
  const [eventStories, setEventStories] = useState<Story[]>([])
  const [addingStory, setAddingStory] = useState(false)
  const [editingEvent, setEditingEvent] = useState(false)
  const [addingRider, setAddingRider] = useState(false)
  const [riderQuery, setRiderQuery] = useState("")
  const [riderRole, setRiderRole] = useState<"competed_at" | "spectated_at" | "organized_at">("competed_at")
  // Published podcast mentions of this edition, reported by EntityMentions so
  // the jump cards can show a count. null until the read lands.
  const [mentionCount, setMentionCount] = useState<number | null>(null)
  // Magazine issues this edition is in; its jump card shows only when there are some.
  const [magazineCount, setMagazineCount] = useState(0)
  const { addClaim } = useLineageStore()

  // Fetch stories for event instances (not series)
  const instanceId = (() => {
    const allSeries = [...catalog.eventSeries, ...EVENT_SERIES.filter((m) => !catalog.eventSeries.some((s) => s.id === m.id))]
    const isSeries = allSeries.some((s) => s.id === id || seriesSlug(s) === id)
    if (isSeries) return null
    const allEvts = [...catalog.events, ...EVENTS.filter((m) => !catalog.events.some((e) => e.id === m.id)), ...userEntities.events]
    const inst = allEvts.find((e) => e.id === id) ?? allEvts.find((e) => eventMatchesSlug(e, id))
    return inst?.id ?? null
  })()

  useEffect(() => {
    if (!instanceId) return
    fetch(`/api/stories?event_id=${instanceId}&limit=50`)
      .then((r) => r.json())
      .then((data) => { if (Array.isArray(data)) setEventStories(data as Story[]) })
  }, [instanceId])

  // Podium results for this edition (public.event_results, public-read). rider_name
  // is text as printed, person_id links it when set; results are read-only here.
  const [results, setResults] = useState<EventResult[]>([])
  useEffect(() => {
    if (!instanceId) { setResults([]); return }
    let live = true
    supabase
      .from("event_results")
      .select("*")
      .eq("event_id", instanceId)
      .order("place", { ascending: true })
      .then(({ data }) => { if (live && Array.isArray(data)) setResults(data as EventResult[]) })
    return () => { live = false }
  }, [instanceId])

  // Look up from all sources: catalog (Supabase) first, then mock seed, then
  // user-added entities. Catalog must win id collisions: the seeded prod rows
  // share ids with mock-data but the names have drifted (mock "Baker Banked
  // Slalom '15" vs prod "Baker Banked Slalom 2019" under the same id), and
  // links generate from catalog names, so a mock-first merge 404s every
  // shared full-year link whose id is shadowed (BUG-013).
  const allSeries = [
    ...catalog.eventSeries,
    ...EVENT_SERIES.filter((m) => !catalog.eventSeries.some((s) => s.id === m.id)),
  ]
  const allEvents = [
    ...catalog.events,
    ...EVENTS.filter((m) => !catalog.events.some((e) => e.id === m.id)),
    ...userEntities.events.filter((e) => !EVENTS.some((m) => m.id === e.id) && !catalog.events.some((m) => m.id === e.id)),
  ]

  const series =
    allSeries.find((s) => s.id === id) ??
    allSeries.find((s) => seriesSlug(s) === id)

  const instance = series
    ? undefined
    : allEvents.find((e) => e.id === id) ??
      allEvents.find((e) => eventMatchesSlug(e, id))

  // Rewrite the address bar to the name-based slug when reached via a UUID.
  useCanonicalPath(
    instance
      ? `/${community}/events/${eventSlug(instance)}`
      : series
        ? `/${community}/events/${seriesSlug(series)}`
        : null
  )

  if (!series && !instance) notFound()

  // ── Episode view (FNRad Featured Timelines Phase 2) ───────────────────────
  // An episode is an Event with its own curated featured set + media + guests,
  // rendered by a dedicated surface rather than the contest-style instance view.
  if (instance && !series && instance.event_type === "episode") {
    return <EpisodeView instance={instance} />
  }

  if (instance && !series && instance.event_type === "video") {
    return <VideoView instance={instance} stories={eventStories} setStories={setEventStories} />
  }

  // ── Instance view ────────────────────────────────────────────────────────
  if (instance && !series) {
    const parentSeries = instance.series_id
      ? catalog.eventSeries.find((s) => s.id === instance.series_id)
      : null
    const seriesInstances = parentSeries
      ? catalog.events.filter((e) => e.series_id === parentSeries.id).sort(
          (a, b) => (a.year ?? 0) - (b.year ?? 0)
        )
      : []
    const place = instance.place_id ? catalog.places.find((p) => p.id === instance.place_id) : null
    const storyRiderIds = storyTaggedRiderIds(eventStories)
    const totalAttendees = new Set([
      ...catalog.claims
        .filter((c) => c.object_id === instance.id && EVENT_PREDICATES.includes(c.predicate as typeof EVENT_PREDICATES[number]))
        .map((c) => c.subject_id),
      ...storyRiderIds.filter((rid) => catalog.people.some((p) => p.id === rid)),
    ]).size

    return (
      <div className="min-h-screen bg-background text-foreground">
        <Nav />

        {addingStory && (
          <AddStoryModal
            onClose={() => setAddingStory(false)}
            onSaved={(s) => { setEventStories((prev) => [s, ...prev]); setAddingStory(false) }}
            defaults={{ linkedEventId: instance.id }}
          />
        )}

        {editingEvent && (
          <EditEventModal
            event={instance}
            onClose={() => setEditingEvent(false)}
          />
        )}

        <div className="max-w-3xl mx-auto px-4 py-8">
          {/* Breadcrumb */}
          <div className="text-xs text-muted mb-6">
            <CommunityLink href="/events" className="hover:text-foreground">Events</CommunityLink>
            <span className="mx-2">/</span>
            {parentSeries ? (
              <>
                <CommunityLink href={`/events/${seriesSlug(parentSeries)}`} className="hover:text-foreground">{parentSeries.name}</CommunityLink>
                <span className="mx-2">/</span>
              </>
            ) : null}
            <span className="text-muted">{instance.name}</span>
          </div>

          {/* Header */}
          <div className="bg-surface border border-border-default rounded-xl p-6 mb-6">
            <EventInstanceHeader
              eventId={instance.id}
              eventName={instance.name}
              activePersonId={activePersonId ?? ""}
            >
              <div className="text-xs text-muted uppercase tracking-widest mb-1 flex items-center gap-2">
                <span>{instance.event_type}</span>
                {instance.year && <span className="text-muted">· {instance.year}</span>}
              </div>
              <div className="flex items-start justify-between gap-2">
                <h1 className="text-2xl font-bold text-foreground">{instance.name}</h1>
                {(isEditor || (isAuth && instance.added_by === activePersonId)) && (
                  <button
                    onClick={() => setEditingEvent(true)}
                    className="shrink-0 text-xs text-muted hover:text-foreground transition-colors px-2 py-1 border border-border-default rounded-lg hover:border-blue-500/40"
                  >
                    Edit
                  </button>
                )}
              </div>
              {instance.description && (
                <p className="text-muted text-sm mt-1 leading-relaxed">{instance.description}</p>
              )}
              {place ? (
                <CommunityLink href={`/places/${placeSlug(place)}`}>
                  <p className="text-muted text-sm mt-1 hover:text-blue-300 transition-colors">
                    🏔 {place.name}
                  </p>
                </CommunityLink>
              ) : (() => {
                // Imported editions carry venue/city/country text instead of a linked Place.
                const loc = eventLocationText({ venue: instance.venue_name, city: instance.city, country: instance.country })
                return loc ? <p className="text-muted text-sm mt-1">🏔 {loc}</p> : null
              })()}
              <p className="text-muted text-sm mt-0.5">
                {formatEventDateRange(instance.start_date, instance.end_date)}
              </p>
              {instance.website_url && (
                <a
                  href={instance.website_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sm text-blue-400 hover:text-blue-300 transition-colors mt-1"
                >
                  🔗 Website
                </a>
              )}
            </EventInstanceHeader>
          </div>

          {/* YouTube embed */}
          {instance.youtube_url && parseYouTubeId(instance.youtube_url) && (
            <section className="mb-6">
              <div className="aspect-video rounded-xl overflow-hidden border border-border-default">
                <iframe
                  src={`https://www.youtube.com/embed/${parseYouTubeId(instance.youtube_url)}`}
                  title={instance.name}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  className="w-full h-full"
                />
              </div>
            </section>
          )}

          {/* Podium results (imported catalog editions) */}
          <ResultsSection results={results} />

          {/* Jump cards: stories lead the page, so the long rider roster and
              the podcast mention list sit below them, reachable from here. */}
          <div className={cn("grid gap-2 mb-8", magazineCount > 0 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3")}>
            <JumpCard label={eventStories.length === 1 ? "story" : "stories"} value={eventStories.length} target="event-stories" />
            <JumpCard label={totalAttendees === 1 ? "rider" : "riders"} value={totalAttendees} target="event-riders" />
            <JumpCard
              label={mentionCount === 1 ? "podcast mention" : "podcast mentions"}
              value={mentionCount ?? "…"}
              target="event-mentions"
              disabled={mentionCount === 0}
            />
            {magazineCount > 0 && (
              <JumpCard label={magazineCount === 1 ? "magazine issue" : "magazine issues"} value={magazineCount} target="event-magazines" />
            )}
          </div>

          {/* Stories */}
          {(eventStories.length > 0 || isAuth) && (
            <section id="event-stories" className="mb-8 scroll-mt-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-xs font-semibold text-muted uppercase tracking-widest">Stories</h2>
                {isAuth && (
                  <button onClick={() => setAddingStory(true)} className="text-xs text-violet-400 hover:text-violet-300 transition-colors">
                    ✍ Add a story
                  </button>
                )}
              </div>
              {eventStories.length === 0 ? (
                <div className="py-8 text-center border border-dashed border-border-default rounded-xl">
                  <div className="text-xs text-muted">No stories yet.</div>
                  <button onClick={() => setAddingStory(true)} className="text-xs text-violet-400 hover:text-violet-300 transition-colors mt-1">Share the first one →</button>
                </div>
              ) : (
                <div className="space-y-3">
                  {eventStories.map((s) => (
                    <StoryCard
                      key={s.id}
                      story={s}
                      isOwn={s.author_id === activePersonId}
                      onDelete={(sid) => setEventStories((prev) => prev.filter((x) => x.id !== sid))}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Participants */}
          <section id="event-riders" className="mb-8 scroll-mt-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-xs font-semibold text-muted uppercase tracking-widest">Participants</h2>
              {isAuth && (
                <button
                  onClick={() => setAddingRider(!addingRider)}
                  className="text-xs text-blue-400 hover:text-blue-300 transition-colors"
                >
                  {addingRider ? "Cancel" : "+ Add rider"}
                </button>
              )}
            </div>
            {addingRider && (
              <AddRiderToEvent
                eventId={instance.id}
                eventStartDate={instance.start_date}
                riderQuery={riderQuery}
                setRiderQuery={setRiderQuery}
                riderRole={riderRole}
                setRiderRole={setRiderRole}
                addClaim={addClaim}
                activePersonId={activePersonId}
                catalog={catalog}
                onDone={() => { setAddingRider(false); setRiderQuery("") }}
              />
            )}
            <div className="bg-background border border-border-default rounded-xl p-4">
              <AttendeeList eventId={instance.id} storyRiderIds={storyRiderIds} eventType={instance.event_type} />
            </div>
          </section>

          <EntityMentions
            id="event-mentions"
            subjectType="event"
            subjectId={instance.id}
            onCount={setMentionCount}
            className="mb-8"
          />
          <EntityMagazines
            key={instance.id}
            type="event"
            id={instance.id}
            anchor="event-magazines"
            onCount={setMagazineCount}
            className="mb-8"
          />

          {/* Other years in series */}
          {seriesInstances.length > 1 && (
            <section>
              <h2 className="text-xs font-semibold text-muted uppercase tracking-widest mb-3">
                Other years — {parentSeries?.name}
              </h2>
              <div className="space-y-2">
                {seriesInstances.filter((e) => e.id !== instance.id).map((e) => {
                  const count = catalog.claims.filter(
                    (c) => c.object_id === e.id && EVENT_PREDICATES.includes(c.predicate as typeof EVENT_PREDICATES[number])
                  ).length
                  return (
                    <CommunityLink key={e.id} href={`/events/${e.id}`}>
                      <div className="flex items-center justify-between px-4 py-2.5 bg-background border border-border-default rounded-lg hover:border-border-default transition-all">
                        <div>
                          <div className="text-sm text-foreground">{e.name}</div>
                          <div className="text-xs text-muted">{formatEventDateRange(e.start_date, e.end_date)}</div>
                        </div>
                        <div className="text-xs text-muted">{count} rider{count !== 1 ? "s" : ""}</div>
                      </div>
                    </CommunityLink>
                  )
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    )
  }

  // ── Series view ──────────────────────────────────────────────────────────
  const seriesInstances = allEvents
    .filter((e) => e.series_id === series!.id)
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0))

  const place = series!.place_id ? catalog.places.find((p) => p.id === series!.place_id) : null

  const totalAttendees = new Set(
    catalog.claims
      .filter(
        (c) =>
          EVENT_PREDICATES.includes(c.predicate as typeof EVENT_PREDICATES[number]) &&
          seriesInstances.some((e) => e.id === c.object_id)
      )
      .map((c) => c.subject_id)
  ).size

  return (
    <div className="min-h-screen bg-background text-foreground">
      <Nav />
      <div className="max-w-3xl mx-auto px-4 py-8">

        {/* Breadcrumb */}
        <div className="text-xs text-muted mb-6">
          <CommunityLink href="/events" className="hover:text-foreground">Events</CommunityLink>
          <span className="mx-2">/</span>
          <span className="text-muted">{series!.name}</span>
        </div>

        {/* Header */}
        <div className="bg-surface border border-border-default rounded-xl p-6 mb-6">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs text-muted uppercase tracking-widest">Event Series</span>
            <span className="text-xs text-muted">· {series!.frequency}</span>
          </div>
          <h1 className="text-2xl font-bold text-foreground">{series!.name}</h1>
          {place && (
            <CommunityLink href={`/places/${placeSlug(place)}`}>
              <p className="text-muted text-sm mt-1 hover:text-blue-300 transition-colors">
                🏔 {place.name}
              </p>
            </CommunityLink>
          )}
          {series!.description && (
            <p className="text-muted text-sm mt-2 leading-relaxed">{series!.description}</p>
          )}

          <div className="mt-5 flex gap-6">
            <div>
              <div className="font-bold text-foreground text-xl">{seriesInstances.length}</div>
              <div className="text-muted text-xs">documented years</div>
            </div>
            <div className="w-px bg-border-default" />
            <div>
              <div className="font-bold text-foreground text-xl">{totalAttendees}</div>
              <div className="text-muted text-xs">unique riders</div>
            </div>
            {series!.start_year && (
              <>
                <div className="w-px bg-border-default" />
                <div>
                  <div className="font-bold text-foreground text-base">{series!.start_year}</div>
                  <div className="text-muted text-xs">since</div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Instances by year */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-muted uppercase tracking-widest">Editions by year</h2>
            <button
              onClick={() => setShowAddEdition(true)}
              className="text-xs px-3 py-1.5 bg-[#1C1917] text-white rounded-lg hover:bg-[#292524] transition-colors font-medium"
            >
              + Add edition
            </button>
          </div>
          {seriesInstances.length === 0 ? (
            <div className="text-sm text-muted py-8 text-center border border-dashed border-border-default rounded-xl">
              No editions documented yet.{" "}
              <button onClick={() => setShowAddEdition(true)} className="text-blue-400 hover:text-blue-300 transition-colors">
                Add the first one →
              </button>
            </div>
          ) : (
            seriesInstances.map((event) => (
              <InstanceRow key={event.id} event={event} />
            ))
          )}
        </div>

        <EntityMagazines key={series!.id} type="event" id={series!.id} className="mt-8" />
      </div>

      {showAddEdition && (
        <AddEntityModal
          entityType="event"
          initialSeriesId={series!.id}
          initialPlaceId={series!.place_id ?? ""}
          onClose={() => setShowAddEdition(false)}
          onAdded={() => setShowAddEdition(false)}
        />
      )}
    </div>
  )
}
