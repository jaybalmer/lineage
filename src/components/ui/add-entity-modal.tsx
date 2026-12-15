"use client"

import { useState, useMemo, useRef } from "react"
import { useLineageStore, isAuthUser } from "@/store/lineage-store"
import { cn, nameToSlug } from "@/lib/utils"
import { PLACES, EVENT_SERIES, getPersonById } from "@/lib/mock-data"
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock"
import { supabase } from "@/lib/supabase"
import type { PlaceType, OrgType, EventType, EventSeries } from "@/types"
import { SenditFoundBlock } from "@/components/boards/sendit-found-block"

type AddEntityType = "place" | "board" | "org" | "event" | "person"

interface AddEntityModalProps {
  entityType: AddEntityType
  initialName?: string
  initialSeriesId?: string
  initialPlaceId?: string
  initialOrgType?: OrgType
  // BUG-161: catalog adds by a signed-out visitor are a no-op at the store, so
  // hosts that must let an anonymous user add (the onboarding flow, which
  // replays the pick after signup) set this to keep the local-only add working.
  // Every other host leaves it false, and the signed-out add fails honestly.
  allowAnonymous?: boolean
  onClose: () => void
  onAdded: (id: string) => void
}

function generateId(prefix: string) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
}

const PLACE_TYPES: PlaceType[] = ["resort", "shop", "zone", "city", "venue"]
const ORG_TYPES: OrgType[] = ["brand", "shop", "team", "magazine", "event-series"]
const EVENT_TYPES: { value: EventType; label: string }[] = [
  { value: "contest", label: "Contest" },
  { value: "film-shoot", label: "Film shoot" },
  { value: "trip", label: "Trip" },
  { value: "camp", label: "Camp" },
  { value: "gathering", label: "Gathering" },
  { value: "video", label: "Video" },
]
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
]

export function AddEntityModal({ entityType, initialName = "", initialSeriesId = "", initialPlaceId = "", initialOrgType, allowAnonymous = false, onClose, onAdded }: AddEntityModalProps) {
  const { addUserPlace, addUserBoard, addUserOrg, addUserEvent, addUserSeries, addUserPerson, activePersonId, profileOverride, catalog } = useLineageStore()

  // Lock the background page while the modal is open (BUG-048).
  useBodyScrollLock()

  // Combined series/places lists (catalog includes user-added entries)
  const allSeries = catalog.eventSeries?.length ? catalog.eventSeries : EVENT_SERIES
  const allPlaces = catalog.places?.length ? catalog.places : PLACES

  // Resolve the current user's display name for attribution
  // Check PEOPLE mock data first, then profile override, then generic fallback
  const currentPerson = getPersonById(activePersonId)
  const addingAsName = currentPerson?.display_name ?? profileOverride.display_name ?? "you"

  // Shared
  const [name, setName] = useState(initialName)
  // Awaiting the persistence round-trip keeps the modal open until the entity
  // is saved, so callers that immediately use the new id (the story
  // connections popover, BUG-059) can rely on onAdded meaning "it's in the DB".
  const [submitting, setSubmitting] = useState(false)

  // Place fields
  const [placeType, setPlaceType] = useState<PlaceType>("resort")
  const [region, setRegion] = useState("")
  const [country, setCountry] = useState("")
  const [placeWebsite, setPlaceWebsite] = useState("")
  const [placeDescription, setPlaceDescription] = useState("")
  const [firstSnowboardYear, setFirstSnowboardYear] = useState("")

  // Board fields
  const [brand, setBrand] = useState(initialName)
  const [model, setModel] = useState("")
  const [modelYear, setModelYear] = useState<number>(new Date().getFullYear())
  // Stable id generated once on open so the optional cover image can be uploaded
  // to boards/{id}/… before the row is inserted, and the insert reuses the id.
  const [boardId] = useState(() => generateId("board"))
  const [boardImageUrl, setBoardImageUrl] = useState("")

  // Existing brand names for the board "Brand" picker: canonical brand orgs
  // first, plus any brand already attached to a board, deduped case-insensitively.
  const brandOptions = useMemo(() => {
    const seen = new Set<string>()
    const out: string[] = []
    const add = (name?: string) => {
      const t = (name ?? "").trim()
      if (!t) return
      const k = t.toLowerCase()
      if (seen.has(k)) return
      seen.add(k)
      out.push(t)
    }
    catalog.orgs.filter((o) => o.org_type === "brand").forEach((o) => add(o.name))
    catalog.boards.forEach((b) => add(b.brand))
    return out.sort((a, b) => a.localeCompare(b))
  }, [catalog.orgs, catalog.boards])

  const isAuth = isAuthUser(activePersonId)

  // Org fields
  const [orgType, setOrgType] = useState<OrgType>(initialOrgType ?? "shop")
  const [orgCountry, setOrgCountry] = useState("")
  const [foundedYear, setFoundedYear] = useState("")
  const [website, setWebsite] = useState("")
  const [description, setDescription] = useState("")

  // Event fields
  const [eventType, setEventType] = useState<EventType>("contest")
  const [eventYear, setEventYear] = useState("")
  const [eventMonth, setEventMonth] = useState("")
  const [showExactDates, setShowExactDates] = useState(false)
  const [startDate, setStartDate] = useState("")
  const [endDate, setEndDate] = useState("")
  // Event — place
  const [eventPlaceId, setEventPlaceId] = useState(initialPlaceId)
  const [eventPlaceQuery, setEventPlaceQuery] = useState("")
  // Event — series
  const [eventSeriesId, setEventSeriesId] = useState(initialSeriesId)
  const [eventSeriesQuery, setEventSeriesQuery] = useState("")
  const [showCreateSeries, setShowCreateSeries] = useState(false)
  const [newSeriesName, setNewSeriesName] = useState("")
  const [newSeriesFreq, setNewSeriesFreq] = useState<EventSeries["frequency"]>("annual")
  const [newSeriesStartYear, setNewSeriesStartYear] = useState("")

  // Person fields
  const [displayName, setDisplayName] = useState(initialName)
  const [ridingSince, setRidingSince] = useState("")
  const [bio, setBio] = useState("")

  // Duplicate-person prevention Phase 2 (§3.2): before minting a rider, surface
  // existing people whose name lands in the same slug space merge_person uses,
  // so the user can pick the real one rather than splitting a history in two.
  // Members (node_status 'claimed') rank above ghosts. Warn and offer, never
  // block: "Add anyway" always stays available (namesakes are real, and the
  // slug-collision rule already handles two people with the same name).
  const nameMatches = useMemo(() => {
    if (entityType !== "person") return []
    const typed = nameToSlug(displayName)
    if (typed.length < 2) return []
    const hits = catalog.people
      .map((p) => {
        const slug = nameToSlug(p.display_name)
        let rank = -1
        if (slug === typed) rank = 0
        else if (slug.includes(typed) || typed.includes(slug)) rank = 1
        return { p, rank, member: p.node_status === "claimed" }
      })
      .filter((h) => h.rank >= 0)
    hits.sort((a, b) => (a.member === b.member ? a.rank - b.rank : a.member ? -1 : 1))
    return hits.slice(0, 3)
  }, [entityType, displayName, catalog.people])
  const namesakeBlocking = entityType === "person" && nameMatches.length > 0

  const canSubmit = () => {
    if (entityType === "place") return name.trim().length > 0
    if (entityType === "board") return brand.trim().length > 0 && model.trim().length > 0
    if (entityType === "org") return name.trim().length > 0
    if (entityType === "person") return displayName.trim().length > 0
    if (entityType === "event") {
      const y = parseInt(eventYear)
      return name.trim().length > 0 && eventYear.length === 4 && y >= 1950 && y <= 2030
    }
    return false
  }

  const handleSubmit = async () => {
    if (!canSubmit() || submitting) return
    setSubmitting(true)
    // BUG-161: signed-out adds are a store-level no-op unless the host opts in.
    const opts = { anonymousOk: allowAnonymous }
    try {
      let id: string
      let ok = true

      if (entityType === "place") {
        id = generateId("place")
        ok = await addUserPlace({
          id,
          name: name.trim(),
          place_type: placeType,
          region: region.trim() || undefined,
          country: country.trim() || undefined,
          website: placeWebsite.trim() || undefined,
          description: placeDescription.trim() || undefined,
          first_snowboard_year: firstSnowboardYear ? parseInt(firstSnowboardYear) : undefined,
          community_status: "unverified",
          added_by: activePersonId,
        }, opts)
      } else if (entityType === "board") {
        id = boardId
        ok = await addUserBoard({
          id,
          brand: brand.trim(),
          model: model.trim(),
          model_year: modelYear,
          image_url: boardImageUrl || undefined,
          community_status: "unverified",
          added_by: activePersonId,
        }, opts)
      } else if (entityType === "org") {
        id = generateId("org")
        ok = await addUserOrg({
          id,
          name: name.trim(),
          org_type: orgType,
          description: description.trim() || undefined,
          country: orgCountry.trim() || undefined,
          founded_year: foundedYear ? parseInt(foundedYear) : undefined,
          website: website.trim() || undefined,
          community_status: "unverified",
          added_by: activePersonId,
        }, opts)
      } else if (entityType === "event") {
        // If user typed a new series name but hasn't created it yet, create it
        // now and wait for it so the event can FK to it.
        let resolvedSeriesId = eventSeriesId
        if (!resolvedSeriesId && showCreateSeries && newSeriesName.trim()) {
          const sid = generateId("series")
          const seriesOk = await addUserSeries({
            id: sid,
            name: newSeriesName.trim(),
            frequency: newSeriesFreq,
            start_year: newSeriesStartYear ? parseInt(newSeriesStartYear) : undefined,
            place_id: eventPlaceId || undefined,
          }, opts)
          if (seriesOk) resolvedSeriesId = sid
        }
        id = generateId("event")
        const year = parseInt(eventYear)
        let computedStart = eventYear
        if (eventMonth) computedStart = `${eventYear}-${eventMonth.padStart(2, "0")}`
        if (showExactDates && startDate) computedStart = startDate
        ok = await addUserEvent({
          id,
          name: name.trim(),
          event_type: eventType,
          year,
          start_date: computedStart,
          end_date: showExactDates && endDate ? endDate : undefined,
          place_id: eventPlaceId || undefined,
          series_id: resolvedSeriesId || undefined,
          community_status: "unverified",
          added_by: activePersonId,
        }, opts)
      } else {
        id = crypto.randomUUID()
        ok = await addUserPerson({
          id,
          display_name: displayName.trim(),
          riding_since: ridingSince ? parseInt(ridingSince) : undefined,
          bio: bio.trim() || undefined,
          privacy_level: "public",
          community_status: "unverified",
          added_by: activePersonId,
        }, opts)
      }

      // On failure the store already rolled back and toasted; keep the modal
      // open so the user can retry rather than firing onAdded with a dead id.
      if (ok) onAdded(id)
    } finally {
      setSubmitting(false)
    }
  }

  const titles: Record<AddEntityType, string> = {
    place: "Add a new place",
    board: "Add a new board",
    org: "Add a brand, shop, or team",
    event: "Add a new event",
    person: "Add a rider",
  }

  return (
    <div
      // z-[60] so this create modal stacks ABOVE any z-50 parent modal that
      // launches it (AddStoryModal Links tab, AddClaimModal). At equal z-index
      // the parent's backdrop would paint over it and the create UI would be
      // unreachable behind a black screen (BUG-028).
      className="fixed inset-0 z-[60] flex items-center justify-center px-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="absolute inset-0 bg-black/60" />
      <div className="relative w-full max-w-md bg-surface border border-border-default rounded-2xl p-6 shadow-2xl">
        {/* Header */}
        <div className="mb-5">
          <h2 className="text-lg font-bold text-foreground">{titles[entityType]}</h2>
          <p className="text-xs text-muted mt-1">
            Will be added as unverified — the community can confirm it.
          </p>
        </div>

        {/* Fields */}
        <div className="space-y-3">
          {entityType === "place" && (
            <>
              <Field label="Place name" required>
                <input
                  autoFocus
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Whistler Blackcomb"
                  className={inputCls}
                />
              </Field>
              <Field label="Type">
                <select
                  value={placeType}
                  onChange={(e) => setPlaceType(e.target.value as PlaceType)}
                  className={inputCls}
                >
                  {PLACE_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Region">
                  <input
                    type="text"
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder="e.g. BC"
                    className={inputCls}
                  />
                </Field>
                <Field label="Country">
                  <input
                    type="text"
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    placeholder="e.g. Canada"
                    className={inputCls}
                  />
                </Field>
              </div>
              <Field label="First snowboard year">
                <input
                  type="number"
                  value={firstSnowboardYear}
                  onChange={(e) => setFirstSnowboardYear(e.target.value)}
                  placeholder="e.g. 1985"
                  min={1950}
                  max={new Date().getFullYear()}
                  className={inputCls}
                />
              </Field>
              <Field label="Website">
                <input
                  type="text"
                  value={placeWebsite}
                  onChange={(e) => setPlaceWebsite(e.target.value)}
                  placeholder="https://..."
                  className={inputCls}
                />
              </Field>
              <Field label="Description">
                <textarea
                  value={placeDescription}
                  onChange={(e) => setPlaceDescription(e.target.value)}
                  placeholder="Brief description of this place…"
                  rows={2}
                  className={cn(inputCls, "resize-none")}
                />
              </Field>
            </>
          )}

          {entityType === "board" && (
            <>
              <Field label="Brand" required>
                <BrandCombobox brands={brandOptions} value={brand} onChange={setBrand} />
              </Field>
              <Field label="Model" required>
                <input
                  autoFocus={!!brand}
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="e.g. Custom"
                  className={inputCls}
                />
              </Field>
              <Field label="Year">
                <input
                  type="number"
                  value={modelYear}
                  onChange={(e) => setModelYear(parseInt(e.target.value) || new Date().getFullYear())}
                  min={1965}
                  max={2030}
                  className={inputCls}
                />
              </Field>
              {isAuth && (
                <SenditFoundBlock brand={brand} model={model} year={modelYear || null} onPicked={onAdded} />
              )}
              {isAuth && (
                <Field label="Photo">
                  <BoardImagePicker
                    boardId={boardId}
                    userId={activePersonId}
                    value={boardImageUrl}
                    onChange={setBoardImageUrl}
                  />
                </Field>
              )}
            </>
          )}

          {entityType === "org" && (
            <>
              <Field label="Name" required>
                <input
                  autoFocus
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Local Shred Shop"
                  className={inputCls}
                />
              </Field>
              <Field label="Type">
                <select
                  value={orgType}
                  onChange={(e) => setOrgType(e.target.value as OrgType)}
                  className={inputCls}
                >
                  {ORG_TYPES.map((t) => (
                    <option key={t} value={t}>{t.replace("-", " ")}</option>
                  ))}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Founded year">
                  <input
                    type="number"
                    value={foundedYear}
                    onChange={(e) => setFoundedYear(e.target.value)}
                    placeholder="e.g. 1995"
                    min={1900}
                    max={2030}
                    className={inputCls}
                  />
                </Field>
                <Field label="Country">
                  <input
                    type="text"
                    value={orgCountry}
                    onChange={(e) => setOrgCountry(e.target.value)}
                    placeholder="e.g. CA"
                    className={inputCls}
                  />
                </Field>
              </div>
              <Field label="Website">
                <input
                  type="text"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://..."
                  className={inputCls}
                />
              </Field>
              <Field label="Description">
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Brief description of this brand or org…"
                  rows={2}
                  className={cn(inputCls, "resize-none")}
                />
              </Field>
            </>
          )}

          {entityType === "event" && (
            <>
              <Field label="Event name" required>
                <input
                  autoFocus
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Mt. Baker Legendary Banked Slalom"
                  className={inputCls}
                />
              </Field>
              <Field label="Type">
                <select
                  value={eventType}
                  onChange={(e) => setEventType(e.target.value as EventType)}
                  className={inputCls}
                >
                  {EVENT_TYPES.map(({ value, label }) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Year" required>
                  <input
                    type="number"
                    value={eventYear}
                    onChange={(e) => setEventYear(e.target.value)}
                    placeholder="e.g. 2004"
                    min={1950}
                    max={2030}
                    className={inputCls}
                  />
                </Field>
                <Field label="Month">
                  <select
                    value={eventMonth}
                    onChange={(e) => setEventMonth(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">— optional —</option>
                    {MONTHS.map((m, i) => (
                      <option key={i + 1} value={String(i + 1)}>{m}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <button
                type="button"
                onClick={() => setShowExactDates(!showExactDates)}
                className="text-xs text-muted hover:text-foreground transition-colors text-left"
              >
                {showExactDates ? "− Remove specific dates" : "+ Add specific start / end dates"}
              </button>
              {showExactDates && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Start date">
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => {
                        setStartDate(e.target.value)
                        if (!endDate) setEndDate(e.target.value)
                        const d = new Date(e.target.value)
                        if (!isNaN(d.getTime())) {
                          setEventYear(String(d.getUTCFullYear()))
                          setEventMonth(String(d.getUTCMonth() + 1))
                        }
                      }}
                      className={inputCls}
                    />
                  </Field>
                  <Field label="End date">
                    <input
                      type="date"
                      value={endDate}
                      min={startDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className={inputCls}
                    />
                  </Field>
                </div>
              )}

              {/* Place picker */}
              <Field label="Place">
                {eventPlaceId ? (
                  <div className="flex items-center justify-between bg-emerald-950/30 border border-emerald-800/40 rounded-lg px-3 py-2">
                    <span className="text-sm text-foreground">
                      🏔 {allPlaces.find((p) => p.id === eventPlaceId)?.name ?? eventPlaceId}
                    </span>
                    <button onClick={() => setEventPlaceId("")} className="text-xs text-muted hover:text-foreground ml-2">×</button>
                  </div>
                ) : (
                  <div className="relative">
                    <input
                      type="text"
                      value={eventPlaceQuery}
                      onChange={(e) => setEventPlaceQuery(e.target.value)}
                      placeholder="Search places…"
                      className={inputCls}
                    />
                    {eventPlaceQuery.length > 0 && (
                      <div className="absolute z-10 w-full mt-1 bg-surface border border-border-default rounded-lg shadow-xl max-h-36 overflow-y-auto">
                        {allPlaces.filter((p) => p.name.toLowerCase().includes(eventPlaceQuery.toLowerCase())).slice(0, 6).map((p) => (
                          <button key={p.id} onClick={() => { setEventPlaceId(p.id); setEventPlaceQuery("") }}
                            className="w-full text-left px-3 py-2 text-sm text-muted hover:bg-surface-hover hover:text-foreground transition-colors">
                            {p.name}
                          </button>
                        ))}
                        {allPlaces.filter((p) => p.name.toLowerCase().includes(eventPlaceQuery.toLowerCase())).length === 0 && (
                          <div className="px-3 py-2 text-xs text-muted">No places found</div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </Field>

              {/* Series picker */}
              <Field label="Part of a series?">
                {eventSeriesId && !showCreateSeries ? (
                  <div className="flex items-center justify-between bg-blue-950/30 border border-blue-800/40 rounded-lg px-3 py-2">
                    <span className="text-sm text-foreground">
                      📅 {allSeries.find((s) => s.id === eventSeriesId)?.name ?? eventSeriesId}
                    </span>
                    <button onClick={() => setEventSeriesId("")} className="text-xs text-muted hover:text-foreground ml-2">×</button>
                  </div>
                ) : !showCreateSeries ? (
                  <div className="relative">
                    <input
                      type="text"
                      value={eventSeriesQuery}
                      onChange={(e) => setEventSeriesQuery(e.target.value)}
                      placeholder="Search or create a series…"
                      className={inputCls}
                    />
                    {eventSeriesQuery.length > 0 && (
                      <div className="absolute z-10 w-full mt-1 bg-surface border border-border-default rounded-lg shadow-xl max-h-40 overflow-y-auto">
                        {allSeries.filter((s) => s.name.toLowerCase().includes(eventSeriesQuery.toLowerCase())).slice(0, 5).map((s) => (
                          <button key={s.id} onClick={() => { setEventSeriesId(s.id); setEventSeriesQuery("") }}
                            className="w-full text-left px-3 py-2 text-sm text-muted hover:bg-surface-hover hover:text-foreground transition-colors">
                            {s.name}
                            {s.start_year && <span className="text-xs text-muted/60 ml-2">since {s.start_year}</span>}
                          </button>
                        ))}
                        <button
                          onClick={() => { setNewSeriesName(eventSeriesQuery); setShowCreateSeries(true); setEventSeriesQuery("") }}
                          className="w-full text-left px-3 py-2 text-sm text-blue-400 hover:bg-surface-hover transition-colors flex items-center gap-2">
                          <span className="font-bold">+</span> Create &ldquo;{eventSeriesQuery.trim()}&rdquo; as new series
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  /* Inline series creation */
                  <div className="border border-blue-800/40 rounded-lg p-3 bg-blue-950/20 space-y-2">
                    <div className="text-xs font-medium text-blue-300 mb-2">New series</div>
                    <input
                      autoFocus
                      type="text"
                      value={newSeriesName}
                      onChange={(e) => setNewSeriesName(e.target.value)}
                      placeholder="Series name…"
                      className={inputCls}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <select value={newSeriesFreq} onChange={(e) => setNewSeriesFreq(e.target.value as EventSeries["frequency"])} className={inputCls}>
                        <option value="annual">Annual</option>
                        <option value="tour">Tour</option>
                        <option value="irregular">Irregular</option>
                      </select>
                      <input
                        type="number"
                        value={newSeriesStartYear}
                        onChange={(e) => setNewSeriesStartYear(e.target.value)}
                        placeholder="Start year"
                        min={1950} max={2030}
                        className={inputCls}
                      />
                    </div>
                    <button onClick={() => { setShowCreateSeries(false); setNewSeriesName("") }} className="text-xs text-muted hover:text-foreground transition-colors">
                      ← Cancel
                    </button>
                  </div>
                )}
              </Field>
            </>
          )}

          {entityType === "person" && (
            <>
              <Field label="Full name" required>
                <input
                  autoFocus
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Jake Burton"
                  className={inputCls}
                />
              </Field>
              {nameMatches.length > 0 && (
                <div className="rounded-lg border border-amber-700/50 bg-amber-950/20 p-3 space-y-2">
                  <p className="text-xs font-semibold text-amber-300">Someone with this name is already here.</p>
                  <div className="space-y-1.5">
                    {nameMatches.map(({ p, member }) => (
                      <div key={p.id} className="flex items-center justify-between gap-2">
                        <div className="text-xs text-foreground min-w-0">
                          <span className="font-medium">{p.display_name}</span>
                          <span className="text-muted">
                            {" · "}{member ? "member" : "unclaimed"}
                            {p.riding_since ? ` · riding since ${p.riding_since}` : ""}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onAdded(p.id)}
                          className="shrink-0 px-2.5 py-1 rounded-md bg-[#1C1917] text-white text-[11px] font-medium hover:bg-[#292524] transition-colors"
                        >
                          Use this one
                        </button>
                      </div>
                    ))}
                  </div>
                  <p className="text-[11px] text-muted">Adding a second one splits their history in two.</p>
                  <button
                    type="button"
                    onClick={handleSubmit}
                    disabled={submitting}
                    className="text-[11px] text-muted hover:text-foreground underline underline-offset-2 transition-colors disabled:opacity-50"
                  >
                    Add anyway
                  </button>
                </div>
              )}
              <Field label="Riding since">
                <input
                  type="number"
                  value={ridingSince}
                  onChange={(e) => setRidingSince(e.target.value)}
                  placeholder="e.g. 1995"
                  min={1950}
                  max={new Date().getFullYear()}
                  className={inputCls}
                />
              </Field>
              <Field label="Bio">
                <textarea
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Brief note about this rider…"
                  rows={2}
                  className={cn(inputCls, "resize-none")}
                />
              </Field>
            </>
          )}
        </div>

        {/* Author attribution */}
        <div className="mt-4 flex items-center gap-2 px-3 py-2 bg-bg-nav border border-border-default rounded-lg">
          <div className="w-5 h-5 rounded-full bg-[#1C1917] flex items-center justify-center text-[9px] font-bold text-foreground shrink-0">
            {addingAsName[0]}
          </div>
          <span className="text-xs text-muted">
            Adding as <span className="text-muted">{addingAsName}</span>
            <span className="text-muted"> · marked unverified until confirmed</span>
          </span>
        </div>

        {/* Equity microcopy: catalog additions earn contribution tokens that
            count toward the member's share of the equity pool. Static helper
            (the modal closes on add, so there is no post-success surface); no
            change to the add behavior. */}
        <p className="mt-3 text-[11px] text-muted leading-relaxed">
          Adding to the catalog earns contribution tokens toward your share of the equity pool.
        </p>

        {/* Actions */}
        <div className="flex gap-3 mt-4">
          <button
            onClick={onClose}
            disabled={submitting}
            className="flex-1 px-4 py-2.5 rounded-lg text-sm text-muted hover:text-foreground border border-border-default hover:border-border-default transition-all disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={!canSubmit() || submitting || namesakeBlocking}
            className={cn(
              "flex-1 px-4 py-2.5 rounded-lg text-sm font-medium transition-all",
              canSubmit() && !submitting && !namesakeBlocking
                ? "bg-[#1C1917] text-white hover:bg-[#292524]"
                : "bg-surface-active text-muted cursor-not-allowed"
            )}
          >
            {submitting ? "Adding…" : "Add to graph"}
          </button>
        </div>
      </div>
    </div>
  )
}

const inputCls =
  "w-full bg-background border border-border-default rounded-lg px-3 py-2.5 text-sm text-foreground placeholder-zinc-600 focus:outline-none focus:border-blue-500"

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs text-muted mb-1.5">
        {label}{required && <span className="text-blue-500 ml-0.5">*</span>}
      </label>
      {children}
    </div>
  )
}

// Brand picker: select from existing brands rather than free text, so board
// brands stay consistent (no "Burton" / "burton " / "Burtin" drift). Typing
// filters the known list; if nothing matches, an explicit escape hatch lets the
// member use the typed value as a new brand (boards store brand as text, so a
// brand with no org row is allowed — the dedicated "Add a brand" flow creates
// the org). Mirrors the inline series picker pattern in this modal.
function BrandCombobox({ brands, value, onChange }: { brands: string[]; value: string; onChange: (v: string) => void }) {
  const [query, setQuery] = useState("")
  const q = query.trim().toLowerCase()
  const matches = q ? brands.filter((b) => b.toLowerCase().includes(q)).slice(0, 8) : []
  const hasExact = brands.some((b) => b.toLowerCase() === q)

  if (value) {
    return (
      <div className="flex items-center justify-between bg-surface-hover border border-border-default rounded-lg px-3 py-2.5">
        <span className="text-sm text-foreground truncate">{value}</span>
        <button
          type="button"
          onClick={() => { onChange(""); setQuery("") }}
          className="text-xs text-muted hover:text-foreground ml-2 shrink-0"
        >
          Change
        </button>
      </div>
    )
  }

  return (
    <div className="relative">
      <input
        autoFocus
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search brands…"
        className={inputCls}
      />
      {query.trim().length > 0 && (
        <div className="absolute z-10 w-full mt-1 bg-surface border border-border-default rounded-lg shadow-xl max-h-44 overflow-y-auto">
          {matches.map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => { onChange(b); setQuery("") }}
              className="w-full text-left px-3 py-2 text-sm text-muted hover:bg-surface-hover hover:text-foreground transition-colors"
            >
              {b}
            </button>
          ))}
          {!hasExact && (
            <button
              type="button"
              onClick={() => { onChange(query.trim()); setQuery("") }}
              className="w-full text-left px-3 py-2 text-sm text-accent-strong hover:bg-surface-hover transition-colors flex items-center gap-2"
            >
              <span className="font-bold">+</span> Use &ldquo;{query.trim()}&rdquo; as a new brand
            </button>
          )}
        </div>
      )}
    </div>
  )
}

// Optional board cover at creation time. File uploads go straight to the
// board-images bucket; pasted URLs are archived server-side so they never
// expire. Either way the result is a permanent Storage URL stored in
// boards.image_url. Authenticated-only (storage insert requires auth).
function BoardImagePicker({ boardId, userId, value, onChange }: {
  boardId: string
  userId: string | null
  value: string
  onChange: (url: string) => void
}) {
  const [uploading, setUploading] = useState(false)
  const [savingUrl, setSavingUrl] = useState(false)
  const [urlInput, setUrlInput] = useState("")
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 10 * 1024 * 1024) { setError("File too large — max 10 MB"); return }
    if (!file.type.startsWith("image/")) { setError("Please select an image file"); return }
    setUploading(true); setError(null)
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "jpg"
      const path = `boards/${boardId}/${userId}-${Date.now()}.${ext}`
      const { data, error: upErr } = await supabase.storage
        .from("board-images")
        .upload(path, file, { contentType: file.type, upsert: false })
      if (upErr || !data) throw new Error(upErr?.message ?? "Upload failed")
      const { data: { publicUrl } } = supabase.storage.from("board-images").getPublicUrl(data.path)
      onChange(publicUrl)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed")
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ""
    }
  }

  async function handleUrl() {
    if (!urlInput.trim() || savingUrl) return
    setSavingUrl(true); setError(null)
    try {
      const res = await fetch("/api/boards/archive-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: urlInput.trim(), board_id: boardId }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? "Could not save image")
      onChange(json.url)
      setUrlInput("")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save image")
    } finally {
      setSavingUrl(false)
    }
  }

  if (value) {
    return (
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={value} alt="" className="w-14 h-14 rounded-lg object-cover border border-border-default bg-surface-hover shrink-0" />
        <button type="button" onClick={() => onChange("")} className="text-xs text-muted hover:text-red-400 transition-colors">
          Remove photo
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={handleFile} />
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        disabled={uploading || savingUrl}
        className="flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-border-default text-xs text-muted hover:text-foreground hover:border-blue-500 disabled:opacity-50 transition-colors w-full justify-center"
      >
        {uploading ? <span className="animate-pulse">Uploading…</span> : <>Upload a photo from your device</>}
      </button>
      <div className="flex items-center gap-2 text-[10px] text-muted">
        <div className="flex-1 h-px bg-border-default" />
        <span>or paste an image URL</span>
        <div className="flex-1 h-px bg-border-default" />
      </div>
      <div className="flex gap-2">
        <input
          type="url"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleUrl() } }}
          placeholder="https://…"
          className={inputCls}
        />
        <button
          type="button"
          onClick={handleUrl}
          disabled={savingUrl || uploading || !urlInput.trim()}
          className="px-3 py-2 rounded-lg bg-[#1C1917] text-white text-xs font-medium hover:bg-[#292524] disabled:opacity-50 transition-colors shrink-0"
        >
          {savingUrl ? "Saving…" : "Add"}
        </button>
      </div>
      <p className="text-[11px] text-muted">Optional — helps the community recognize the board.</p>
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  )
}
