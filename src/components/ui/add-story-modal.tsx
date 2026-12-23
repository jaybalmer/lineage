"use client"

import { useState, useRef, useCallback, useEffect } from "react"
import { useLineageStore, isAuthUser } from "@/store/lineage-store"
import { supabase } from "@/lib/supabase"
import { cn, parseYouTubeId, type StoryDatePrecision } from "@/lib/utils"
import { AddEntityModal } from "@/components/ui/add-entity-modal"
import { DateSelect } from "@/components/ui/date-select"
import { SearchPicker } from "@/components/ui/search-picker"
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock"
import { creditOf, tookPhotos, withCredit } from "@/lib/photo-credits"
import type { Story, PrivacyLevel, StoryBoardPick, StoryCredit, StoryPhotoCredits } from "@/types"
import { SendItVersionPicker } from "@/components/boards/sendit-version-picker"

type AddableEntity = "place" | "event" | "org" | "board" | "person"

const CREDIT_OPTIONS: [StoryCredit, string][] = [
  ["rider", "In the story"],
  ["photographer", "Took the photos"],
  ["both", "Both"],
]

const inputCls =
  "w-full bg-background border border-border-default rounded-lg px-3 py-2.5 text-sm text-foreground placeholder-zinc-600 focus:outline-none focus:border-blue-500"

// ── Main modal ────────────────────────────────────────────────────────────────

interface AddStoryModalProps {
  onClose: () => void
  onSaved: (story: Story) => void
  defaults?: {
    linkedPlaceId?: string
    linkedEventId?: string
    linkedOrgId?: string
    boardId?: string
    // Pre-tag riders (e.g. opening "Add a story about {person}" from a profile).
    riderIds?: string[]
    // Explicit author-timeline default. Wins over the startedFromEntity rule
    // below so a profile-originated story can default OFF the viewer's timeline
    // while still being a story they authored.
    onTimeline?: boolean
  }
  editStory?: Story   // if provided, modal is in edit mode
}

type UploadState = { file: File; preview: string; uploading: boolean; url?: string }

export function AddStoryModal({ onClose, onSaved, defaults, editStory }: AddStoryModalProps) {
  const { activePersonId, profileOverride, catalog, catalogLoaded, loadCatalog, awardFeedback, userEntities } = useLineageStore()
  const isEditing = !!editStory

  // Lock the background page while the modal is open (BUG-048).
  useBodyScrollLock()

  // Silent-failures brief Finding #4: the catalog is fetched once at app boot
  // by <CatalogLoader/> and never invalidated, so deleted/merged ghosts linger
  // in rider autocomplete until a hard reload. Re-fetching when the modal
  // mounts (i.e. when the user is about to open a rider dropdown) catches the
  // common case "another tab deleted/merged a person while this session sat
  // open". Fire-and-forget — the dropdown reads from `catalog.people` which
  // updates when loadCatalog resolves.
  useEffect(() => {
    loadCatalog()
  }, [loadCatalog])

  const [title, setTitle]       = useState(editStory?.title ?? "")
  const [body, setBody]         = useState(editStory?.body ?? "")
  const [date, setDate]         = useState(editStory?.story_date ?? "")
  const [datePrecision, setDatePrecision] = useState<StoryDatePrecision>(editStory?.date_precision ?? "day")
  const [visibility, setVisibility] = useState<PrivacyLevel>(editStory?.visibility ?? "public")

  // Story-author timeline toggle. Default rule: a brand-new story opened from an
  // entity page (place/event/board/brand pre-linked) starts OFF the author's
  // timeline (they are documenting that entity, not their own history); a story
  // opened from the generic Add Story / their own timeline starts ON. Editing
  // reads the stored value, defaulting true for legacy rows predating the column.
  const startedFromEntity = !!(defaults?.linkedPlaceId || defaults?.linkedEventId
    || defaults?.linkedOrgId || defaults?.boardId)
  const [onTimeline, setOnTimeline] = useState<boolean>(
    editStory?.on_timeline ?? defaults?.onTimeline ?? (isEditing ? true : !startedFromEntity)
  )

  // First-story timeline default (T6.3, D9). A profile-originated story passes
  // onTimeline:false (documenting someone else should not fill your timeline),
  // but the very first story of a brand-new member should land on their own
  // timeline rather than nowhere. When the author has zero stories, flip it on.
  // Any fetch failure leaves the false default, so the worst case is today's
  // behaviour. Guard on defaults?.onTimeline === false so a call site that passes no
  // onTimeline never triggers this.
  const [firstStory, setFirstStory] = useState(false)
  useEffect(() => {
    if (isEditing || defaults?.onTimeline !== false || !isAuthUser(activePersonId)) return
    let cancelled = false
    fetch(`/api/stories?author_id=${activePersonId}&limit=1`)
      .then((r) => r.json())
      .then((rows) => {
        if (!cancelled && Array.isArray(rows) && rows.length === 0) {
          setOnTimeline(true)
          setFirstStory(true)
        }
      })
      .catch(() => {})
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePersonId, isEditing])

  const [saving, setSaving]     = useState(false)
  const [error, setError]       = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<"details" | "links">("details")
  const [addingEntity, setAddingEntity] = useState<AddableEntity | null>(null)

  // Existing photos (edit mode) — track which ones to keep by ID
  const [existingPhotos]        = useState(editStory?.photos ?? [])
  const [keepPhotoIds, setKeepPhotoIds] = useState<Set<string>>(
    () => new Set((editStory?.photos ?? []).map((p) => p.id))
  )

  // YouTube
  const [youtubeUrl, setYoutubeUrl] = useState(editStory?.youtube_url ?? "")
  const [storyUrl, setStoryUrl]     = useState(editStory?.url ?? "")

  // New photo uploads
  const [uploads, setUploads]   = useState<UploadState[]>([])
  const fileInputRef            = useRef<HTMLInputElement>(null)

  // Link selections
  const [selectedPlaceId, setSelectedPlaceId]   = useState<string | null>(
    editStory?.linked_place_id ?? defaults?.linkedPlaceId ?? null
  )
  const [selectedEventId, setSelectedEventId]   = useState<string | null>(
    editStory?.linked_event_id ?? defaults?.linkedEventId ?? null
  )
  const [selectedOrgId, setSelectedOrgId]       = useState<string | null>(
    editStory?.linked_org_id ?? defaults?.linkedOrgId ?? null
  )
  // Send It DB Part B: the exact record and colourway per selected board.
  const [boardPicks, setBoardPicks] = useState<Record<string, StoryBoardPick>>(() =>
    Object.fromEntries((editStory?.board_picks ?? []).map((p) => [p.board_id, p])),
  )
  const [selectedBoardIds, setSelectedBoardIds] = useState<string[]>(
    editStory?.board_ids ?? (defaults?.boardId ? [defaults.boardId] : [])
  )
  const [selectedRiderIds, setSelectedRiderIds] = useState<string[]>(
    editStory?.rider_ids ?? defaults?.riderIds ?? []
  )

  // Who took the photos. The author can be the photographer without being
  // tagged as a rider, so they are added to rider_ids only through this.
  const [photoCredits, setPhotoCredits] = useState<StoryPhotoCredits>(editStory?.photo_credits ?? {})
  const setCredit = (id: string, credit: StoryCredit) => setPhotoCredits((prev) => withCredit(prev, id, credit))

  function toggleRider(id: string) {
    if (selectedRiderIds.includes(id)) setCredit(id, "rider")
    setSelectedRiderIds((prev) => prev.includes(id) ? prev.filter((r) => r !== id) : [...prev, id])
  }

  // "I took the photos". Turning it off untags an author who was only there as
  // the photographer, and keeps one who is also in the story.
  const authorCredit = activePersonId && selectedRiderIds.includes(activePersonId)
    ? creditOf({ photo_credits: photoCredits }, activePersonId)
    : null
  const authorTookPhotos = authorCredit !== null && tookPhotos(authorCredit)
  function toggleAuthorPhotos() {
    if (!activePersonId) return
    if (authorCredit === null) {
      setSelectedRiderIds((prev) => [...prev, activePersonId])
      setCredit(activePersonId, "photographer")
    } else if (authorCredit === "photographer") {
      toggleRider(activePersonId)
    } else {
      setCredit(activePersonId, authorCredit === "both" ? "rider" : "both")
    }
  }

  const allPlaces  = catalog.places
  const allEvents  = catalog.events
  const allOrgs    = catalog.orgs
  const allBoards  = catalog.boards
  const allRiders  = catalog.people.filter((p) => p.id !== activePersonId)

  // Resolve pre-tagged riders' names from the CATALOG (never from the URL) for
  // the named header (T6.1) and the pinned tag row (T6.2). Covers both catalog
  // people and user-added people, matching the person page's merge. A crafted
  // intent whose subject does not resolve simply falls back to the generic
  // header, so the composer can never be made to display attacker text.
  const mergedPeople = [...catalog.people, ...(userEntities.people ?? [])]
  const taggedNames = selectedRiderIds
    .map((rid) => mergedPeople.find((p) => p.id === rid)?.display_name)
    .filter((n): n is string => !!n)
  const hasPhotos = uploads.length > 0 || existingPhotos.some((p) => keepPhotoIds.has(p.id))
  const creditable = selectedRiderIds
    .filter((id) => id !== activePersonId)
    .flatMap((id) => mergedPeople.find((p) => p.id === id) ?? [])
  const taggedFirstName = !isEditing && defaults?.riderIds?.[0]
    ? mergedPeople.find((p) => p.id === defaults.riderIds![0])?.display_name?.split(" ")[0]
    : undefined

  // ── Photo handling ─────────────────────────────────────────────────────────

  const handleFileSelect = useCallback(async (files: FileList | null) => {
    if (!files) return
    const newUploads: UploadState[] = Array.from(files)
      .filter((f) => f.type.startsWith("image/"))
      .slice(0, 6 - uploads.length - [...keepPhotoIds].length)
      .map((file) => ({
        file,
        preview: URL.createObjectURL(file),
        uploading: true,
      }))

    setUploads((prev) => [...prev, ...newUploads])

    // Upload each to Supabase Storage immediately
    for (const up of newUploads) {
      const ext = up.file.name.split(".").pop()?.toLowerCase() ?? "jpg"
      const path = `${activePersonId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
      const { data, error: uploadError } = await supabase.storage
        .from("story-images")
        .upload(path, up.file, { contentType: up.file.type })

      const url = uploadError
        ? undefined
        : supabase.storage.from("story-images").getPublicUrl(data!.path).data.publicUrl

      setUploads((prev) =>
        prev.map((u) =>
          u.preview === up.preview ? { ...u, uploading: false, url } : u
        )
      )
    }
  }, [uploads.length, activePersonId])

  function removeUpload(preview: string) {
    setUploads((prev) => prev.filter((u) => u.preview !== preview))
  }

  // ── Save ───────────────────────────────────────────────────────────────────

  async function handleSave() {
    if (!date) { setError("Please set at least the year."); return }
    const keptCount = existingPhotos.filter((p) => keepPhotoIds.has(p.id)).length
    if (!body.trim() && uploads.length === 0 && keptCount === 0) {
      setError("Add some text or at least one photo."); return
    }
    setSaving(true)
    setError(null)

    const newPhotos = uploads.filter((u) => u.url).map((u) => ({ url: u.url! }))
    const commonFields = {
      title:           title.trim() || undefined,
      body:            body.trim(),
      story_date:      date,
      date_precision:  datePrecision,
      visibility,
      on_timeline:     onTimeline,
      linked_place_id: selectedPlaceId || undefined,
      linked_event_id: selectedEventId || undefined,
      linked_org_id:   selectedOrgId || undefined,
      board_ids:       selectedBoardIds,
      board_picks:     selectedBoardIds
        .map((bid) => boardPicks[bid])
        .filter((p): p is StoryBoardPick => !!p && p.senditdb_id != null),
      rider_ids:       selectedRiderIds,
      photo_credits:   Object.fromEntries(
        Object.entries(photoCredits).filter(([pid]) => selectedRiderIds.includes(pid)),
      ) as StoryPhotoCredits,
      youtube_url:     youtubeUrl.trim() || null,
      url:             storyUrl.trim() || null,
    }

    if (isEditing && editStory) {
      // ── PATCH ────────────────────────────────────────────────────────────
      const res = await fetch("/api/stories", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id:             editStory.id,
          ...commonFields,
          keep_photo_ids: [...keepPhotoIds],
          new_photos:     newPhotos,
        }),
      })

      if (!res.ok) {
        const { error: msg } = await res.json()
        setError(msg ?? "Save failed")
        setSaving(false)
        return
      }

      const { photos: updatedPhotos } = await res.json()

      const updated: Story = {
        ...editStory,
        ...commonFields,
        updated_at: new Date().toISOString(),
        photos: updatedPhotos,
      }
      onSaved(updated)
    } else {
      // ── POST ─────────────────────────────────────────────────────────────
      const res = await fetch("/api/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          author_id: activePersonId,
          ...commonFields,
          photos: newPhotos.map((p, i) => ({ ...p, sort_order: i })),
        }),
      })

      if (!res.ok) {
        const { error: msg } = await res.json()
        setError(msg ?? "Save failed")
        setSaving(false)
        return
      }

      const { id, tokens_awarded } = await res.json()

      // Reward moment (token-game-feel brief D1): only the POST (create) path
      // earns; the PATCH branch above never awards, so this lives here.
      awardFeedback(tokens_awarded)

      const story: Story = {
        id,
        author_id:   activePersonId!,
        ...commonFields,
        created_at:  new Date().toISOString(),
        updated_at:  new Date().toISOString(),
        photos:      newPhotos.map((p, i) => ({
          id: `local-${i}`, story_id: id, url: p.url,
          sort_order: i, created_at: new Date().toISOString(),
        })),
        author: {
          display_name: profileOverride.display_name ?? "Rider",
          avatar_url:   profileOverride.avatar_url,
        },
      }
      onSaved(story)
    }
    onClose()
  }

  // Called by AddEntityModal after a new entity is created — auto-selects it
  function handleEntityAdded(type: AddableEntity, id: string) {
    if (type === "place")  setSelectedPlaceId(id)
    if (type === "event")  setSelectedEventId(id)
    if (type === "org")    setSelectedOrgId(id)
    if (type === "board")  setSelectedBoardIds((prev) => [...prev, id])
    if (type === "person") setSelectedRiderIds((prev) => [...prev, id])
    setAddingEntity(null)
  }

  return (
    <>
    {addingEntity && (
      <AddEntityModal
        entityType={addingEntity}
        onClose={() => setAddingEntity(null)}
        onAdded={(id) => handleEntityAdded(addingEntity, id)}
      />
    )}
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="bg-surface border border-border-default rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl">

        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-border-default">
          <h2 className="text-base font-bold text-foreground">
            {isEditing ? "Edit Story" : taggedFirstName ? `Add a story about ${taggedFirstName}` : "Add a Story"}
          </h2>
          <button onClick={onClose} className="text-muted hover:text-foreground transition-colors text-xl leading-none">×</button>
        </div>

        {/* Pinned tag row: keeps a pre-tagged rider visible on BOTH tabs, so the
            tag is never hidden behind the Links tab (T6.2). Only renders when
            riders are pre-selected, so it costs no layout in the common case. */}
        {!isEditing && taggedNames.length > 0 && (
          <div className="flex items-center flex-wrap gap-1.5 px-5 py-2.5 border-b border-border-default text-xs text-muted">
            <span>Tagging:</span>
            {taggedNames.map((n) => (
              <span key={n} className="px-2 py-0.5 rounded-full bg-violet-500/10 text-violet-700 font-medium">{n}</span>
            ))}
            <button
              type="button"
              onClick={() => setActiveTab("links")}
              className="ml-1 underline hover:text-foreground transition-colors"
            >
              Edit tags
            </button>
          </div>
        )}

        {/* Tab nav */}
        <div className="flex gap-0 border-b border-border-default px-5">
          {(["details", "links"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={cn(
                "px-3 py-2.5 text-xs font-medium capitalize border-b-2 transition-colors -mb-px",
                activeTab === tab
                  ? "border-blue-500 text-foreground"
                  : "border-transparent text-muted hover:text-foreground"
              )}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="px-5 py-4 space-y-4">

          {activeTab === "details" && (
            <>
              {/* Date — three scroll-friendly selects instead of a native date
                  input, so picking a date from decades ago is a quick scroll
                  on mobile rather than tapping a calendar back year by year. */}
              <div>
                <label htmlFor="story-date-year" className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">Date *</label>
                <DateSelect
                  id="story-date-year"
                  value={date}
                  onChange={(v) => setDate(v)}
                  partial
                  precision={datePrecision}
                  onPartialChange={(v, p) => { setDate(v); setDatePrecision(p) }}
                />
                <p className="text-[11px] text-muted mt-1.5">Only the year is required. Add the month and day if you remember them.</p>
              </div>

              {/* Title */}
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">Title (optional)</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Give your story a headline…"
                  maxLength={120}
                  className={inputCls}
                />
              </div>

              {/* Body */}
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">Story</label>
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Tell the story…"
                  rows={5}
                  className={cn(inputCls, "resize-none leading-relaxed")}
                />
              </div>

              {/* Photos */}
              <div>
                {(() => {
                  const keptExisting = existingPhotos.filter((p) => keepPhotoIds.has(p.id))
                  const totalCount = keptExisting.length + uploads.length
                  return (
                    <>
                      <label className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">
                        Photos ({totalCount}/6)
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {/* Existing photos (edit mode) */}
                        {keptExisting.map((photo) => (
                          <div key={photo.id} className="relative aspect-square rounded-lg overflow-hidden bg-surface-hover">
                            <img src={photo.url} alt="" className="w-full h-full object-cover" />
                            <button
                              type="button"
                              onClick={() => setKeepPhotoIds((prev) => { const s = new Set(prev); s.delete(photo.id); return s })}
                              className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 text-white text-xs flex items-center justify-center hover:bg-red-600 transition-colors"
                            >
                              ×
                            </button>
                          </div>
                        ))}
                        {/* New uploads */}
                        {uploads.map((up) => (
                          <div key={up.preview} className="relative aspect-square rounded-lg overflow-hidden bg-surface-hover">
                            <img src={up.preview} alt="" className="w-full h-full object-cover" />
                            {up.uploading && (
                              <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                                <span className="text-white text-xs">Uploading…</span>
                              </div>
                            )}
                            {!up.uploading && !up.url && (
                              <div className="absolute inset-0 bg-red-900/50 flex items-center justify-center">
                                <span className="text-white text-xs">Failed</span>
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => removeUpload(up.preview)}
                              className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 text-white text-xs flex items-center justify-center hover:bg-red-600 transition-colors"
                            >
                              ×
                            </button>
                          </div>
                        ))}
                        {totalCount < 6 && (
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="aspect-square rounded-lg border-2 border-dashed border-border-default flex flex-col items-center justify-center gap-1 text-muted hover:text-foreground hover:border-blue-500 transition-colors"
                          >
                            <span className="text-xl">+</span>
                            <span className="text-[10px]">Add photo</span>
                          </button>
                        )}
                      </div>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(e) => handleFileSelect(e.target.files)}
                      />
                    </>
                  )
                })()}
              </div>

              {/* YouTube video */}
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">YouTube video (optional)</label>
                <input
                  type="url"
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                  placeholder="Paste a YouTube link…"
                  className={inputCls}
                />
                {youtubeUrl.trim() && (
                  <p className={cn(
                    "mt-1 text-[10px]",
                    parseYouTubeId(youtubeUrl) ? "text-emerald-400" : "text-amber-400"
                  )}>
                    {parseYouTubeId(youtubeUrl) ? "✓ Valid YouTube link" : "⚠ Doesn't look like a YouTube URL"}
                  </p>
                )}
              </div>

              {/* URL link */}
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">Link URL (optional)</label>
                <input
                  type="url"
                  value={storyUrl}
                  onChange={(e) => setStoryUrl(e.target.value)}
                  placeholder="https://…"
                  className={inputCls}
                />
              </div>

              {/* Visibility */}
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">Visibility</label>
                <div className="flex gap-2">
                  {(["public", "private"] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setVisibility(v)}
                      className={cn(
                        "flex-1 py-2 rounded-lg border text-xs font-medium capitalize transition-colors",
                        visibility === v
                          ? "border-blue-500 bg-blue-500/10 text-blue-400"
                          : "border-border-default text-muted hover:text-foreground"
                      )}
                    >
                      {v === "public" ? "🌍 Public" : "🔒 Only me"}
                    </button>
                  ))}
                </div>
              </div>

              {/* Add to my timeline: the story-author timeline toggle. Default is
                  set by where the modal was opened (off when started from an
                  entity page, on otherwise) and is always editable here. When
                  off, the story still surfaces on its linked entity pages and
                  in the community feed, just not on the author's own timeline. */}
              <div>
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onTimeline}
                    onChange={(e) => setOnTimeline(e.target.checked)}
                    className="h-5 w-5 mt-0.5 rounded border-border-default flex-shrink-0 accent-blue-600"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-foreground">Add to my timeline</div>
                    {firstStory && onTimeline && (
                      <p className="text-xs text-muted mt-1 leading-relaxed">
                        This is your first story, so it starts your timeline.
                      </p>
                    )}
                    {!onTimeline && (
                      <p className="text-xs text-muted mt-1 leading-relaxed">
                        This story stays off your personal timeline. It still shows on the pages it is linked to and in the community feed.
                      </p>
                    )}
                  </div>
                </label>
              </div>
            </>
          )}

          {activeTab === "links" && (
            <>
              <p className="text-xs text-muted">Link your story to places, events, boards, and riders so it shows up on those pages.</p>

              {/* Place */}
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">Place</label>
                <SearchPicker
                  items={allPlaces}
                  selected={selectedPlaceId ? [selectedPlaceId] : []}
                  onToggle={(id) => setSelectedPlaceId((prev) => prev === id ? null : id)}
                  getLabel={(p) => p.name}
                  placeholder="Search places…"
                  single
                  onAddNew={() => setAddingEntity("place")}
                  addNewLabel="Add a new place"
                />
              </div>

              {/* Event */}
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">Event</label>
                <SearchPicker
                  items={allEvents}
                  selected={selectedEventId ? [selectedEventId] : []}
                  onToggle={(id) => setSelectedEventId((prev) => prev === id ? null : id)}
                  getLabel={(e) =>
                    e.year && !e.name.trim().endsWith(String(e.year))
                      ? `${e.name} ${e.year}`
                      : e.name
                  }
                  placeholder="Search events…"
                  single
                  onAddNew={() => setAddingEntity("event")}
                  addNewLabel="Add a new event"
                />
              </div>

              {/* Brand */}
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">Brand</label>
                <SearchPicker
                  items={allOrgs}
                  selected={selectedOrgId ? [selectedOrgId] : []}
                  onToggle={(id) => setSelectedOrgId((prev) => prev === id ? null : id)}
                  getLabel={(o) => o.name}
                  placeholder="Search brands…"
                  single
                  onAddNew={() => setAddingEntity("org")}
                  addNewLabel="Add a new brand"
                />
              </div>

              {/* Boards */}
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">Boards</label>
                <SearchPicker
                  items={allBoards}
                  selected={selectedBoardIds}
                  onToggle={(id) => setSelectedBoardIds((prev) =>
                    prev.includes(id) ? prev.filter((b) => b !== id) : [...prev, id]
                  )}
                  getLabel={(b) => `${b.brand} ${b.model} '${String(b.model_year).slice(2)}`}
                  placeholder="Search boards…"
                  onAddNew={() => setAddingEntity("board")}
                  addNewLabel="Add a new board"
                />
                {isAuthUser(activePersonId) && selectedBoardIds.length > 0 && (
                  <div className="mt-2 space-y-2">
                    {selectedBoardIds.map((bid) => {
                      const b = allBoards.find((x) => x.id === bid)
                      if (!b) return null
                      const p = boardPicks[bid]
                      return (
                        <SendItVersionPicker
                          key={bid}
                          board={b}
                          compact={selectedBoardIds.length > 1}
                          value={p?.senditdb_id != null ? { senditdb_id: p.senditdb_id, variant_key: p.variant_key } : null}
                          onChange={(v) => setBoardPicks((prev) => {
                            const next = { ...prev }
                            if (v) next[bid] = { board_id: bid, senditdb_id: v.senditdb_id, variant_key: v.variant_key }
                            else delete next[bid]
                            return next
                          })}
                          onSwapBoard={(nb, v) => {
                            setSelectedBoardIds((prev) => prev.map((x) => (x === bid ? nb.id : x)).filter((x, i, a) => a.indexOf(x) === i))
                            setBoardPicks((prev) => {
                              const next = { ...prev }
                              delete next[bid]
                              if (v) next[nb.id] = { board_id: nb.id, senditdb_id: v.senditdb_id, variant_key: v.variant_key }
                              return next
                            })
                          }}
                        />
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Riders */}
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">Tag riders</label>
                <SearchPicker
                  items={allRiders}
                  selected={selectedRiderIds}
                  onToggle={toggleRider}
                  getLabel={(r) => r.display_name}
                  placeholder="Search riders…"
                  onAddNew={() => setAddingEntity("person")}
                  addNewLabel="Add a rider"
                  loading={!catalogLoaded}
                  loadingLabel="Loading riders…"
                />
              </div>

              {/* Photo credits: only when there is a photo to credit. */}
              {hasPhotos && (
                <div>
                  <span className="block text-[10px] uppercase tracking-widest text-muted mb-1.5">📷 Who took the photos?</span>
                  <div className="rounded-lg border border-border-default divide-y divide-border-default">
                    <label className="flex items-center gap-2 px-3 py-2 text-xs text-foreground cursor-pointer">
                      <input type="checkbox" checked={authorTookPhotos} onChange={toggleAuthorPhotos} />
                      I took them
                    </label>
                    {creditable.map((p) => (
                      <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                        <span className="text-foreground">{p.display_name}</span>
                        <div role="group" aria-label={`What ${p.display_name} did`} className="flex gap-1">
                          {CREDIT_OPTIONS.map(([value, label]) => {
                            const on = creditOf({ photo_credits: photoCredits }, p.id) === value
                            return (
                              <button
                                key={value}
                                type="button"
                                aria-pressed={on}
                                onClick={() => setCredit(p.id, value)}
                                className={cn(
                                  "px-2 py-1 rounded-full border transition-colors",
                                  on
                                    ? "bg-blue-600 border-blue-600 text-white"
                                    : "border-border-default text-muted hover:text-foreground",
                                )}
                              >
                                {label}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted">
                    Taken by someone else? Tag them above, then choose Took the photos.
                  </p>
                </div>
              )}
            </>
          )}

          {error && (
            <p className="text-xs text-red-400 bg-red-950/30 border border-red-900/40 rounded-lg px-3 py-2">
              {error}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 pb-5 flex items-center gap-3 justify-end border-t border-border-default pt-4">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-border-default text-sm text-muted hover:text-foreground transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || uploads.some((u) => u.uploading)}
            className="px-5 py-2 rounded-lg bg-[#1C1917] text-white text-sm font-medium hover:bg-[#292524] disabled:opacity-50 transition-colors"
          >
            {saving ? "Saving…" : isEditing ? "Save Changes" : "Save Story"}
          </button>
        </div>
      </div>
    </div>
    </>
  )
}
