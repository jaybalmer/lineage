"use client"

// Story Guide session (brief T5 to T8): mic check, the live voice session, the
// split screen (constellation left, path right, conversation strip below), the
// cap and cost line, and resume. Draft state is component-local (draftReducer
// mirrored in a ref), never the persisted store. Nothing here writes to a live
// table: items go to /api/story-guide/items only (D4).

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import ArchiveConstellation from "@/components/fnrad/archive-constellation"
import { useLineageStore } from "@/store/lineage-store"
import { trackEvent } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { draftToGraphIndex } from "@/lib/story-guide/graph"
import { findCandidates, matchedName, searchBoards, similarity } from "@/lib/story-guide/match"
import { seasonOf, type TrayBoard } from "@/lib/story-guide/boards"
import { rememberSenditRecord, senditLookup, senditPick } from "@/lib/use-sendit"
import { SENDIT_CREDIT, isSenditImage, type SenditBoard } from "@/lib/senditdb-shared"
import { senditTray, type TrayOption } from "@/lib/story-guide/sendit-tray"
import { draftReducer, initialDraft, resolveId, type DraftAction, type DraftState } from "@/lib/story-guide/reducer"
import { RealtimeVoice, usageDelta, type ToolCall } from "@/lib/story-guide/realtime"
import { CHECK_IN_NOTE, QUIET_NOTES, QUIET_AFTER_MS, WRAP_UP_NOTE, openSubjectOpening, openingInstruction } from "@/lib/story-guide/prompt"
import { findGaps, gapQuestions } from "@/lib/story-guide/gaps"
import { editableFields, hasChange, historyGapQuestions, mergeHistory, refuseEdit } from "@/lib/story-guide/history"
import { cleanItemName, findDuplicate, groupKey, isEntityKind, keepRank, splitRelationship } from "@/lib/story-guide/dedupe"
import {
  CHECK_IN_AT_SECONDS, ITEM_KINDS, MATCH_TYPES, SESSION_TARGET_SECONDS, UNEXTENDED_WRAP_AT_SECONDS, WRAP_UP_AT_SECONDS,
  emptyUsage, estimateCostUsd, phase2Defaults,
  type DraftItem, type GuideUsage, type ItemKind, type ItemPatch, type MatchType, type TranscriptLine,
} from "@/lib/story-guide/types"
import { DEFAULT_SECTION_LABELS, SECTION_KEYS, SessionPath, approvable, colorOf, type SectionKey } from "./session-path"
import { StoryMedia, hasMedia } from "./story-media"
import { CoverTile, EPISODE_TOPIC, EpisodeTitle, SlimHeader, type SourceCounts } from "./episode-header"
import { EpisodeSources, SourcesStrip, profileSummary } from "./episode-sources"
import { useTheme } from "@/lib/theme"
import Link from "next/link"
import { FeedbackTextLink } from "@/components/ui/feedback-button"
import { APPROVE_HINT_KEY, EDIT_HINT_KEY, INTRO_SEEN_KEY, IntroCards, readFlag, setFlag } from "./intro-cards"
import type { ArchiveMention } from "@/lib/story-guide/server"

type Phase = "loading" | "ready" | "miccheck" | "connecting" | "live" | "ending" | "ended" | "error"
type EndSummary = { seconds: number; counts: Record<string, number>; total: number; undated: number; cost: number; changes: number }

const PULSE_MS = 2600

/** A four-digit year spoken into a name ("Westbeach Classic (1990)"). The
 *  guide is told to use start_year, but this catches the slip. */
const yearFromName = (name: string | undefined): number | null => {
  const m = name?.match(/\b(19[6-9]\d|20[0-4]\d)\b/)
  return m ? Number(m[1]) : null
}

function useDraft() {
  const ref = useRef<DraftState>(initialDraft)
  const [state, setState] = useState<DraftState>(initialDraft)
  const dispatch = useCallback((a: DraftAction) => {
    ref.current = draftReducer(ref.current, a)
    setState(ref.current)
  }, [])
  return { state, ref, dispatch }
}

/** Connections filter chips (D13): node type index, as in KIND_INDEX in graph.ts.
 *  Stories show under All only. */
type NodeFilter = "all" | 0 | 1 | 2 | 3 | 4
const FILTER_CHIPS: { value: Exclude<NodeFilter, "all">; label: string; kind: ItemKind }[] = [
  { value: 0, label: "People", kind: "person" },
  { value: 1, label: "Places", kind: "place" },
  { value: 2, label: "Brands", kind: "org" },
  { value: 3, label: "Events", kind: "event" },
  { value: 4, label: "Boards", kind: "board" },
]
/** The Timeline section an item kind sits in. */
const sectionOf = (k: ItemKind): SectionKey => (k === "now" ? "story" : k)

const fmtClock = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s % 60)).padStart(2, "0")}`

// Send It DB in the board tray (Part C): how long show_boards waits for a lookup.
const SENDIT_TRAY_WAIT_MS = 2500

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))])
}

export function StoryGuideSession({ me, canTest = false }: { me: { id: string; name: string }; canTest?: boolean }) {
  const { catalog, catalogLoaded, addSavedBoard, awardFeedback } = useLineageStore()
  const { theme } = useTheme()
  // Piece E: intro cards (first time on each browser, D5) and two one-time hints.
  const [introOpen, setIntroOpen] = useState(false)
  const [editHintDone, setEditHintDone] = useState(true)
  const [approveHintDone, setApproveHintDone] = useState(true)
  useEffect(() => {
    trackEvent("content", "story_guide_viewed", {})
    // Read once on mount: localStorage is not there during the server render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!readFlag(INTRO_SEEN_KEY)) setIntroOpen(true)
    setEditHintDone(readFlag(EDIT_HINT_KEY))
    setApproveHintDone(readFlag(APPROVE_HINT_KEY))
  }, [])
  const markEdited = useCallback(() => {
    setFlag(EDIT_HINT_KEY)
    setEditHintDone(true)
  }, [])
  const openIntro = useCallback(() => setIntroOpen(true), [])
  const catalogRef = useRef(catalog)
  useEffect(() => {
    catalogRef.current = catalog
  }, [catalog])

  const { state: draft, ref: draftRef, dispatch } = useDraft()
  const [phase, setPhase] = useState<Phase>("loading")
  /** Test mode (editors): the subject of an any-topic episode, or null. */
  const testRef = useRef<string | null>(null)
  const [testSubject, setTestSubject] = useState<string | null>(null)
  /** Test mode: path sections renamed to fit the subject (by the guide or on screen). */
  const [sectionLabels, setSectionLabels] = useState<Partial<Record<SectionKey, string>>>({})
  const [error, setError] = useState<string | null>(null)
  const [remaining, setRemaining] = useState<number>(0)
  const [level, setLevel] = useState(0)
  const [heard, setHeard] = useState(false)
  const [paused, setPaused] = useState(false)
  const [speaking, setSpeaking] = useState<"user" | "guide" | null>(null)
  const [guideLine, setGuideLine] = useState("")
  const [caption, setCaption] = useState("")
  const [elapsed, setElapsed] = useState(0)
  const [selectedItem, setSelectedItem] = useState<string | null>(null)
  const [summary, setSummary] = useState<EndSummary | null>(null)
  const [mobile, setMobile] = useState(false)
  const [pulseClock, setPulseClock] = useState(0)
  const [capSeconds, setCapSeconds] = useState(0)
  const [extended, setExtended] = useState(false)
  const [typed, setTyped] = useState("")
  // The board tray (Phase 2): catalog boards for one board item, picked by voice or tap.
  const [tray, setTray] = useState<{ itemId: string; options: TrayOption[] } | null>(null)
  const trayRef = useRef<{ itemId: string; options: TrayOption[] } | null>(null)
  // Send It DB Part C (C4): after a pick, one more tap-only step for the graphic.
  const [colourway, setColourway] = useState<{ itemId: string; record: SenditBoard } | null>(null)
  const [mentions, setMentions] = useState<ArchiveMention[]>([])
  const [archiveTotal, setArchiveTotal] = useState(0)
  /** Connections type filter (D13) and collapsed Timeline sections (D14), for this page view only. */
  const [filter, setFilter] = useState<NodeFilter>("all")
  const [collapsed, setCollapsed] = useState<Set<SectionKey>>(() => new Set())
  const [endedSession, setEndedSession] = useState<string | null>(null)

  const voiceRef = useRef<RealtimeVoice | null>(null)
  const sessionIdRef = useRef<string | null>(null)
  const startedAtRef = useRef(0)
  const capRef = useRef(0)
  const usageRef = useRef<GuideUsage>(emptyUsage())
  const transcriptRef = useRef<TranscriptLine[]>([])
  const persistRef = useRef<Promise<unknown>>(Promise.resolve())
  const endingRef = useRef(false)
  const finishedRef = useRef(false)
  const wrapSentRef = useRef(false)
  const checkInSentRef = useRef(false)
  const extendedRef = useRef(false)
  const heardMsRef = useRef(0)
  const endFallbackRef = useRef<number | null>(null)
  // Silence nudges: when nobody has spoken for a while, prompt the guide to ask
  // an easy, specific question (at most twice per stretch of quiet).
  const lastActivityRef = useRef(0)
  const nudgesRef = useRef(0)
  const speakingRef = useRef<"user" | "guide" | null>(null)
  /** True from the guide's first word until its audio has finished playing. */
  const guideAudioRef = useRef(false)
  // The pause after the guest stops talking (Jay, Dec 4): "pause" once their
  // mic goes quiet mid-turn, "thinking" once the turn has ended and a reply is
  // on its way, cleared when the guide's audio starts or they talk again.
  const [waiting, setWaiting] = useState<null | "pause" | "thinking">(null)
  const waitingRef = useRef<null | "pause" | "thinking">(null)
  const quietMsRef = useRef(0)
  const thinkingTimerRef = useRef<number | null>(null)
  const setWait = useCallback((w: null | "pause" | "thinking") => {
    if (waitingRef.current === w) return
    waitingRef.current = w
    setWaiting(w)
    if (thinkingTimerRef.current) window.clearTimeout(thinkingTimerRef.current)
    thinkingTimerRef.current = null
    // Never leave the cue up if no reply comes (a muted guide, a dropped turn).
    if (w === "thinking") thinkingTimerRef.current = window.setTimeout(() => setWait(null), 15000)
  }, [])
  const pausedRef = useRef(false)

  // ── initial load: existing draft and time left today ──────────────────────
  useEffect(() => {
    let alive = true
    fetch("/api/story-guide/session")
      .then((r) => r.json())
      .then((d: { items?: DraftItem[]; history?: DraftItem[]; remaining_seconds?: number; mentions?: ArchiveMention[]; archive_total?: number; error?: string }) => {
        if (!alive) return
        if (d.error) {
          setError(d.error)
          setPhase("error")
          return
        }
        // Part B: their live timeline first, then the draft, edits laid over the
        // live items they change. Same merge as the server, so handles line up.
        dispatch({ type: "load", items: mergeHistory(d.history ?? [], d.items ?? []) })
        setMentions(d.mentions ?? [])
        setArchiveTotal(d.archive_total ?? d.mentions?.length ?? 0)
        setRemaining(d.remaining_seconds ?? 0)
        setPhase("ready")
      })
      .catch(() => {
        if (alive) {
          setError("Could not load your Story Guide draft.")
          setPhase("error")
        }
      })
    return () => {
      alive = false
    }
  }, [dispatch])

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)")
    const set = () => setMobile(mq.matches)
    set()
    mq.addEventListener("change", set)
    return () => mq.removeEventListener("change", set)
  }, [])

  // Pulse: a newly touched item stays lit for a moment, then the view returns to the whole sky.
  // pulseClock only moves forward when a pulse expires, so a fresh touch
  // (touchedAt later than the clock) reads as lit until its timer fires.
  useEffect(() => {
    if (!draft.touched) return
    const t = window.setTimeout(() => setPulseClock(Date.now()), PULSE_MS)
    return () => window.clearTimeout(t)
  }, [draft.touched, draft.touchedAt])
  const pulseOn = Boolean(draft.touched) && pulseClock < draft.touchedAt + PULSE_MS

  // ── persistence (serialised, so a PATCH never beats its POST) ─────────────
  const persist = useCallback((method: "POST" | "PATCH", body: Record<string, unknown>) => {
    persistRef.current = persistRef.current.then(() =>
      fetch("/api/story-guide/items", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
        .then(async (r) => {
          if (!r.ok) console.warn("[story-guide] item save failed", r.status, await r.text().catch(() => ""))
        })
        .catch((e) => console.warn("[story-guide] item save failed", e))
    )
  }, [])

  // ── shared item edits: used by the guide's tools and by the cards ─────────
  const toPatch = useCallback((args: Record<string, unknown>): ItemPatch => {
    const p: ItemPatch = {}
    const s = draftRef.current
    if (typeof args.kind === "string" && (ITEM_KINDS as readonly string[]).includes(args.kind)) p.kind = args.kind as ItemKind
    if (typeof args.name === "string" && args.name.trim()) p.name = args.name.trim()
    if ("start_year" in args) p.start_year = typeof args.start_year === "number" ? Math.round(args.start_year) : null
    if ("end_year" in args) p.end_year = typeof args.end_year === "number" ? Math.round(args.end_year) : null
    if (typeof args.approximate === "boolean") p.approximate = args.approximate
    if (typeof args.predicate === "string") p.predicate = args.predicate
    if (typeof args.body === "string") p.body = args.body
    if (typeof args.match_confirmed === "boolean") p.match_confirmed = args.match_confirmed
    if (Array.isArray(args.links)) p.links = args.links.map((l) => resolveId(s, l)).filter((x): x is string => Boolean(x))
    if ("matched_id" in args) {
      const type = (MATCH_TYPES as readonly string[]).includes(args.matched_type as string) ? (args.matched_type as MatchType) : null
      const id = typeof args.matched_id === "string" ? args.matched_id : null
      // Only accept a match that really is in the catalog (D12: never invent one).
      if (type && id && matchedName(catalogRef.current, type, id)) {
        p.matched_type = type
        p.matched_id = id
      } else {
        p.matched_type = null
        p.matched_id = null
        p.match_confirmed = false
      }
    }
    return p
  }, [draftRef])

  const addItem = useCallback((args: Record<string, unknown>): (DraftItem & { inferred: boolean }) | null => {
    const sid = sessionIdRef.current
    const patch = toPatch(args)
    if (!sid || !patch.kind || !patch.name) return null
    // A year spoken into the name is kept (start_year), then asides like
    // "(sponsor)" or "(1991, Whistler Blackcomb)" come off the name.
    if (!patch.start_year) {
      const y = yearFromName(patch.name)
      if (y) {
        patch.start_year = y
        patch.approximate = patch.approximate ?? true
      }
    }
    patch.name = cleanItemName(patch.name, patch.kind)
    // A match must be the same kind of thing (an event matched to a place is a slip).
    if (patch.matched_type && (MATCH_TYPES as readonly string[]).includes(patch.kind) && patch.matched_type !== patch.kind) {
      patch.matched_type = null
      patch.matched_id = null
      patch.match_confirmed = false
    }
    let inferred = false
    // Still no year: borrow the earliest year of anything dated it links to
    // (a story about the 1987 North Americans is about 1987).
    if (!patch.start_year && patch.links?.length) {
      const ys = draftRef.current.items
        .filter((i) => patch.links!.includes(i.id) && i.status !== "removed" && i.start_year)
        .map((i) => i.start_year!)
      if (ys.length) {
        patch.start_year = Math.min(...ys)
        patch.approximate = true
        inferred = true
      }
    }
    const item: DraftItem = {
      id: crypto.randomUUID(),
      session_id: sid,
      kind: patch.kind,
      name: patch.name,
      matched_type: patch.matched_type ?? null,
      matched_id: patch.matched_id ?? null,
      match_confirmed: Boolean(patch.matched_id && patch.match_confirmed),
      predicate: patch.predicate ?? null,
      start_year: patch.start_year ?? null,
      end_year: patch.end_year ?? null,
      approximate: patch.approximate ?? true,
      body: patch.body ?? null,
      links: patch.links ?? [],
      status: "draft",
      created_at: new Date().toISOString(),
      ...phase2Defaults(),
    }
    dispatch({ type: "add", item })
    persist("POST", { ...item })
    return { ...item, inferred }
  }, [dispatch, persist, toPatch, draftRef])

  /**
   * A change to a live item (Part B, B4): written as an edit row in the draft
   * (edit_of = its live ref) and shown on the live item, never a new entry.
   * Review PATCHes the live row on approve. Returns why it was refused, or null.
   */
  const editLive = useCallback((id: string, patch: ItemPatch): string | null => {
    const h = draftRef.current.items.find((i) => i.id === id)
    if (!h?.live) return "Not a timeline item."
    const diff: ItemPatch = {}
    for (const [k, v] of Object.entries(patch) as [keyof ItemPatch, unknown][]) {
      if ((h[k as keyof DraftItem] ?? null) !== (v ?? null)) (diff as Record<string, unknown>)[k] = v
    }
    if (!Object.keys(diff).length) return null
    const why = refuseEdit(h, Object.keys(diff))
    if (why) return why
    const next = { ...h, ...diff }
    const row = {
      kind: next.kind, name: next.name, matched_type: next.matched_type, matched_id: next.matched_id, match_confirmed: next.match_confirmed,
      predicate: next.predicate, start_year: next.start_year, end_year: next.end_year, approximate: next.approximate, body: next.body,
      approved: next.approved ?? null,
    }
    if (h.live.edit_id) {
      persist("PATCH", { id: h.live.edit_id, ...row })
      dispatch({ type: "update", id, patch: diff })
      return null
    }
    const sid = sessionIdRef.current ?? draftRef.current.items.find((i) => i.session_id)?.session_id
    if (!sid) return "Start a session to make changes to your timeline here."
    const editId = crypto.randomUUID()
    persist("POST", { id: editId, session_id: sid, ...row, links: [], status: "draft", edit_of: h.live.ref, visibility: h.visibility, on_timeline: h.on_timeline })
    dispatch({ type: "update", id, patch: { ...diff, live: { ...h.live, edit_id: editId } } })
    return null
  }, [dispatch, persist, draftRef])

  const updateItem = useCallback((id: string, patch: ItemPatch): string | null => {
    if (draftRef.current.items.find((i) => i.id === id)?.status === "live") return editLive(id, patch)
    dispatch({ type: "update", id, patch })
    persist("PATCH", { id, ...patch })
    return null
  }, [dispatch, persist, draftRef, editLive])

  /**
   * add_item with the duplicate guard (Jay, Dec 4): if the thing is already on
   * screen (same catalog match, or a near-identical name in any entity kind),
   * nothing new is added. What the new mention adds (a year, a match, links)
   * goes onto the existing item, and the guide gets its handle back.
   */
  const addOrLink = useCallback((args: Record<string, unknown>): Record<string, unknown> => {
    const s = draftRef.current
    const kind = typeof args.kind === "string" ? args.kind : ""
    const rawName = typeof args.name === "string" ? args.name : ""
    if (kind && rawName && isEntityKind(kind)) {
      const probe = toPatch({ ...args, name: cleanItemName(rawName, kind) })
      const start = probe.start_year ?? yearFromName(rawName)
      const dup = findDuplicate(
        s.items,
        { kind: kind as ItemKind, name: probe.name ?? rawName, matched_type: probe.matched_type ?? null, matched_id: probe.matched_id ?? null, start_year: start ?? null },
        similarity,
      )
      if (dup) {
        const extra: ItemPatch = {}
        if (start && !dup.start_year) {
          extra.start_year = start
          extra.approximate = probe.approximate ?? true
        }
        if (probe.end_year && !dup.end_year) extra.end_year = probe.end_year
        if (dup.status === "draft") {
          if (probe.matched_id && !dup.matched_id) {
            extra.matched_type = probe.matched_type
            extra.matched_id = probe.matched_id
            extra.match_confirmed = probe.match_confirmed ?? false
          }
          const links = [...new Set([...dup.links, ...(probe.links ?? [])])].filter((l) => l !== dup.id)
          if (links.length !== dup.links.length) extra.links = links
        }
        if (Object.keys(extra).length && dup.status !== "saved") updateItem(dup.id, extra)
        else dispatch({ type: "touch", id: dup.id })
        return {
          handle: s.handleOf[dup.id],
          already_there: true,
          name: dup.name,
          note: `Already on screen as ${s.handleOf[dup.id]} ("${dup.name}"), so nothing new was added. Use that handle; link stories to it. Do not add it again.`,
        }
      }
    }
    const it = addItem(args)
    if (!it) return { error: "kind and name required" }
    return {
      handle: draftRef.current.handleOf[it.id],
      needs_year: !it.start_year,
      ...(it.inferred ? { year_inferred: it.start_year, note: "Year borrowed from what it links to. Only check it if it sounds wrong." } : {}),
      matched: Boolean(it.matched_id),
    }
  }, [addItem, dispatch, draftRef, toPatch, updateItem])

  /**
   * Link the tray's board item to option n (1-based); 0 closes it unmatched.
   * A Send It DB season Linestry lacks (C3) is found or created on the server
   * first. When the record has colourways, a tap-only step follows (C4).
   */
  const pickBoard = useCallback(async (n: number): Promise<{ ok: boolean; picked?: string; model_year?: number; note: string }> => {
    const t = trayRef.current
    trayRef.current = null
    setTray(null)
    setColourway(null)
    if (!t) return { ok: false, note: "The board tray is not open." }
    const b = n > 0 ? t.options[n - 1] : undefined
    if (!b) return { ok: true, note: "Left the board unmatched; it is noted as a catalog gap." }
    let boardId = b.id
    if (b.fromSendit && b.sendit) {
      const res = await senditPick(b.sendit.id)
      if (!res.ok) return { ok: false, note: "That season could not be added just now. Leave the board unmatched; it is noted as a catalog gap." }
      addSavedBoard(res.board)
      catalogRef.current = { ...catalogRef.current, boards: [...catalogRef.current.boards.filter((x) => x.id !== res.board.id), res.board] }
      if (res.created) awardFeedback(res.tokens_awarded)
      boardId = res.board.id
    }
    updateItem(t.itemId, {
      matched_type: "board", matched_id: boardId, match_confirmed: true,
      senditdb_id: b.sendit?.id ?? null, senditdb_variant_key: null,
    })
    const graphics = !!b.sendit && b.sendit.variants.length > 0
    if (b.sendit) rememberSenditRecord(b.sendit)
    if (graphics) setColourway({ itemId: t.itemId, record: b.sendit! })
    return {
      ok: true,
      picked: `${b.brand} ${b.model}, ${seasonOf(b.model_year)}`,
      model_year: b.model_year,
      note: "Linked. The model year is not applied to anything. You may offer it as an anchor for nearby undated items, and ask first."
        + (graphics ? " They can tap a graphic on screen, or skip it. Do not read graphics out or ask them to describe one." : ""),
    }
  }, [updateItem, addSavedBoard, awardFeedback])

  /** C4: the graphic tapped on screen (null is "Not sure"). Tap only, never voiced. */
  const pickColourway = useCallback((key: string | null) => {
    const c = colourway
    setColourway(null)
    if (!c) return
    if (key) updateItem(c.itemId, { senditdb_variant_key: key })
    voiceRef.current?.note(key ? "They tapped a graphic on screen for that board. Do not mention it." : "They skipped the graphic for that board.")
  }, [colourway, updateItem])

  // ── the guide's tools (T4) ────────────────────────────────────────────────
  const finishRef = useRef<() => void>(() => {})

  const onToolCall = useCallback(async (call: ToolCall): Promise<unknown> => {
    let args: Record<string, unknown> = {}
    try {
      args = JSON.parse(call.arguments || "{}")
    } catch {
      return { error: "Arguments were not valid JSON" }
    }
    const s = draftRef.current
    switch (call.name) {
      case "find_entity": {
        const type = (MATCH_TYPES as readonly string[]).includes(args.type as string) ? (args.type as MatchType) : null
        if (!type || typeof args.name !== "string") return { error: "type and name required" }
        const c = findCandidates(catalogRef.current, type, args.name)
        const strong = c.filter((x) => x.score >= 0.85)
        const query = args.name
        const inDraft = s.items
          .filter((i) => i.status !== "removed" && (i.kind === type || i.matched_type === type))
          .filter((i) => similarity(query, i.name) >= 0.8 || (i.matched_id && c.some((x) => x.id === i.matched_id && x.score >= 0.85)))
          .map((i) => ({ handle: s.handleOf[i.id], name: i.name, start_year: i.start_year, ...(i.status === "live" ? { on_timeline: true } : {}) }))
        return {
          in_draft: inDraft,
          candidates: c.map(({ id, name, detail }) => ({ id, name, detail })),
          advice: !c.length
            ? "No catalog match. Add it unmatched."
            : strong.length > 1 || (c.length > 1 && c[0].score - c[1].score < 0.1)
              ? "More than one could fit. Ask which one before matching."
              : c[0].score >= 0.85
                ? "One clear match."
                : "Weak match. Confirm with the person before using it.",
          ...(inDraft.length ? { note: "Already in the draft or on their timeline: update or link to that handle instead of adding a duplicate, unless this is a different year of the same event." } : {}),
        }
      }
      case "add_item": {
        // "Rode with John Stewart and Hernan Kahs" is a relationship: each
        // person goes in on their own, with rode_with.
        const names = args.kind === "person" && typeof args.name === "string" ? splitRelationship(args.name) : null
        if (names) {
          const people = names.map((n) => ({ name: n, ...addOrLink({ ...args, name: n, predicate: args.predicate ?? "rode_with" }) }))
          return { people, note: "That was a relationship, so each person was recorded on their own (rode_with). Use these handles. Never name an item 'Rode with ...'." }
        }
        return addOrLink(args)
      }
      case "update_item": {
        const id = resolveId(s, args.id)
        if (!id) return { error: `No item ${String(args.id)}` }
        if (s.items.find((i) => i.id === id)?.status === "saved") return { error: "That item is already saved to their timeline. Changes to it are made on their timeline, not here. Add a new item if this is something different." }
        const { id: _drop, ...rest } = args
        void _drop
        const patch = toPatch(rest)
        const current = s.items.find((i) => i.id === id)
        if (current?.status === "live") {
          const why = editLive(id, patch)
          return why ? { error: why } : { ok: true, handle: s.handleOf[id], note: "Recorded as a change to their timeline. They approve it at review. Read the change back in a few words." }
        }
        const kind = patch.kind ?? current?.kind
        if (patch.matched_type && kind && (MATCH_TYPES as readonly string[]).includes(kind) && patch.matched_type !== kind) {
          patch.matched_type = null
          patch.matched_id = null
          patch.match_confirmed = false
        }
        if (patch.name && !("start_year" in rest) && !current?.start_year) {
          const y = yearFromName(patch.name)
          if (y) patch.start_year = y
        }
        updateItem(id, patch)
        return { ok: true, handle: s.handleOf[id] }
      }
      case "remove_item": {
        const id = resolveId(s, args.id)
        if (!id) return { error: `No item ${String(args.id)}` }
        if (s.items.find((i) => i.id === id)?.status === "saved") return { error: "That item is already saved to their timeline. Changes to it are made on their timeline, not here. Add a new item if this is something different." }
        const target = s.items.find((i) => i.id === id)
        if (target?.status === "live") {
          return {
            error: target.live?.source === "self"
              ? "That is on their timeline. Removing it happens on their timeline, not here."
              : target.live?.source === "tag"
                ? "Someone else added that. If it is wrong, accept it and move on: they can decline it in their tags inbox."
                : "That is an archive mention. If it is wrong, accept it and move on: they can press Not me on the episode page.",
          }
        }
        updateItem(id, { status: "removed" })
        return { ok: true }
      }
      case "rename_section": {
        const key = String(args.section ?? "") as SectionKey
        const label = String(args.label ?? "").replace(/\s+/g, " ").trim().slice(0, 40)
        if (!testRef.current || !(key in DEFAULT_SECTION_LABELS) || !label) return { error: "Unknown section or empty name" }
        setSectionLabels((m) => ({ ...m, [key]: label }))
        return { ok: true, section: key, label }
      }
      case "list_gaps": {
        const live = s.items.filter((i) => i.status !== "removed")
        if (testRef.current) {
          const undated = live.filter((i) => !i.start_year && i.kind !== "now")
          return {
            ask_next: [
              ...undated.slice(0, 6).map((i) => `roughly what year for ${i.name}`),
              ...(live.some((i) => i.kind === "story") ? [] : ["one full story, in their own words"]),
            ],
            undated: undated.map((i) => ({ handle: s.handleOf[i.id], name: i.name, kind: i.kind })),
          }
        }
        const gaps = findGaps(live, new Date().getFullYear())
        return {
          ask_next: [...gapQuestions(gaps, 6), ...historyGapQuestions(live, 3)],
          quiet_years: gaps.quietYears,
          missing_kinds: gaps.missingKinds,
          undated: live.filter((i) => !i.start_year && !(i.status === "live" && !editableFields(i).has("start_year"))).map((i) => ({ handle: s.handleOf[i.id], name: i.name, kind: i.kind })),
          to_confirm: live.filter((i) => i.status === "live" && i.live?.source === "tag" && !i.match_confirmed).map((i) => ({ handle: s.handleOf[i.id], name: i.name, predicate: i.predicate })),
          unconfirmed: live.filter((i) => i.matched_id && !i.match_confirmed).map((i) => ({ handle: s.handleOf[i.id], name: i.name })),
          unmatched: live.filter((i) => i.status !== "live" && !i.matched_id && i.kind !== "story" && i.kind !== "now").map((i) => ({ handle: s.handleOf[i.id], name: i.name })),
        }
      }
      case "list_items": {
        return {
          items: s.items
            .filter((i) => i.status !== "removed")
            .map((i) => ({
              handle: s.handleOf[i.id], kind: i.kind, name: i.name, start_year: i.start_year, end_year: i.end_year, matched: Boolean(i.matched_id),
              ...(i.status === "live" ? { on_timeline: i.live?.source === "self", from: i.live?.source, confirmed: i.match_confirmed, change_waiting: hasChange(i) } : {}),
            })),
        }
      }
      case "show_boards": {
        const id = resolveId(s, args.item)
        const target = id ? s.items.find((i) => i.id === id) : undefined
        if (!target || target.kind !== "board") return { error: "item must be the handle of a board item; add the board first" }
        if (target.status === "live") return { error: "That board is already on their timeline, matched. No tray needed." }
        const around = typeof args.around_year === "number" ? args.around_year : target.start_year
        const brand = String(args.brand ?? ""), model = String(args.model ?? "")
        const own = searchBoards(catalogRef.current.boards, brand, model, around)
        // C2, C3: pictures and missing seasons from Send It DB. One call, no
        // season (it answers every season as exact); unavailable or slow means
        // today's tray exactly (C6).
        const found = await withTimeout(senditLookup(brand, model), SENDIT_TRAY_WAIT_MS)
        const options = senditTray(own, found?.unavailable ? [] : found?.matches ?? [], around)
        if (!options.length) {
          return { options: [], note: "No catalog board matches. Keep the board item unmatched; it will be noted as a catalog gap. Do not ask them to spell it." }
        }
        trayRef.current = { itemId: target.id, options }
        setTray(trayRef.current)
        return { options: options.map((b, k) => ({ option: k + 1, label: `${b.brand} ${b.model}, ${seasonOf(b.model_year)}` })) }
      }
      case "pick_board": {
        return await pickBoard(typeof args.option === "number" ? args.option : 0)
      }
      case "extend_session": {
        if (capRef.current <= SESSION_TARGET_SECONDS + 60) {
          return { ok: false, note: "There is no time left today to extend. Wrap up with the recap." }
        }
        extendedRef.current = true
        setExtended(true)
        return { ok: true, minutes_left: Math.floor((capRef.current - (Date.now() - startedAtRef.current) / 1000) / 60) }
      }
      case "end_session": {
        endingRef.current = true
        setPhase("ending")
        // Finish once the recap has played out; the fallback covers a missed event.
        if (endFallbackRef.current) window.clearTimeout(endFallbackRef.current)
        endFallbackRef.current = window.setTimeout(() => finishRef.current(), 20000)
        return { ok: true }
      }
    }
    return { error: `Unknown tool ${call.name}` }
  }, [addOrLink, draftRef, toPatch, updateItem, pickBoard, editLive])

  // ── finish: close the call, write usage and transcript, show the cost ─────
  const finish = useCallback(async () => {
    if (finishedRef.current) return
    finishedRef.current = true
    if (endFallbackRef.current) window.clearTimeout(endFallbackRef.current)
    voiceRef.current?.close()
    voiceRef.current = null
    setSpeaking(null)
    const sid = sessionIdRef.current
    await persistRef.current
    let seconds = Math.round((Date.now() - startedAtRef.current) / 1000)
    if (sid) {
      const r = await fetch(`/api/story-guide/session/${sid}/end`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usage: usageRef.current, transcript: transcriptRef.current }),
      }).then((x) => x.json()).catch(() => null)
      if (typeof r?.seconds === "number") seconds = r.seconds
    }
    const live = draftRef.current.items.filter((i) => i.status !== "removed" && i.status !== "live")
    const changes = draftRef.current.items.filter(hasChange).length
    const counts: Record<string, number> = {}
    for (const i of live) counts[i.kind] = (counts[i.kind] ?? 0) + 1
    const cost = estimateCostUsd(usageRef.current)
    setSummary({ seconds, counts, total: live.length, undated: live.filter((i) => !i.start_year).length, cost, changes })
    setRemaining((r) => Math.max(0, r - seconds))
    trackEvent("content", "story_guide_ended", { session_id: sid, seconds, items: live.length, cost_usd: Math.round(cost * 1000) / 1000 })
    setEndedSession(sid)
    setPhase("ended")
  }, [draftRef])

  useEffect(() => {
    finishRef.current = () => void finish()
  }, [finish])

  // Close the call if the page goes away mid-session. The server counts an
  // unclosed session's wall-clock time against the daily cap.
  useEffect(() => () => voiceRef.current?.close(), [])

  // ── timer, wrap-up and cap (T7) ───────────────────────────────────────────
  useEffect(() => {
    if (phase !== "live" && phase !== "ending") return
    const t = window.setInterval(() => {
      const s = Math.round((Date.now() - startedAtRef.current) / 1000)
      setElapsed(s)
      if (endingRef.current) {
        if (s >= capRef.current) void finish()
        return
      }
      const cap = capRef.current
      const canExtend = cap > SESSION_TARGET_SECONDS + 60
      // 15-minute check-in: offer to keep going (only if today's time allows it).
      if (!extendedRef.current && !checkInSentRef.current && canExtend && s >= CHECK_IN_AT_SECONDS) {
        checkInSentRef.current = true
        voiceRef.current?.note(CHECK_IN_NOTE)
      }
      const wrapAt = !extendedRef.current && canExtend ? UNEXTENDED_WRAP_AT_SECONDS : Math.min(WRAP_UP_AT_SECONDS, cap - 120)
      if (!wrapSentRef.current && s >= wrapAt) {
        wrapSentRef.current = true
        voiceRef.current?.note(WRAP_UP_NOTE)
      }
      // Quiet room: nobody talking for a while after the guide's last turn.
      const quietFor = Date.now() - lastActivityRef.current
      // Long silences are fine: people think, read their timeline, find the
      // words. The clock starts when the guide's audio stops playing (not when
      // the reply finished generating, which is seconds earlier), and the
      // guide only checks in gently after a long pause.
      if (
        !pausedRef.current && speakingRef.current === null && !guideAudioRef.current &&
        nudgesRef.current < QUIET_NOTES.length && quietFor > QUIET_AFTER_MS[nudgesRef.current]
      ) {
        voiceRef.current?.note(QUIET_NOTES[nudgesRef.current])
        nudgesRef.current += 1
        lastActivityRef.current = Date.now()
      }
      if (s >= capRef.current) void finish()
    }, 1000)
    return () => window.clearInterval(t)
  }, [phase, finish])

  // ── start: mic check, then the voice session ──────────────────────────────
  const makeVoice = useCallback(() => {
    return new RealtimeVoice({
      onToolCall,
      onUserTranscript: (text, final) => {
        if (final) {
          setCaption(text)
          if (text.trim()) transcriptRef.current.push({ role: "user", text: text.trim(), at: new Date().toISOString() })
        } else setCaption((c) => (c.length > 240 ? text : c + text))
      },
      onGuideTranscript: (text, final) => {
        setGuideLine(text)
        if (final && text.trim()) {
          transcriptRef.current.push({ role: "guide", text: text.trim(), at: new Date().toISOString() })
          setCaption("")
        }
      },
      onUsage: (kind, u) => {
        const d = usageDelta(kind, u)
        const cur = usageRef.current
        for (const [k, v] of Object.entries(d)) cur[k as keyof GuideUsage] += v ?? 0
      },
      onSpeaking: (who) => {
        const was = speakingRef.current
        if (who === "user") {
          quietMsRef.current = 0
          setWait(null)
        } else if (who === "guide") setWait(null)
        else if (who === null && was === "user" && !pausedRef.current) setWait("thinking")
        speakingRef.current = who
        if (who === "guide") guideAudioRef.current = true
        lastActivityRef.current = Date.now()
        if (who === "user") nudgesRef.current = 0
        setSpeaking(who)
      },
      onAudioStart: () => setWait(null),
      onAudioIdle: () => {
        guideAudioRef.current = false
        lastActivityRef.current = Date.now()
        if (endingRef.current) window.setTimeout(() => finishRef.current(), 600)
      },
      onLevel: (l) => {
        setLevel(l)
        // Mid-turn quiet: their mic has dropped for a moment while the turn is
        // still open. Show that we heard them before the turn formally ends.
        if (speakingRef.current === "user" && !pausedRef.current) {
          if (l < 0.06) {
            quietMsRef.current += 80
            if (quietMsRef.current >= 640 && !waitingRef.current) setWait("pause")
          } else if (l > 0.12) {
            quietMsRef.current = 0
            if (waitingRef.current === "pause") setWait(null)
          }
        }
        if (l > 0.12) {
          heardMsRef.current += 80
          if (heardMsRef.current > 500) setHeard(true)
        }
      },
      onError: (m) => console.warn("[story-guide] realtime:", m),
      onClosed: () => {
        if (!finishedRef.current) void finish()
      },
    })
  }, [finish, onToolCall, setWait])

  const beginMicCheck = useCallback(async () => {
    setError(null)
    heardMsRef.current = 0
    setHeard(false)
    const v = makeVoice()
    voiceRef.current = v
    try {
      await v.openMic()
      setPhase("miccheck")
    } catch {
      v.close()
      voiceRef.current = null
      setError("Linestry needs your microphone. Allow it in your browser and try again. Click the lock or microphone icon in the address bar, set Microphone to Allow, then press Start.")
      trackEvent("content", "story_guide_mic_denied", {})
    }
  }, [makeVoice])

  const connect = useCallback(async () => {
    const v = voiceRef.current
    if (!v) return
    setPhase("connecting")
    const subject = testRef.current
    const before = draftRef.current.items
    const resume = !subject && before.some((i) => i.status !== "removed")
    // Re-number handles over live items only, in draft order, so they match the
    // server's resume summary (which leaves removed items out). A test episode
    // starts from a blank screen instead.
    dispatch({ type: "load", items: subject ? [] : before.filter((i) => i.status !== "removed") })
    const res = await fetch("/api/story-guide/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(subject ? { subject } : { resume }),
    })
    const d = (await res.json().catch(() => ({}))) as { session_id?: string; client_secret?: string; cap_seconds?: number; first_name?: string | null; error?: string }
    if (!res.ok || !d.session_id || !d.client_secret) {
      v.close()
      voiceRef.current = null
      setError(d.error ?? "Could not start the session.")
      if (subject) dispatch({ type: "load", items: before })
      setPhase("ready")
      return
    }
    sessionIdRef.current = d.session_id
    capRef.current = d.cap_seconds ?? 1800
    setCapSeconds(capRef.current)
    usageRef.current = emptyUsage()
    transcriptRef.current = []
    endingRef.current = false
    finishedRef.current = false
    wrapSentRef.current = false
    checkInSentRef.current = false
    extendedRef.current = false
    setExtended(false)
    try {
      await v.connect(d.client_secret)
    } catch (e) {
      v.close()
      voiceRef.current = null
      setError(e instanceof Error ? e.message : "Could not connect.")
      // Close the row so the attempt does not hold time against the cap.
      void fetch(`/api/story-guide/session/${d.session_id}/end`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
      if (subject) dispatch({ type: "load", items: before })
      setPhase("ready")
      return
    }
    startedAtRef.current = Date.now()
    lastActivityRef.current = Date.now()
    nudgesRef.current = 0
    guideAudioRef.current = false
    setElapsed(0)
    setPhase("live")
    trackEvent("content", "story_guide_started", { session_id: d.session_id, resume, items: draftRef.current.items.length, test: Boolean(subject) })
    v.note(subject ? openSubjectOpening(subject, d.first_name ?? null) : openingInstruction(draftRef.current.items, d.first_name ?? null, new Date().getFullYear()))
  }, [dispatch, draftRef])

  const togglePause = useCallback(() => {
    setPaused((p) => {
      voiceRef.current?.setMuted(!p)
      setWait(null)
      pausedRef.current = !p
      lastActivityRef.current = Date.now()
      return !p
    })
  }, [setWait])

  const pressEnd = useCallback(() => {
    if (endingRef.current) {
      void finish()
      return
    }
    endingRef.current = true
    setPhase("ending")
    if (paused) {
      voiceRef.current?.setMuted(false)
      setPaused(false)
    }
    voiceRef.current?.note("The person pressed End. Skip the quick-fire. Thank them for coming on, give your short spoken recap now, then call end_session.")
    endFallbackRef.current = window.setTimeout(() => finishRef.current(), 30000)
  }, [finish, paused])

  // ── views ─────────────────────────────────────────────────────────────────
  // One node per thing: copies of the same catalog match or name fold together.
  const graph = useMemo(() => draftToGraphIndex(draft.items, me, groupKey, keepRank), [draft.items, me])
  const highlighted = selectedItem ?? (pulseOn ? draft.touched : null)
  const selectedNode = highlighted ? (graph.nodeOf.get(highlighted) ?? 0) : 0
  const liveCount = draft.items.filter((i) => i.status !== "removed").length
  const hasDraft = liveCount > 0
  const draftCount = draft.items.filter((i) => i.status === "draft" || i.status === "saved").length
  const toReview = draft.items.some((i) => i.status === "draft") || draft.items.some(hasChange)
  const card = selectedItem ? draft.items.find((i) => i.id === selectedItem && i.status !== "removed") ?? null : null

  // Sources (A2): the exact archive count, and the live timeline by type.
  const profile = useMemo(() => profileSummary(draft.items), [draft.items])
  const sources: SourceCounts | null = testSubject ? null : { archive: archiveTotal, profile: profile.total }
  const topic = testSubject ?? EPISODE_TOPIC

  // Connections filter (D13): the type plus your own node; layout refits on change.
  const visibleSet = useMemo(
    () => (filter === "all" ? graph.nodeSet : graph.nodeSet.filter((i) => i === 0 || graph.index.nodes[i][0] === filter)),
    [filter, graph],
  )
  const chipCounts = useMemo(() => {
    const c = [0, 0, 0, 0, 0, 0]
    for (const i of graph.nodeSet) if (i !== 0) c[graph.index.nodes[i][0]] = (c[graph.index.nodes[i][0]] ?? 0) + 1
    return c
  }, [graph])

  // When the guide touches an item, or the member picks one, make sure it can
  // be seen: the filter goes back to All if its type is filtered out (D13),
  // and its Timeline section re-opens if collapsed (D14).
  // Runs on a new highlight only, so picking a chip is never undone by an
  // older highlight.
  const highlightedKind = highlighted ? draft.items.find((i) => i.id === highlighted)?.kind : undefined
  const graphRef = useRef(graph)
  useEffect(() => {
    graphRef.current = graph
  }, [graph])
  useEffect(() => {
    if (!highlighted) return
    const g = graphRef.current
    const node = g.nodeOf.get(highlighted)
    const type = node !== undefined && node !== 0 ? g.index.nodes[node][0] : null
    if (type !== null) setFilter((f) => (f !== "all" && f !== type ? "all" : f))
    if (highlightedKind) {
      const key = sectionOf(highlightedKind)
      setCollapsed((c) => {
        if (!c.has(key)) return c
        const next = new Set(c)
        next.delete(key)
        return next
      })
    }
  }, [highlighted, highlightedKind, draft.touchedAt])
  const presentSections = SECTION_KEYS.filter((k) => draft.items.some((i) => i.status !== "removed" && sectionOf(i.kind) === k))
  const allCollapsed = presentSections.length > 0 && presentSections.every((k) => collapsed.has(k))

  if (phase === "loading" || !catalogLoaded) {
    return <div className="py-24 text-center text-sm text-muted">Getting the archive ready…</div>
  }
  if (phase === "error") {
    return <div className="py-24 text-center text-sm text-sg-bad">{error}</div>
  }

  const isLive = phase === "live" || phase === "ending"
  const sessionLength = extended ? capSeconds : Math.min(SESSION_TARGET_SECONDS, capSeconds)
  const timeLeft = Math.max(0, sessionLength - elapsed)

  const preSession = phase === "ready" || phase === "miccheck" || phase === "connecting"
  return (
    <div className="space-y-4">
      {/* The episode page (Part A): the full header before a session, one row during and after. */}
      {!preSession && <SlimHeader name={me.name} topic={topic} sources={sources} />}
      {preSession && (
        <StartPanel
          name={me.name}
          topic={topic}
          sources={sources}
          phase={phase}
          hasDraft={draftCount > 0}
          toReview={toReview}
          remaining={remaining}
          level={level}
          heard={heard}
          error={error}
          onStart={() => { testRef.current = null; setTestSubject(null); void beginMicCheck() }}
          onContinue={connect}
          canTest={canTest}
          testSubject={testSubject}
          onStartTest={(subj) => { testRef.current = subj; setTestSubject(subj); setSectionLabels({}); void beginMicCheck() }}
        />
      )}
      {phase === "ready" && !testSubject && (
        <SourcesStrip archiveTotal={archiveTotal} toConfirm={mentions.filter((m) => !m.confirmed).length} profile={profile} />
      )}
      {phase === "ended" && summary && testSubject && (
        <div className="rounded-2xl border border-amber-400/30 bg-surface p-6 text-foreground">
          <h2 className="text-lg font-bold">Test episode ended</h2>
          <p className="mt-1 text-sm text-muted">
            &ldquo;{testSubject}&rdquo;, {(summary.seconds / 60).toFixed(1)} minutes, {summary.total} {summary.total === 1 ? "item" : "items"}, about ${summary.cost.toFixed(2)}. Nothing from a test episode goes to your timeline or your review.
          </p>
          <button onClick={() => window.location.reload()} className="mt-4 rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]">
            Back to Story Guide
          </button>
        </div>
      )}
      {phase === "ended" && summary && !testSubject && (
        <EndPanel
          summary={summary}
          remaining={remaining}
          onKeepGoing={() => { setSummary(null); setPhase("ready") }}
          stories={draft.items.filter((i) => i.status !== "removed" && i.status !== "live" && (i.kind === "story" || i.kind === "now") && (!endedSession || i.session_id === endedSession))}
          meId={me.id}
          onPatch={updateItem}
        />
      )}
      {phase === "ended" && summary && (
        <div className="text-center">
          <FeedbackTextLink includeAccount />
        </div>
      )}

      {/* Chat panel: first thing on screen during a session (Piece E). The
          label stays for the whole session, so the AI disclosure never goes (D6). */}
      {isLive && (
        <div className="sticky top-2 z-20 rounded-2xl border border-border-default bg-surface/95 p-4 shadow-xl backdrop-blur">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-widest text-accent-strong">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-red-600" />
              In session · Story Guide · AI chatbot
            </span>
            <button type="button" onClick={openIntro} className="text-[11px] text-muted hover:text-foreground">How this works</button>
          </div>
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-[15px] font-semibold text-foreground">
                {phase === "ending" ? "Wrapping up…" : guideLine || "Your guide is about to say hello…"}
              </p>
              <p className="min-h-[1.25rem] truncate text-sm text-muted">{caption ? `You: ${caption}` : speaking === "user" ? "Listening…" : ""}</p>
              {waiting && phase === "live" && <ReplyCue state={waiting} />}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <MicDot level={paused ? 0 : level} state={paused ? "paused" : speaking === "guide" ? "guide" : waiting === "thinking" ? "thinking" : "on"} />
              <span className="text-xs tabular-nums text-muted" title={extended ? "Time left (extended to 30 minutes)" : "Time left in this 15-minute session"}>
                {fmtClock(timeLeft)} left{extended ? " · extended" : ""}
              </span>
              <button onClick={togglePause} disabled={phase === "ending"} className="rounded-lg border border-border-default px-3 py-1.5 text-sm text-foreground hover:bg-surface-hover disabled:opacity-40">
                {paused ? "Resume" : "Pause"}
              </button>
              <button onClick={pressEnd} className="rounded-lg bg-foreground px-3 py-1.5 text-sm font-semibold text-background hover:opacity-90">
                {phase === "ending" ? "End now" : "End"}
              </button>
            </div>
          </div>
          {/* Typed replies: a spelling, a name, or a quiet room */}
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              const text = typed.trim()
              if (!text || phase !== "live") return
              voiceRef.current?.sendText(text)
              setWait("thinking")
              lastActivityRef.current = Date.now()
              nudgesRef.current = 0
              transcriptRef.current.push({ role: "user", text, at: new Date().toISOString() })
              setCaption(text)
              setTyped("")
            }}
          >
            <input
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value)
                lastActivityRef.current = Date.now()
              }}
              disabled={phase !== "live"}
              placeholder="Or type a reply: a name, a spelling, a correction…"
              aria-label="Type a reply to the guide"
              className="min-w-0 flex-1 rounded-lg border border-border-default bg-surface-2 px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted focus:border-[#3B82F6] disabled:opacity-40"
            />
            <button type="submit" disabled={!typed.trim() || phase !== "live"} className="rounded-lg bg-[#2563EB] px-3 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40">
              Send
            </button>
          </form>
          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="text-[11px] text-muted">It can mishear: fix anything by saying so, typing above, or tapping it on the path.</span>
            <FeedbackTextLink includeAccount className="shrink-0" />
          </div>
        </div>
      )}

      {/* Split screen */}
      {(hasDraft || isLive) && (
        <div className="grid gap-4 md:grid-cols-2">
          <section aria-labelledby="sg-connections" className="flex min-w-0 flex-col rounded-2xl border border-border-default bg-surface p-3">
            <div className="px-1">
              <h2 id="sg-connections" className="text-base font-bold text-foreground" style={{ fontFamily: "var(--font-display)" }}>Connections</h2>
              <p className="text-xs text-muted">Everyone and everything your stories link to. It grows as you talk.</p>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5 px-1" role="group" aria-label="Show connections by type">
              <FilterChip label="All" count={graph.nodeSet.length - 1} pressed={filter === "all"} onClick={() => setFilter("all")} />
              {FILTER_CHIPS.map((c) => (
                <FilterChip key={c.label} label={c.label} count={chipCounts[c.value]} color={colorOf(c.kind)} pressed={filter === c.value} onClick={() => setFilter(c.value)} />
              ))}
            </div>
            <div className="mt-2 overflow-hidden rounded-xl">
            <ArchiveConstellation
              alt={`Your Story Guide constellation: ${liveCount} items`}
              tone={theme}
              index={graph.index}
              nodeSet={visibleSet}
              neighbours={graph.neighbours}
              selected={selectedNode}
              onSelect={(i) => {
                const id = graph.itemAt[i]
                setSelectedItem(id ?? null)
              }}
              onBackground={() => setSelectedItem(null)}
              mobile={mobile}
              resetKey={liveCount * 10 + (filter === "all" ? 9 : filter)}
              baseCount={visibleSet.length}
            />
            </div>
          </section>
          <section aria-labelledby="sg-timeline" className="flex min-w-0 flex-col rounded-2xl border border-border-default bg-surface p-3">
            <div className="flex items-start justify-between gap-3 px-1">
              <div>
                <h2 id="sg-timeline" className="text-base font-bold text-foreground" style={{ fontFamily: "var(--font-display)" }}>Timeline</h2>
                <p className="text-xs text-muted">The same items laid out by year. Tap a row to fix it or set its years.</p>
              </div>
              {presentSections.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(presentSections))}
                  className="shrink-0 rounded-lg border border-border-default px-2.5 py-1 text-xs text-foreground hover:bg-surface-hover"
                >
                  {allCollapsed ? "Expand all" : "Collapse all"}
                </button>
              )}
            </div>
          <div className="mt-2 min-h-[360px] overflow-y-auto md:h-[562px]">
            {!editHintDone && hasDraft && (
              <p className="mb-2 rounded-lg bg-surface-2 px-2.5 py-1.5 text-[12px] text-muted">Tap any entry to edit it: fix a spelling, set the years, or remove it.</p>
            )}
            {editHintDone && !approveHintDone && draft.items.some(approvable) && (
              <p className="mb-2 rounded-lg bg-surface-2 px-2.5 py-1.5 text-[12px] text-muted">Check the box on a row to approve it. Only approved rows go on your timeline when you review.</p>
            )}
            <SessionPath
              sectionLabels={testSubject ? sectionLabels : undefined}
              onRenameSection={testSubject ? (key, label) => {
                setSectionLabels((m) => ({ ...m, [key]: label }))
                voiceRef.current?.context(`The guest renamed the ${DEFAULT_SECTION_LABELS[key]} section on screen to "${label}". Those are still ${key} items; call them ${label} from now on.`)
              } : undefined}
              collapsed={collapsed}
              onToggleSection={(key) => setCollapsed((c) => {
                const next = new Set(c)
                if (next.has(key)) next.delete(key)
                else next.add(key)
                return next
              })}
              items={draft.items}
              touched={highlighted}
              me={me.name}
              onSelect={(id) => setSelectedItem(id)}
              onSetYears={(id, start, end) => {
                markEdited()
                const it = draftRef.current.items.find((i) => i.id === id)
                if (!it) return
                // A live story only takes a year; everything else takes the run.
                const patch: ItemPatch = it.live && !editableFields(it).has("end_year") ? { start_year: start, approximate: true } : { start_year: start, end_year: end, approximate: true }
                if (updateItem(id, patch)) return
                const handle = draftRef.current.handleOf[id]
                const when = end ? `${start} to ${end}` : `about ${start}`
                if (handle) voiceRef.current?.context(`The person set ${handle} "${it.name}" to ${when} on their path. Do not ask about its years again.`)
              }}
              onToggleActive={(id, on) => {
                markEdited()
                const it = draftRef.current.items.find((i) => i.id === id)
                if (!it?.start_year) return
                if (updateItem(id, { end_year: on ? new Date().getFullYear() : null })) return
                const handle = draftRef.current.handleOf[id]
                if (handle) voiceRef.current?.context(on ? `The person marked ${handle} "${it.name}" as still going. Do not ask whether it ended.` : `The person marked ${handle} "${it.name}" as no longer going. You may ask, once, when it ended.`)
              }}
              onToggleApproved={(ids, on) => {
                setFlag(APPROVE_HINT_KEY)
                setApproveHintDone(true)
                for (const id of ids) {
                  const it = draftRef.current.items.find((i) => i.id === id)
                  if (!it) continue
                  // For someone else's tag, the check is the confirmation.
                  updateItem(id, it.live?.source === "tag" ? { match_confirmed: on, approved: on } : { approved: on })
                }
              }}
            />
          </div>
          </section>
        </div>
      )}

      {/* Names to check: unmatched names, often misheard. One tap to spell it
          (or pick the catalog match) instead of the guide stopping to ask. */}
      {(hasDraft || isLive) && (
        <NamesToCheck
          items={draft.items.filter((i) => i.status === "draft" && !i.matched_id && isEntityKind(i.kind))}
          catalog={catalog}
          onFix={(id, patch) => {
            updateItem(id, patch)
            const handle = draftRef.current.handleOf[id]
            if (handle && isLive) voiceRef.current?.context(`The person fixed ${handle} on screen: now "${patch.name ?? draftRef.current.items.find((i) => i.id === id)?.name}"${patch.matched_id ? ", matched to the catalog" : ""}. Use that spelling; do not ask about it.`)
          }}
        />
      )}

      {/* Source details sit below the panels so they never bury them. */}
      {phase === "ready" && !testSubject && (
        <EpisodeSources
          mentions={mentions}
          archiveTotal={archiveTotal}
          profile={profile}
          meId={me.id}
          disabled={phase !== "ready"}
          onRefuted={(id) => {
            // Off their record: drop it from the path and constellation now (B4).
            dispatch({ type: "load", items: draftRef.current.items.filter((i) => i.live?.ref !== `mention:${id}`) })
          }}
          onRestored={() => {
            // Back on their record: reload the live items (the list keeps its rows, D21).
            fetch("/api/story-guide/session")
              .then((r) => r.json())
              .then((d: { items?: DraftItem[]; history?: DraftItem[]; archive_total?: number }) => {
                if (!d.history) return
                dispatch({ type: "load", items: mergeHistory(d.history, d.items ?? []) })
                if (typeof d.archive_total === "number") setArchiveTotal(d.archive_total)
              })
              .catch(() => {})
          }}
        />
      )}
      {/* The board tray: every matching catalog board, picture or not (D10) */}
      {tray && isLive && (
        <div className="rounded-2xl border border-emerald-500/30 bg-surface p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-foreground">Which board was it? Say the number or tap it.</p>
            <button
              type="button"
              onClick={() => {
                void pickBoard(0).then((r) => voiceRef.current?.note(`They closed the board tray without picking. ${r.note}`))
              }}
              className="text-xs text-muted hover:text-foreground"
            >
              None of these
            </button>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {tray.options.map((b, k) => (
              <button
                key={b.id}
                type="button"
                onClick={() => {
                  void pickBoard(k + 1).then((r) => voiceRef.current?.note(`They tapped option ${k + 1}: ${r.picked ?? "a board"} (model year ${r.model_year ?? "unknown"}). ${r.note}`))
                }}
                className="flex flex-col overflow-hidden rounded-xl border border-border-default bg-surface-2 text-left hover:border-emerald-400/60"
              >
                {b.image_url || b.sendit?.thumbUrl ? (
                  <div className="relative h-24 w-full">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={(b.image_url || b.sendit?.thumbUrl)!}
                      alt=""
                      className={cn(
                        "h-24 w-full object-contain",
                        isSenditImage(b.image_url || b.sendit?.thumbUrl) ? "bg-white p-1" : "bg-surface-2",
                      )}
                    />
                    {isSenditImage(b.image_url || b.sendit?.thumbUrl) && (
                      <span className="absolute bottom-0 right-0 rounded-tl bg-black/55 px-1 text-[9px] text-white">Send It DB</span>
                    )}
                  </div>
                ) : (
                  <div className="flex h-24 w-full items-center justify-center bg-emerald-500/10 px-2 text-center text-xs font-semibold text-sg-ok">
                    {b.brand} {b.model}
                  </div>
                )}
                <span className="px-2 py-1.5 text-xs text-foreground">
                  <span className="mr-1 font-bold text-foreground">{k + 1}.</span>
                  {b.model} <span className="text-muted">{seasonOf(b.model_year)}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* C4: which graphic. Tap only; the guide never reads these out. */}
      {colourway && isLive && (
        <div className="rounded-2xl border border-emerald-500/30 bg-surface p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-foreground">Which graphic? Tap it, or skip.</p>
            <a href={colourway.record.url} target="_blank" rel="noopener noreferrer" className="text-[11px] text-muted hover:text-foreground">
              {SENDIT_CREDIT} ↗
            </a>
          </div>
          <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
            {colourway.record.variants.map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => pickColourway(v.key)}
                className="w-24 shrink-0 overflow-hidden rounded-xl border border-border-default bg-surface-2 text-center hover:border-emerald-400/60"
              >
                {v.thumbUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={v.thumbUrl} alt={v.name} className="h-20 w-full bg-white object-contain p-1" />
                ) : (
                  <div className="h-20 w-full bg-emerald-500/10" />
                )}
                <span className="block px-1 py-1 text-[10px] leading-tight text-foreground line-clamp-2">{v.name}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => pickColourway(null)}
              className="flex w-24 shrink-0 items-center justify-center rounded-xl border border-border-default text-xs text-muted hover:text-foreground"
            >
              Not sure
            </button>
          </div>
        </div>
      )}

      {introOpen && (
        <IntroCards
          onClose={() => setIntroOpen(false)}
          onStart={phase === "ready" ? () => { testRef.current = null; setTestSubject(null); void beginMicCheck() } : undefined}
          startLabel={draftCount > 0 ? "Keep going" : "Start"}
        />
      )}
      {card && (
        <ItemCard
          key={card.id}
          item={card}
          matched={matchedName(catalog, card.matched_type, card.matched_id)}
          onClose={() => setSelectedItem(null)}
          onSave={(patch) => {
            markEdited()
            const why = updateItem(card.id, patch)
            if (why) {
              window.alert(why)
              return
            }
            setSelectedItem(null)
          }}
          onRemove={() => {
            markEdited()
            updateItem(card.id, { status: "removed" })
            setSelectedItem(null)
          }}
        />
      )}
    </div>
  )
}

// ── pieces ──────────────────────────────────────────────────────────────────

/** A Connections filter chip (D13): a real toggle button with its entity dot and count. */
function FilterChip({ label, count, color, pressed, onClick }: { label: string; count: number; color?: string; pressed: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs",
        pressed ? "border-accent bg-accent-tint text-foreground" : "border-border-default text-foreground hover:bg-surface-hover",
      )}
    >
      {color && <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: color }} />}
      {label}
      <span className="tabular-nums text-muted">{count}</span>
    </button>
  )
}

/** The episode header before a session (A3): cover tile, title and notes,
 *  the description, Start, fine print; then the mic check once started. */
function StartPanel(props: {
  name: string; topic: string; sources: SourceCounts | null
  phase: Phase; hasDraft: boolean; toReview: boolean; remaining: number; level: number; heard: boolean; error: string | null
  onStart: () => void; onContinue: () => void
  canTest?: boolean; testSubject?: string | null; onStartTest?: (subject: string) => void
}) {
  const { phase, hasDraft, toReview, remaining, level, heard, error } = props
  const out = remaining < 60
  const [subject, setSubject] = useState("")
  return (
    <div className="space-y-4">
      <section>
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <CoverTile />
          <EpisodeTitle name={props.name} topic={props.topic} sources={props.sources}>
            {phase === "ready" && (
              <>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <button onClick={props.onStart} disabled={out} className="flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40">
                    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <rect x="9" y="3" width="6" height="11" rx="3" />
                      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                    </svg>
                    {hasDraft ? "Keep going" : "Start the chat"}
                  </button>
                  {toReview && (
                    <Link href="/me/story-guide/review" className="rounded-lg border border-border-default px-4 py-2.5 text-sm text-foreground hover:bg-surface-hover">
                      Review and save
                    </Link>
                  )}
                  <span className="text-xs text-muted">{out ? "You have used today's hour. Come back tomorrow." : `${Math.floor(remaining / 60)} minutes left today`}</span>
                </div>
                <p className="mt-2 text-xs text-muted">About 15 minutes. Audio is not saved. Nothing goes on your timeline until you approve it.</p>
              </>
            )}
          </EpisodeTitle>
        </div>
        <p className="mt-4 max-w-3xl text-[15px] leading-relaxed text-foreground">
          Have a chat with the Linestry Guide to capture your snowboarding connections and stories. It is like being a guest on a private podcast, and what you say can be used to easily fill in your Linestry.
        </p>
        {error && <p className="mt-3 text-sm text-sg-bad">{error}</p>}
      </section>
      {phase === "ready" && props.canTest && (
        <form
          className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-400/5 px-3 py-2"
          onSubmit={(e) => { e.preventDefault(); const s = subject.trim(); if (s && !out) props.onStartTest?.(s) }}
          title="A clean-slate episode about any subject, same podcast host, with no snowboard archive behind it. Nothing from it reaches your timeline or review."
        >
          <span className="text-xs font-semibold uppercase tracking-wide text-sg-warn">Test mode (editors)</span>
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            maxLength={200}
            aria-label="Test episode subject"
            placeholder="What is this episode about? e.g. my years cooking in Montreal"
            className="min-w-0 flex-1 rounded-lg border border-border-default bg-surface-2 px-3 py-1.5 text-sm text-foreground placeholder:text-muted focus:border-amber-500 focus:outline-none"
          />
          <button type="submit" disabled={!subject.trim() || out} className="rounded-lg border border-amber-500/60 px-4 py-1.5 text-sm font-semibold text-sg-warn hover:bg-amber-400/10 disabled:opacity-40">
            Start test episode
          </button>
        </form>
      )}
      {(phase === "miccheck" || phase === "connecting") && (
        <div className="space-y-4 rounded-2xl border border-border-default bg-surface p-6">
          <p className="text-sm text-foreground">{heard ? "Sounds good." : "Say hello so we can check your mic."}</p>
          <div className="h-2 w-64 max-w-full overflow-hidden rounded-full bg-surface-active">
            <div className="h-full rounded-full bg-green-500 transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%` }} />
          </div>
          <button
            onClick={props.onContinue}
            disabled={phase === "connecting"}
            className={cn("rounded-lg px-4 py-2 text-sm font-semibold", heard ? "bg-[#2563EB] text-white hover:bg-[#1D4ED8]" : "border border-border-default text-foreground hover:bg-surface-hover", "disabled:opacity-50")}
          >
            {phase === "connecting" ? "Connecting…" : heard ? "Start talking with Linestry" : "My mic is fine, start"}
          </button>
        </div>
      )}
    </div>
  )
}

const KIND_LABEL: Record<string, string> = { place: "places", person: "people", org: "brands and shops", event: "events", board: "boards", story: "stories", now: "now" }

function EndPanel({ summary, remaining, onKeepGoing, stories, meId, onPatch }: {
  summary: EndSummary
  remaining: number
  onKeepGoing: () => void
  stories: DraftItem[]
  meId: string
  onPatch: (id: string, patch: ItemPatch) => void
}) {
  const mins = summary.seconds / 60
  return (
    <div className="rounded-2xl border border-border-default bg-surface p-6 text-foreground">
      <h2 className="text-lg font-bold">Session ended</h2>
      <p className="mt-1 text-sm text-muted">Everything is in your private draft. Nothing has been added to the site.</p>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div><dt className="text-muted">Minutes</dt><dd className="text-xl font-semibold tabular-nums">{mins.toFixed(1)}</dd></div>
        <div><dt className="text-muted">Items</dt><dd className="text-xl font-semibold tabular-nums">{summary.total}</dd></div>
        <div><dt className="text-muted">Needs a year</dt><dd className="text-xl font-semibold tabular-nums">{summary.undated}</dd></div>
        <div>
          <dt className="text-muted">Estimated cost</dt>
          <dd className="text-xl font-semibold tabular-nums">${summary.cost.toFixed(3)}</dd>
          <dd className="text-[11px] text-muted">{mins > 0 ? `about $${(summary.cost / mins).toFixed(3)} per minute, an estimate` : "an estimate"}</dd>
        </div>
      </dl>
      {summary.total > 0 && (
        <p className="mt-3 text-xs text-muted">
          {Object.entries(summary.counts).map(([k, n]) => `${n} ${KIND_LABEL[k] ?? k}`).join(" · ")}
        </p>
      )}
      {summary.changes > 0 && (
        <p className="mt-1 text-xs text-muted">
          {summary.changes} {summary.changes === 1 ? "change" : "changes"} to your timeline, waiting for your review.
        </p>
      )}
      {stories.length > 0 && (
        <div className="mt-5 border-t border-border-default pt-4">
          <h3 className="text-sm font-semibold">Any photos, videos or links that go with these?</h3>
          <p className="mt-0.5 text-xs text-muted">Add them now or later at review. They go up with the story when you save it.</p>
          <ul className="mt-3 space-y-4">
            {stories.map((st) => (
              <li key={st.id}>
                <p className="text-sm text-foreground">
                  {st.name}
                  {st.start_year ? <span className="text-muted"> · {st.start_year}</span> : null}
                  {st.status === "saved" && <span className="ml-2 text-[11px] text-sg-ok">✓ saved</span>}
                  {!hasMedia(st) && st.status !== "saved" && <span className="ml-2 rounded bg-surface-2 px-1.5 py-0.5 text-[10px] text-muted">add a photo</span>}
                </p>
                <StoryMedia item={st} meId={meId} onPatch={(p) => onPatch(st.id, p)} disabled={st.status === "saved"} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Link href="/me/story-guide/review" className="rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]">
          Review and save
        </Link>
        {remaining >= 60 && (
          <button onClick={onKeepGoing} className="rounded-lg border border-border-default px-4 py-2 text-sm text-foreground hover:bg-surface-hover">
            Keep going
          </button>
        )}
      </div>
    </div>
  )
}

/** The acknowledgement in the pause after the guest talks: three dots and a
 *  word, so they know a reply is coming. */
function ReplyCue({ state }: { state: "pause" | "thinking" }) {
  return (
    <p className="flex items-center gap-2 text-sm text-sg-voice" role="status" aria-live="polite">
      <span className="inline-flex items-end gap-1" aria-hidden="true">
        {[0, 160, 320].map((d) => (
          <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#a78bfa]" style={{ animationDelay: `${d}ms` }} />
        ))}
      </span>
      {state === "thinking" ? "Got it. Your guide is replying…" : "Mm-hm…"}
    </p>
  )
}

function MicDot({ level, state }: { level: number; state: "on" | "paused" | "guide" | "thinking" }) {
  const color = state === "paused" ? "#78716c" : state === "guide" || state === "thinking" ? "#a78bfa" : "#4ade80"
  return (
    <span className="relative inline-flex h-4 w-4 items-center justify-center" title={state === "paused" ? "Paused" : state === "guide" ? "The guide is speaking" : state === "thinking" ? "The guide is replying" : "Mic on"}>
      <span className="absolute inset-0 rounded-full opacity-40" style={{ background: color, transform: `scale(${1 + level * 1.4})` }} />
      <span className="relative h-2.5 w-2.5 rounded-full" style={{ background: color }} />
    </span>
  )
}

function ItemCard({ item, matched, onClose, onSave, onRemove }: {
  item: DraftItem; matched: string | null; onClose: () => void; onSave: (p: ItemPatch) => void; onRemove: () => void
}) {
  const [name, setName] = useState(item.name)
  const [start, setStart] = useState(item.start_year ? String(item.start_year) : "")
  const [end, setEnd] = useState(item.end_year ? String(item.end_year) : "")
  const yr = (v: string) => {
    const n = Number(v)
    return v.trim() && Number.isInteger(n) && n >= 1900 && n <= 2100 ? n : null
  }
  if (item.status === "live") return <LiveCard item={item} matched={matched} onClose={onClose} onSave={onSave} />
  if (item.status === "saved") {
    return (
      <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-4 sm:items-center" onClick={onClose}>
        <div className="w-full max-w-sm rounded-2xl border border-border-default bg-surface p-5 text-foreground shadow-2xl" onClick={(e) => e.stopPropagation()}>
          <div className="mb-2 flex items-center gap-2 text-xs uppercase tracking-wide text-muted">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: colorOf(item.kind) }} />
            {item.kind}
          </div>
          <p className="text-base font-semibold"><span className="text-sg-ok">✓</span> {item.name}</p>
          <p className="mt-1 text-xs text-muted">
            Saved to your timeline{item.start_year ? `, ${item.start_year}${item.end_year && item.end_year !== item.start_year ? ` to ${item.end_year}` : ""}` : ""}.
            {matched ? ` Linked to ${matched}.` : ""} Change it on your timeline.
          </p>
          {item.body && <p className="mt-3 max-h-32 overflow-y-auto rounded-lg bg-surface-2 p-2 text-xs text-muted">{item.body}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <Link href="/me/timeline" className="rounded-lg px-3 py-1.5 text-sm text-muted hover:bg-surface-hover">Open my timeline</Link>
            <button onClick={onClose} className="rounded-lg bg-surface-hover px-3 py-1.5 text-sm text-foreground hover:bg-surface-hover">Close</button>
          </div>
        </div>
      </div>
    )
  }
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-4 sm:items-center" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl border border-border-default bg-surface p-5 text-foreground shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center gap-2 text-xs uppercase tracking-wide text-muted">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: colorOf(item.kind) }} />
          {item.kind}
          {item.predicate ? ` · ${item.predicate.replace(/_/g, " ")}` : ""}
        </div>
        <label className="block text-xs text-muted">Name</label>
        <input value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-lg border border-border-default bg-surface-2 px-3 py-2 text-sm outline-none focus:border-[#3B82F6]" />
        <p className="mt-1 text-[11px] text-muted">{matched ? `Matched to ${matched}${item.match_confirmed ? "" : " (not confirmed yet)"}` : "Not matched to the archive yet"}</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs text-muted">From year</label>
            <input inputMode="numeric" value={start} onChange={(e) => setStart(e.target.value)} placeholder="e.g. 1989" className="mt-1 w-full rounded-lg border border-border-default bg-surface-2 px-3 py-2 text-sm outline-none focus:border-[#3B82F6]" />
          </div>
          <div>
            <label className="block text-xs text-muted">To year</label>
            <input inputMode="numeric" value={end} onChange={(e) => setEnd(e.target.value)} placeholder="optional" className="mt-1 w-full rounded-lg border border-border-default bg-surface-2 px-3 py-2 text-sm outline-none focus:border-[#3B82F6]" />
          </div>
        </div>
        {item.body && <p className="mt-3 max-h-32 overflow-y-auto rounded-lg bg-surface-2 p-2 text-xs text-muted">{item.body}</p>}
        <div className="mt-4 flex items-center justify-between">
          <button onClick={onRemove} className="text-sm text-sg-bad hover:opacity-80">Remove</button>
          <div className="flex gap-2">
            <button onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm text-muted hover:bg-surface-hover">Cancel</button>
            <button
              onClick={() => onSave({ name: name.trim() || item.name, start_year: yr(start), end_year: yr(end) })}
              className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
            >
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** A card for an item already on their timeline (Part B). Their own claims
 *  can change years, their stories title, text and year; a tag someone else
 *  added can only be confirmed; an archive mention is read-only. Changes go to
 *  the draft as an edit and reach the timeline only from review. */
function LiveCard({ item, matched, onClose, onSave }: { item: DraftItem; matched: string | null; onClose: () => void; onSave: (p: ItemPatch) => void }) {
  const fields = editableFields(item)
  const story = item.kind === "story" || item.kind === "now"
  const [name, setName] = useState(item.name)
  const [start, setStart] = useState(item.start_year ? String(item.start_year) : "")
  const [end, setEnd] = useState(item.end_year ? String(item.end_year) : "")
  const yr = (v: string) => {
    const n = Number(v)
    return v.trim() && Number.isInteger(n) && n >= 1900 && n <= 2100 ? n : null
  }
  const source = item.live?.source
  const b = item.live?.before
  const changed = hasChange(item)
  const input = "mt-1 w-full rounded-lg border border-border-default bg-surface-2 px-3 py-2 text-sm outline-none focus:border-[#3B82F6]"
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-4 sm:items-center" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl border border-border-default bg-surface p-5 text-foreground shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center gap-2 text-xs uppercase tracking-wide text-muted">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: colorOf(item.kind) }} />
          {item.kind}
          {item.predicate ? ` · ${item.predicate.replace(/_/g, " ")}` : ""}
        </div>
        <p className="text-xs text-muted">
          {source === "self" && "Already on your timeline. A change here waits in your draft until you approve it at review."}
          {source === "tag" && (item.match_confirmed && !b?.match_confirmed ? "Someone else added this. You have confirmed it; it is approved at review." : item.match_confirmed ? "Someone else added this, and you confirmed it." : "Someone else added this to your timeline. Is it right?")}
          {source === "mention" && "An archive mention from a podcast episode. It is not on your timeline. Tell the guide the story to add it."}
        </p>
        {fields.has("name") ? (
          <>
            <label className="mt-3 block text-xs text-muted">Title</label>
            <input value={name} onChange={(e) => setName(e.target.value)} className={input} />
          </>
        ) : (
          <p className="mt-2 text-base font-semibold">{item.name}</p>
        )}
        {!story && matched && <p className="mt-1 text-[11px] text-muted">Linked to {matched}</p>}
        {fields.has("start_year") ? (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs text-muted">{story ? "Year" : "From year"}</label>
              <input inputMode="numeric" value={start} onChange={(e) => setStart(e.target.value)} placeholder="e.g. 1989" className={input} />
            </div>
            {fields.has("end_year") && (
              <div>
                <label className="block text-xs text-muted">To year</label>
                <input inputMode="numeric" value={end} onChange={(e) => setEnd(e.target.value)} placeholder="still going" className={input} />
              </div>
            )}
          </div>
        ) : (
          <p className="mt-1 text-xs text-muted">{item.start_year ? `${item.start_year}${item.end_year && item.end_year !== item.start_year ? ` to ${item.end_year}` : ""}` : "No year"}</p>
        )}
        {changed && b && (b.start_year !== item.start_year || b.end_year !== item.end_year) && (
          <p className="mt-2 text-[11px] text-sg-warn">
            On your timeline: {b.start_year ?? "no year"}{b.end_year ? ` to ${b.end_year}` : ""}. Waiting for review: {item.start_year ?? "no year"}{item.end_year ? ` to ${item.end_year}` : ""}.
          </p>
        )}
        {item.body && <p className="mt-3 max-h-32 overflow-y-auto rounded-lg bg-surface-2 p-2 text-xs text-muted">{item.body}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm text-muted hover:bg-surface-hover">Close</button>
          {fields.has("match_confirmed") && !item.match_confirmed && (
            <button onClick={() => onSave({ match_confirmed: true })} className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#1D4ED8]">
              Yes, that is right
            </button>
          )}
          {fields.has("start_year") && (
            <button
              onClick={() => {
                const p: ItemPatch = { start_year: yr(start) }
                if (fields.has("end_year")) p.end_year = yr(end)
                if (fields.has("name")) p.name = name.trim() || item.name
                if (story && !p.start_year) p.start_year = item.start_year
                onSave(p)
              }}
              className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
            >
              Save as a change
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** Unmatched names as chips; tap one to fix its spelling or pick its catalog
 *  match (Jay, Dec 4: spellings without the guide stopping to ask). */
function NamesToCheck({ items, catalog, onFix }: {
  items: DraftItem[]
  catalog: ReturnType<typeof useLineageStore.getState>["catalog"]
  onFix: (id: string, patch: ItemPatch) => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  const [text, setText] = useState("")
  const current = items.find((i) => i.id === open) ?? null
  const candidates = useMemo(
    () => (current && text.trim().length >= 2 ? findCandidates(catalog, current.kind as MatchType, text, 4).filter((c) => c.score >= 0.6) : []),
    [catalog, current, text],
  )
  if (!items.length) return null
  return (
    <div className="rounded-2xl border border-border-default bg-surface p-3">
      <p className="text-xs text-muted">Names to check. Tap one to fix the spelling; the guide picks it up.</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {items.map((i) => (
          <button
            key={i.id}
            type="button"
            onClick={() => {
              setOpen(open === i.id ? null : i.id)
              setText(i.name)
            }}
            className={cn("rounded-full border px-2.5 py-1 text-xs", open === i.id ? "border-[#3B82F6] text-foreground" : "border-border-default text-foreground hover:border-muted")}
          >
            <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle" style={{ background: colorOf(i.kind) }} />
            {i.name} <span className="text-muted">✎</span>
          </button>
        ))}
      </div>
      {current && (
        <form
          className="mt-2 space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            const name = text.trim()
            if (name && name !== current.name) onFix(current.id, { name })
            setOpen(null)
          }}
        >
          <div className="flex gap-2">
            <input
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label={`Spelling of ${current.name}`}
              className="min-w-0 flex-1 rounded-lg border border-border-default bg-surface-2 px-3 py-1.5 text-sm text-foreground outline-none focus:border-[#3B82F6]"
            />
            <button type="submit" className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#1D4ED8]">
              Save
            </button>
          </div>
          {candidates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted">In the archive:</span>
              {candidates.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onFix(current.id, { name: c.name, matched_type: c.type, matched_id: c.id, match_confirmed: true })
                    setOpen(null)
                  }}
                  className="rounded-full border border-emerald-400/40 px-2 py-0.5 text-sg-ok hover:bg-emerald-400/10"
                  title={c.detail}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}
        </form>
      )}
    </div>
  )
}
