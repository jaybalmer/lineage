"use client"

import { use, useState, useEffect, useRef } from "react"
import Link from "next/link"
import { CommunityLink } from "@/components/ui/community-link"
import { notFound } from "next/navigation"
import { CatalogGate } from "@/components/ui/catalog-gate"
import { Nav } from "@/components/ui/nav"
import { ImageLightbox } from "@/components/ui/image-lightbox"
import { useLineageStore, isAuthUser } from "@/store/lineage-store"
import { usePersonHref } from "@/lib/use-person-href"
import { useCanonicalPath } from "@/lib/use-canonical-path"
import { boardSlug, findBoardByLooseSlug, orgSlug } from "@/lib/mock-data"
import { formatDateRange } from "@/lib/utils"
import { supabase } from "@/lib/supabase"
import { clearBoardImageCache } from "@/hooks/use-board-image"
import { StoryCard as RichStoryCard } from "@/components/feed/story-card"
import { EntityMentions } from "@/components/feed/entity-mentions"
import { AddStoryModal } from "@/components/ui/add-story-modal"
import { SignInPrompt } from "@/components/ui/sign-in-prompt"
import { BrandMark } from "@/components/ui/brand-mark"
import { BoardSources, BoardImageCatalogueLink, useBoardSources } from "@/components/boards/board-sources"
import { seededCaption } from "@/lib/board-seeded-image"
import { SENDIT_CREDIT, type SenditMirror } from "@/lib/senditdb-shared"
import type { Story } from "@/types"

// ─── Types ────────────────────────────────────────────────────────────────────

interface BoardStory {
  id: string
  board_id: string
  user_id: string
  story_text: string
  year_ridden?: number
  location?: string
  created_at: string
}

interface BoardLink {
  id: string
  board_id: string
  user_id: string
  url: string
  og_title?: string
  og_image?: string
  og_description?: string
  created_at: string
}

interface ImageVoteState {
  up: number
  flag: number
  userVote: "up" | "flag" | null
  userVoteId: string | null
}

// ─── Story card ───────────────────────────────────────────────────────────────

function StoryCard({ story, authorName, isOwn, onDelete }: {
  story: BoardStory
  authorName: string
  isOwn: boolean
  onDelete: (id: string) => void
}) {
  const [deleting, setDeleting] = useState(false)
  const personLink = usePersonHref()

  async function handleDelete() {
    setDeleting(true)
    await supabase.from("board_stories").delete().eq("id", story.id)
    onDelete(story.id)
  }

  return (
    <div className="bg-surface border border-border-default rounded-xl p-4">
      <p className="text-sm text-foreground leading-relaxed">{story.story_text}</p>
      <div className="flex items-center justify-between mt-3">
        <div className="flex items-center gap-2 text-xs text-muted">
          <CommunityLink href={personLink(story.user_id)} className="hover:text-foreground transition-colors font-medium">
            {authorName}
          </CommunityLink>
          {story.year_ridden && <span>· {story.year_ridden}</span>}
          {story.location && <span>· {story.location}</span>}
        </div>
        {isOwn && (
          <button
            onClick={handleDelete}
            disabled={deleting}
            className="text-[10px] text-muted hover:text-red-400 transition-colors"
          >
            {deleting ? "removing…" : "remove"}
          </button>
        )}
      </div>
    </div>
  )
}

// ─── Link card ────────────────────────────────────────────────────────────────

function LinkCard({ link, isOwn, onDelete }: {
  link: BoardLink
  isOwn: boolean
  onDelete: (id: string) => void
}) {
  const [deleting, setDeleting] = useState(false)
  const hostname = (() => { try { return new URL(link.url).hostname.replace(/^www\./, "") } catch { return link.url } })()

  async function handleDelete() {
    setDeleting(true)
    await supabase.from("board_links").delete().eq("id", link.id)
    onDelete(link.id)
  }

  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className="group block bg-surface border border-border-default rounded-xl overflow-hidden hover:border-blue-700/50 transition-colors"
    >
      <div className="flex gap-3 p-3">
        {link.og_image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={link.og_image}
            alt=""
            className="w-16 h-16 object-cover rounded-lg shrink-0 bg-surface-hover"
            onError={(e) => { (e.target as HTMLImageElement).style.display = "none" }}
          />
        ) : (
          // Links without an OG image (e.g. a plain retrosnow.com reference) still
          // get a consistent web-link affordance instead of reading as raw text (BUG-009).
          <div className="w-16 h-16 rounded-lg shrink-0 bg-surface-hover border border-border-default flex items-center justify-center text-muted">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 0 1 0 10h-2M8 12h8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-foreground group-hover:text-blue-300 transition-colors truncate">
            {link.og_title ?? hostname}
          </div>
          {link.og_description && (
            <div className="text-xs text-muted mt-0.5 line-clamp-2">{link.og_description}</div>
          )}
          <div className="text-[10px] text-muted mt-1">{hostname}</div>
        </div>
        {isOwn && (
          <button
            onClick={(e) => { e.preventDefault(); handleDelete() }}
            disabled={deleting}
            className="text-[10px] text-muted hover:text-red-400 transition-colors shrink-0 self-start"
          >
            {deleting ? "…" : "×"}
          </button>
        )}
      </div>
    </a>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function BoardPage(props: { params: Promise<{ community: string; id: string }> }) {
  // Gate on catalogLoaded so a fresh load (e.g. "View board" in a new tab) renders a
  // loader (HTTP 200) instead of 404ing before the client catalog hydrates (BUG-001).
  return (
    <CatalogGate>
      <BoardPageInner {...props} />
    </CatalogGate>
  )
}

function BoardPageInner({ params }: { params: Promise<{ community: string; id: string }> }) {
  const { community, id } = use(params)
  const { catalog, activePersonId } = useLineageStore()
  const addToast = useLineageStore((s) => s.addToast)
  const personLink = usePersonHref()
  const isAuth = isAuthUser(activePersonId)

  const allBoards = catalog.boards
  const board =
    allBoards.find((b) => b.id === id) ??
    allBoards.find((b) => boardSlug(b) === id) ??
    findBoardByLooseSlug(allBoards, id)
  useCanonicalPath(board ? `/${community}/boards/${boardSlug(board)}` : null)
  if (!board) notFound()
  // Capture id/brand/model so TypeScript narrows correctly inside async closures
  const boardId    = board!.id
  const boardBrand = board!.brand
  const boardModel = board!.model
  const boardYear  = board!.model_year
  const boardSources = useBoardSources(boardId)

  // BUG-185: credit the member who added the board, matching the list page's
  // "Added by {name}" line. Resolve against the catalog so an unresolved or
  // archived contributor renders no line rather than "Added by undefined".
  const addedByPerson = board!.added_by
    ? catalog.people.find((p) => p.id === board!.added_by)
    : undefined

  const ownedClaims = catalog.claims.filter((c) => c.object_id === boardId && c.predicate === "owned_board")
  const riderIds = [...new Set(ownedClaims.map((c) => c.subject_id))]
  const sameBrand = catalog.boards.filter((b) => b.brand === board.brand && b.id !== board.id).sort((a, b) => b.model_year - a.model_year)
  const brandOrg = catalog.orgs.find((o) => o.name.toLowerCase().startsWith(boardBrand.toLowerCase()))

  // BUG-162: the "+ Add to my profile" CTA is shown signed out; gate it.
  const [signinPromptOpen, setSigninPromptOpen] = useState(false)
  // ── Community content state ──────────────────────────────────────────────
  const [stories, setStories] = useState<BoardStory[]>([])
  const [links, setLinks] = useState<BoardLink[]>([])
  const [imageVotes, setImageVotes] = useState<ImageVoteState>({ up: 0, flag: 0, userVote: null, userVoteId: null })
  const [boardImageUrl, setBoardImageUrl] = useState<string | null>(null)
  // Provenance when the resolved cover is a seeded placeholder (board_sources
  // kind='image'): drives the attribution caption and the Replace / Report actions.
  type SeededMeta = { source_tier: number | null; source_url: string; publisher: string; doc_title: string | null; page: number | null }
  const [seededMeta, setSeededMeta] = useState<SeededMeta | null>(null)
  // Send It DB record linked to this board (credit line + Colourways strip).
  const [senditMirror, setSenditMirror] = useState<SenditMirror | null>(null)
  const [brokenVariantKeys, setBrokenVariantKeys] = useState<Set<string>>(new Set())

  // All vote rows that carry a suggested_image_url — used to find next image after deletion
  type VoteRow = { id: string; vote: string; user_id: string; suggested_image_url?: string | null }
  const [imageVoteRows, setImageVoteRows] = useState<VoteRow[]>([])

  // Community-suggested image: most recent row with a suggested_image_url
  const suggestedImageUrl = imageVoteRows.find((r) => r.suggested_image_url)?.suggested_image_url ?? null
  // Row from the current user that has an image suggestion (enables delete)
  const myImageVoteRow = imageVoteRows.find((r) => r.user_id === activePersonId && r.suggested_image_url)

  // Priority: an explicit community suggestion, then the board's stored cover
  // (set when the board was added to the catalog), then the seeded placeholder.
  const displayImageUrl = suggestedImageUrl ?? board.image_url ?? boardImageUrl

  // A seeded placeholder is on screen: caption it and offer Replace / Report.
  const showingSeededImage = !suggestedImageUrl && !board.image_url && !!boardImageUrl && !!seededMeta
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [removingPhoto, setRemovingPhoto] = useState(false)

  // Story form state
  const [storyText, setStoryText] = useState("")
  const [storyYear, setStoryYear] = useState("")
  const [storyLocation, setStoryLocation] = useState("")
  const [storySubmitting, setStorySubmitting] = useState(false)
  const [showStoryForm, setShowStoryForm] = useState(false)
  const [richStories, setRichStories] = useState<Story[]>([])
  const [addingRichStory, setAddingRichStory] = useState(false)

  // Link form state
  const [linkUrl, setLinkUrl] = useState("")
  const [linkSubmitting, setLinkSubmitting] = useState(false)
  const [linkError, setLinkError] = useState("")
  const [showLinkForm, setShowLinkForm] = useState(false)

  // Image suggestion / upload state
  const [suggestUrl, setSuggestUrl] = useState("")
  const [suggesting, setSuggesting] = useState(false)
  const [showSuggestForm, setShowSuggestForm] = useState(false)
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const fetchedForBoard = useRef<string | null>(null)

  // Load community content + board image on mount
  useEffect(() => {
    if (fetchedForBoard.current === boardId) return
    fetchedForBoard.current = boardId

    supabase.from("board_stories").select("*").eq("board_id", boardId).order("created_at", { ascending: false })
      .then(({ data }) => data && setStories(data as BoardStory[]))

    supabase.from("board_links").select("*").eq("board_id", boardId).order("created_at", { ascending: false })
      .then(({ data }) => data && setLinks(data as BoardLink[]))

    supabase.from("board_image_votes").select("id, vote, user_id, suggested_image_url").eq("board_id", boardId).order("created_at", { ascending: false })
      .then(({ data }) => {
        if (!data) return
        const rows = data as VoteRow[]
        const up = rows.filter((v) => v.vote === "up").length
        const flag = rows.filter((v) => v.vote === "flag").length
        const mine = rows.find((v) => v.user_id === activePersonId)
        setImageVotes({ up, flag, userVote: (mine?.vote as "up" | "flag") ?? null, userVoteId: mine?.id ?? null })
        setImageVoteRows(rows)
      })

    // skip_community: this page resolves the community suggestion itself (above),
    // so the route returns the seeded placeholder only (there is no live lookup).
    fetch(`/api/board-image?brand=${encodeURIComponent(boardBrand)}&model=${encodeURIComponent(boardModel)}&year=${boardYear}&board_id=${encodeURIComponent(boardId)}&skip_community=1`)
      .then((r) => r.json())
      .then(({ url, source, link, publisher, doc_title, page, source_tier }) => {
        if (!url || source !== "seeded") return
        setBoardImageUrl(url)
        setSeededMeta({ source_tier: source_tier ?? null, source_url: link, publisher: publisher ?? "", doc_title: doc_title ?? null, page: page ?? null })
      })
      .catch(() => {})

    // Send It DB link: mirror read only, no upstream call; null when unlinked or dark.
    setSenditMirror(null)
    fetch(`/api/senditdb/board?board_id=${encodeURIComponent(boardId)}`)
      .then((r) => r.json())
      .then(({ mirror }) => { if (mirror) setSenditMirror(mirror as SenditMirror) })
      .catch(() => {})

    fetch(`/api/stories?board_id=${boardId}&limit=50`)
      .then((r) => r.json())
      .then((data) => { if (Array.isArray(data)) setRichStories(data as Story[]) })
  }, [boardId, boardBrand, boardModel, boardYear, activePersonId])

  // ── Handlers ─────────────────────────────────────────────────────────────

  async function handleStorySubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!storyText.trim() || storySubmitting) return
    setStorySubmitting(true)
    const { data, error } = await supabase.from("board_stories").insert({
      board_id: boardId,
      user_id: activePersonId,
      story_text: storyText.trim(),
      year_ridden: storyYear ? parseInt(storyYear) : null,
      location: storyLocation.trim() || null,
    }).select().single()
    if (!error && data) {
      setStories((prev) => [data as BoardStory, ...prev])
      setStoryText(""); setStoryYear(""); setStoryLocation("")
      setShowStoryForm(false)
    }
    setStorySubmitting(false)
  }

  async function handleLinkSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!linkUrl.trim() || linkSubmitting) return
    setLinkSubmitting(true)
    setLinkError("")
    try {
      const res = await fetch("/api/boards/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ board_id: boardId, url: linkUrl.trim() }),
      })
      const data = await res.json()
      if (!res.ok) { setLinkError(data.error ?? "Something went wrong"); return }
      setLinks((prev) => [data as BoardLink, ...prev])
      setLinkUrl("")
      setShowLinkForm(false)
    } catch {
      setLinkError("Network error — try again")
    } finally {
      setLinkSubmitting(false)
    }
  }

  async function handleVote(vote: "up" | "flag") {
    if (!isAuth) return
    if (imageVotes.userVote === vote) {
      if (imageVotes.userVoteId) {
        await supabase.from("board_image_votes").delete().eq("id", imageVotes.userVoteId)
        setImageVotes((v) => ({ ...v, [vote]: v[vote] - 1, userVote: null, userVoteId: null }))
      }
      return
    }
    const prev = imageVotes.userVote
    const { data } = await supabase.from("board_image_votes").upsert(
      { board_id: boardId, user_id: activePersonId, vote },
      { onConflict: "board_id,user_id" }
    ).select("id").single()
    setImageVotes((v) => ({
      up:   vote === "up"   ? v.up + 1   : prev === "up"   ? v.up - 1   : v.up,
      flag: vote === "flag" ? v.flag + 1 : prev === "flag" ? v.flag - 1 : v.flag,
      userVote: vote,
      userVoteId: (data as { id: string } | null)?.id ?? v.userVoteId,
    }))
  }

  // "Report this image" on a seeded placeholder: a flag vote on the board image
  // (board_image_votes, surfaced at /admin/board-images). Signed out, prompt sign-in.
  async function handleReportImage() {
    if (!isAuth) { setSigninPromptOpen(true); return }
    if (imageVotes.userVote !== "flag") await handleVote("flag")
    addToast("Thanks. We will review this image.", "info")
  }

  // "Replace with your photo": open the existing upload / link form.
  function handleReplaceImage() {
    if (!isAuth) { setSigninPromptOpen(true); return }
    setShowSuggestForm(true)
    setPhotoError(null)
  }

  // Saves a permanent image URL to board_image_votes and updates display
  async function saveImageUrl(permanentUrl: string) {
    const { data, error } = await supabase.from("board_image_votes").upsert(
      { board_id: boardId, user_id: activePersonId, vote: "up", suggested_image_url: permanentUrl },
      { onConflict: "board_id,user_id" }
    ).select("id, vote, user_id, suggested_image_url").single()
    if (!error && data) {
      // Merge/replace the current user's row in imageVoteRows and sort it to front
      setImageVoteRows((prev) => {
        const without = prev.filter((r) => r.user_id !== activePersonId)
        return [data as VoteRow, ...without]
      })
      // Drop the stale localStorage cover cache so the brand index and catalog
      // tiles pick up the new image on their next mount.
      clearBoardImageCache(boardId)
    }
  }

  // Remove the current user's suggested image (clears it, keeps their vote row)
  async function handleRemovePhoto() {
    if (!myImageVoteRow || removingPhoto) return
    setRemovingPhoto(true)
    const { error } = await supabase.from("board_image_votes")
      .update({ suggested_image_url: null })
      .eq("id", myImageVoteRow.id)
    if (!error) {
      setImageVoteRows((prev) =>
        prev.map((r) => r.id === myImageVoteRow.id ? { ...r, suggested_image_url: null } : r)
      )
      // Bust the stale cover cache so the brand index and catalog tiles stop
      // showing the removed image on their next mount (the board page itself
      // already falls back to displayImageUrl). board_image_votes no longer
      // carries the URL, so the bulk /api/board-image/list map omits it too.
      clearBoardImageCache(boardId)
    }
    setRemovingPhoto(false)
  }

  // URL submission — archives the image to Supabase Storage first so it never expires
  async function handleSuggestImage(e: React.FormEvent) {
    e.preventDefault()
    if (!suggestUrl.trim() || suggesting) return
    setSuggesting(true)
    setPhotoError(null)
    try {
      const res = await fetch("/api/boards/archive-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: suggestUrl.trim(), board_id: boardId }),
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

  // File upload — uploads directly to Supabase Storage from the browser
  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 10 * 1024 * 1024) {
      setPhotoError("File too large — max 10 MB")
      return
    }
    if (!file.type.startsWith("image/")) {
      setPhotoError("Please select an image file")
      return
    }
    setUploadingPhoto(true)
    setPhotoError(null)
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "jpg"
      const path = `boards/${boardId}/${activePersonId}-${Date.now()}.${ext}`
      const { data: uploadData, error: uploadError } = await supabase.storage
        .from("board-images")
        .upload(path, file, { contentType: file.type, upsert: false })
      if (uploadError || !uploadData) throw new Error(uploadError?.message ?? "Upload failed")
      const { data: { publicUrl } } = supabase.storage.from("board-images").getPublicUrl(uploadData.path)
      await saveImageUrl(publicUrl)
      setShowSuggestForm(false)
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "Upload failed")
    } finally {
      setUploadingPhoto(false)
      // Reset the file input so the same file can be re-selected if needed
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  const initials = (name: string) => name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()

  return (
    <div className="min-h-screen bg-background text-foreground">
      <Nav />

      {addingRichStory && board && (
        <AddStoryModal
          onClose={() => setAddingRichStory(false)}
          onSaved={(s) => { setRichStories((prev) => [s, ...prev]); setAddingRichStory(false) }}
          defaults={{ boardId: board.id }}
        />
      )}

      {signinPromptOpen && <SignInPrompt onClose={() => setSigninPromptOpen(false)} />}

      {/* Image lightbox */}
      {lightboxOpen && displayImageUrl && (
        <ImageLightbox
          src={displayImageUrl}
          alt={`${boardBrand} ${boardModel}`}
          onClose={() => setLightboxOpen(false)}
        />
      )}
      <div className="max-w-5xl mx-auto px-4 py-8">

        {/* Breadcrumb. The brand crumb returns to the brand's board list on the
            catalog (requirement 3), not the brand org page — that page is still
            reachable from the "Brand" sidebar card below. */}
        <div className="text-xs text-muted mb-6">
          <CommunityLink href="/boards" className="hover:text-foreground">Boards</CommunityLink>
          <span className="mx-2">/</span>
          <CommunityLink href={`/boards?brand=${encodeURIComponent(boardBrand)}`} className="hover:text-foreground">{boardBrand}</CommunityLink>
          <span className="mx-2">/</span>
          <span className="text-muted">{boardModel}</span>
        </div>

        {/* Header */}
        <div className="bg-surface border border-border-default rounded-xl p-6 mb-6">
          <div className="flex items-start gap-5">
            {/* Board image with vote buttons */}
            <div className="shrink-0">
              {displayImageUrl ? (
                <button
                  onClick={() => setLightboxOpen(true)}
                  className="block w-24 h-24 rounded-lg overflow-hidden focus:outline-none focus:ring-2 focus:ring-blue-500 group relative"
                  title="Click to enlarge"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={displayImageUrl}
                    alt={`${boardBrand} ${boardModel}`}
                    className="w-full h-full object-cover bg-surface-hover transition-transform group-hover:scale-105"
                    onError={(e) => { (e.target as HTMLImageElement).closest("button")!.style.display = "none" }}
                  />
                  <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                    <span className="opacity-0 group-hover:opacity-100 text-white text-xs font-medium transition-opacity drop-shadow">⤢ enlarge</span>
                  </div>
                </button>
              ) : (
                <div className="w-24 h-24 rounded-lg bg-surface-2 border border-border-default flex items-center justify-center">
                  <BrandMark size={44} color="var(--muted)" dotColor="var(--muted)" className="opacity-30" />
                </div>
              )}
              {/* Phase 2: "View in catalogue" pointer to where this year's graphic lives */}
              <BoardImageCatalogueLink sources={boardSources} />
              {/* Image vote buttons */}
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
              {/* Remove my photo — only shown to the user who submitted it */}
              {isAuth && myImageVoteRow && (
                <div className="mt-1.5 flex justify-center">
                  <button
                    onClick={handleRemovePhoto}
                    disabled={removingPhoto}
                    title="Remove the photo you suggested"
                    className="text-[10px] text-muted hover:text-red-400 transition-colors disabled:opacity-50"
                  >
                    {removingPhoto ? "removing…" : "remove my photo"}
                  </button>
                </div>
              )}
              {/* Seeded placeholder: attribution + Replace / Report (D5, D6) */}
              {showingSeededImage && seededMeta && (
                <div className="mt-1.5 w-24 text-center leading-tight space-y-1">
                  <a
                    href={seededMeta.source_url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    title="Image source. Opens the page this picture comes from."
                    className="block text-[10px] text-muted hover:text-foreground transition-colors break-words"
                  >
                    {seededCaption(seededMeta)} ↗
                  </a>
                  <button
                    onClick={handleReplaceImage}
                    className="block w-full text-[10px] text-accent-strong hover:underline"
                  >
                    Replace with your photo
                  </button>
                  <button
                    onClick={handleReportImage}
                    disabled={imageVotes.userVote === "flag"}
                    className="block w-full text-[10px] text-muted hover:text-red-400 transition-colors disabled:opacity-60 disabled:hover:text-muted"
                  >
                    {imageVotes.userVote === "flag" ? "Reported" : "Report this image"}
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-xs text-muted uppercase tracking-widest">Snowboard</span>
                {board!.shape && <span className="text-xs text-muted">· {board!.shape}</span>}
              </div>
              <h1 className="text-2xl font-bold text-foreground">{boardBrand} {boardModel}</h1>
              <p className="text-muted text-sm mt-1">{boardYear}</p>
              {senditMirror && (
                <p className="text-[11px] text-muted mt-1">
                  <a
                    href={senditMirror.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-foreground transition-colors"
                  >
                    Board details via Send It DB ↗
                  </a>
                </p>
              )}
              {addedByPerson && (
                <p className="text-[10px] text-muted mt-1">
                  Added by{" "}
                  <Link
                    href={personLink(addedByPerson)}
                    className="hover:text-foreground transition-colors"
                  >
                    {addedByPerson.display_name}
                  </Link>
                </p>
              )}

              <div className="mt-4 flex gap-6">
                <div>
                  <div className="font-bold text-foreground text-xl">{riderIds.length}</div>
                  <div className="text-muted text-xs">riders</div>
                </div>
                {stories.length > 0 && (
                  <>
                    <div className="w-px bg-border-default" />
                    <div>
                      <div className="font-bold text-foreground text-xl">{stories.length}</div>
                      <div className="text-muted text-xs">stories</div>
                    </div>
                  </>
                )}
                {board!.shape && (
                  <>
                    <div className="w-px bg-border-default" />
                    <div>
                      <div className="font-bold text-foreground text-base capitalize">{board!.shape.replace("-", " ")}</div>
                      <div className="text-muted text-xs">shape</div>
                    </div>
                  </>
                )}
              </div>

              {/* Photo upload / URL suggestion */}
              {isAuth && (
                <div className="mt-3">
                  {/* Hidden file input */}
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
                      {/* Upload button */}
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

                      {/* Divider */}
                      <div className="flex items-center gap-2 text-[10px] text-muted">
                        <div className="flex-1 h-px bg-border-default" />
                        <span>or paste an image URL</span>
                        <div className="flex-1 h-px bg-border-default" />
                      </div>

                      {/* URL form */}
                      <form onSubmit={handleSuggestImage} className="flex gap-2">
                        <input
                          value={suggestUrl}
                          onChange={(e) => setSuggestUrl(e.target.value)}
                          placeholder="https://…"
                          className="flex-1 bg-surface-hover border border-border-default rounded-lg px-3 py-1.5 text-xs text-foreground placeholder-zinc-600 outline-none focus:border-blue-600"
                        />
                        <button
                          type="submit"
                          disabled={suggesting || uploadingPhoto || !suggestUrl.trim()}
                          className="px-3 py-1.5 rounded-lg bg-[#1C1917] text-white text-xs font-medium hover:bg-[#292524] disabled:opacity-50 transition-colors"
                        >
                          {suggesting ? "Saving…" : "Save"}
                        </button>
                      </form>

                      {/* Error */}
                      {photoError && (
                        <p className="text-xs text-red-400">{photoError}</p>
                      )}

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
        </div>

        {/* ── Colourways from Send It DB (D26) ─────────────────────────────── */}
        {senditMirror && senditMirror.variants.some((v) => !brokenVariantKeys.has(v.key)) && (
          <div className="bg-surface border border-border-default rounded-xl p-4 mb-6">
            <div className="flex items-baseline justify-between gap-3 mb-3">
              <h2 className="text-sm font-semibold text-foreground">Colourways</h2>
              <a
                href={senditMirror.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] text-muted hover:text-foreground transition-colors"
              >
                {SENDIT_CREDIT} ↗
              </a>
            </div>
            <div className="flex gap-3 overflow-x-auto pb-1">
              {senditMirror.variants
                .filter((v) => !brokenVariantKeys.has(v.key))
                .map((v) => (
                  <a
                    key={v.key}
                    href={v.url || senditMirror.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 w-24 group"
                    title={`${v.name}, on Send It DB`}
                  >
                    {v.thumbUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={v.thumbUrl}
                        alt={`${boardBrand} ${boardModel} ${v.name}`}
                        className="w-24 h-24 rounded-lg object-contain bg-surface-hover"
                        loading="lazy"
                        onError={() => setBrokenVariantKeys((prev) => new Set(prev).add(v.key))}
                      />
                    ) : (
                      <div className="w-24 h-24 rounded-lg bg-surface-2 flex items-center justify-center p-2 text-center text-[11px] text-muted">
                        {v.name}
                      </div>
                    )}
                    <div className="mt-1 text-[11px] text-muted group-hover:text-foreground transition-colors truncate text-center">
                      {v.name}
                    </div>
                  </a>
                ))}
            </div>
          </div>
        )}

        {/* ── Documented in (catalog provenance) ────────────────────────────── */}
        <BoardSources boardId={board.id} sources={boardSources} />

        <div className="grid grid-cols-1 md:grid-cols-[1fr_240px] gap-6">
          <div className="space-y-8">

            {/* Stories lead the page; the owner roster and podcast mentions sit
                below them so a long mention list never buries a story. */}
            {/* ── Rich Stories ──────────────────────────────────────────────── */}
            {(richStories.length > 0 || isAuth) && (
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-xs font-semibold text-muted uppercase tracking-widest">Stories</h2>
                  {isAuth && (
                    <button onClick={() => setAddingRichStory(true)} className="text-xs text-violet-400 hover:text-violet-300 transition-colors">
                      ✍ Add a story
                    </button>
                  )}
                </div>
                {richStories.length === 0 ? (
                  <div className="py-6 text-center border border-dashed border-border-default rounded-xl">
                    <div className="text-xs text-muted">No stories yet.</div>
                    <button onClick={() => setAddingRichStory(true)} className="text-xs text-violet-400 hover:text-violet-300 transition-colors mt-1">
                      Be the first to share one →
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {richStories.map((s) => (
                      <RichStoryCard
                        key={s.id}
                        story={s}
                        isOwn={s.author_id === activePersonId}
                        onDelete={(sid) => setRichStories((prev) => prev.filter((x) => x.id !== sid))}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ── Rider Stories ─────────────────────────────────────────────── */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-xs font-semibold text-muted uppercase tracking-widest">Rider stories</h2>
                {isAuth && !showStoryForm && (
                  <button onClick={() => setShowStoryForm(true)} className="text-xs text-blue-400 hover:text-blue-300 transition-colors">
                    + Add your story
                  </button>
                )}
              </div>

              {isAuth && showStoryForm && (
                <form onSubmit={handleStorySubmit} className="mb-4 bg-surface border border-border-default rounded-xl p-4 space-y-3">
                  <textarea
                    value={storyText}
                    onChange={(e) => setStoryText(e.target.value)}
                    placeholder="Share a memory of riding this board…"
                    rows={4}
                    maxLength={2000}
                    required
                    className="w-full bg-surface-hover border border-border-default rounded-lg px-3 py-2 text-sm text-foreground placeholder-zinc-600 outline-none focus:border-blue-600 resize-none"
                  />
                  <div className="flex gap-2">
                    <input
                      type="number"
                      value={storyYear}
                      onChange={(e) => setStoryYear(e.target.value)}
                      placeholder="Year (optional)"
                      min={1960}
                      max={new Date().getFullYear() + 1}
                      className="w-36 bg-surface-hover border border-border-default rounded-lg px-3 py-1.5 text-xs text-foreground placeholder-zinc-600 outline-none focus:border-blue-600"
                    />
                    <input
                      value={storyLocation}
                      onChange={(e) => setStoryLocation(e.target.value)}
                      placeholder="Location (optional)"
                      maxLength={120}
                      className="flex-1 bg-surface-hover border border-border-default rounded-lg px-3 py-1.5 text-xs text-foreground placeholder-zinc-600 outline-none focus:border-blue-600"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button type="submit" disabled={storySubmitting || !storyText.trim()} className="px-4 py-1.5 rounded-lg bg-[#1C1917] text-white text-xs font-medium hover:bg-[#292524] disabled:opacity-50 transition-colors">
                      {storySubmitting ? "Saving…" : "Save story"}
                    </button>
                    <button type="button" onClick={() => setShowStoryForm(false)} className="px-3 py-1.5 text-xs text-muted hover:text-foreground transition-colors">
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {stories.length === 0 && !showStoryForm ? (
                <div className="py-8 text-center border border-dashed border-border-default rounded-xl">
                  <div className="text-sm text-muted mb-1">No stories yet</div>
                  {isAuth
                    ? <button onClick={() => setShowStoryForm(true)} className="text-xs text-blue-400 hover:text-blue-300 transition-colors">Be the first to share a memory →</button>
                    : <div className="text-xs text-muted"><Link href="/auth/signin" className="text-blue-400 hover:text-blue-300">Sign in</Link> to share your story</div>
                  }
                </div>
              ) : (
                <div className="space-y-3">
                  {stories.map((story) => (
                    <StoryCard
                      key={story.id}
                      story={story}
                      authorName={catalog.people.find((p) => p.id === story.user_id)?.display_name ?? "Rider"}
                      isOwn={story.user_id === activePersonId}
                      onDelete={(sid) => setStories((prev) => prev.filter((s) => s.id !== sid))}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Riders list */}
            <div>
              <h2 className="text-xs font-semibold text-muted uppercase tracking-widest mb-3">
                Riders who owned this board
              </h2>
              {riderIds.length === 0 ? (
                <div className="text-sm text-muted py-8 text-center border border-dashed border-border-default rounded-xl">
                  No riders documented yet.
                </div>
              ) : (
                <div className="space-y-2">
                  {riderIds.map((rid) => {
                    const person = catalog.people.find((p) => p.id === rid)
                    if (!person) return null
                    const claim = ownedClaims.find((c) => c.subject_id === rid)
                    return (
                      <CommunityLink key={rid} href={personLink(rid)}>
                        <div className="flex items-center gap-3 px-4 py-3 bg-surface border border-border-default rounded-xl hover:border-border-default transition-all group">
                          <div className="w-9 h-9 rounded-full bg-[#1C1917] flex items-center justify-center text-sm font-bold text-foreground shrink-0">
                            {initials(person.display_name)}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium text-foreground group-hover:text-blue-300 transition-colors">
                              {person.display_name}
                            </div>
                            {person.birth_year && <div className="text-xs text-muted">b. {person.birth_year}</div>}
                          </div>
                          {claim && <div className="text-xs text-muted shrink-0">{formatDateRange(claim.start_date, claim.end_date)}</div>}
                          {claim?.confidence === "documented" && (
                            <div className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-800/40 shrink-0">doc</div>
                          )}
                        </div>
                      </CommunityLink>
                    )
                  })}
                </div>
              )}
            </div>

            <EntityMentions subjectType="board" subjectId={board.id} />

            {/* ── Links ─────────────────────────────────────────────────────── */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-xs font-semibold text-muted uppercase tracking-widest">Links</h2>
                {isAuth && !showLinkForm && (
                  <button onClick={() => setShowLinkForm(true)} className="text-xs text-blue-400 hover:text-blue-300 transition-colors">
                    + Add a link
                  </button>
                )}
              </div>

              {isAuth && showLinkForm && (
                <form onSubmit={handleLinkSubmit} className="mb-4">
                  <div className="flex gap-2">
                    <input
                      value={linkUrl}
                      onChange={(e) => { setLinkUrl(e.target.value); setLinkError("") }}
                      placeholder="eBay listing, magazine scan, YouTube review…"
                      type="url"
                      required
                      className="flex-1 bg-surface-hover border border-border-default rounded-lg px-3 py-2 text-sm text-foreground placeholder-zinc-600 outline-none focus:border-blue-600"
                    />
                    <button type="submit" disabled={linkSubmitting} className="px-4 py-2 rounded-lg bg-[#1C1917] text-white text-xs font-medium hover:bg-[#292524] disabled:opacity-50 transition-colors shrink-0">
                      {linkSubmitting ? "Fetching…" : "Add"}
                    </button>
                    <button type="button" onClick={() => { setShowLinkForm(false); setLinkError("") }} className="px-2 py-2 text-xs text-muted hover:text-foreground transition-colors">
                      Cancel
                    </button>
                  </div>
                  {linkError && <p className="mt-1.5 text-xs text-red-400">{linkError}</p>}
                  {linkSubmitting && <p className="mt-1.5 text-xs text-muted">Fetching preview from URL…</p>}
                </form>
              )}

              {links.length === 0 && !showLinkForm ? (
                <div className="py-8 text-center border border-dashed border-border-default rounded-xl">
                  <div className="text-sm text-muted mb-1">No links yet</div>
                  {isAuth
                    ? <button onClick={() => setShowLinkForm(true)} className="text-xs text-blue-400 hover:text-blue-300 transition-colors">Add an eBay listing, magazine scan, or review →</button>
                    : <div className="text-xs text-muted"><Link href="/auth/signin" className="text-blue-400 hover:text-blue-300">Sign in</Link> to add a link</div>
                  }
                </div>
              ) : (
                <div className="space-y-2">
                  {links.map((link) => (
                    <LinkCard
                      key={link.id}
                      link={link}
                      isOwn={link.user_id === activePersonId}
                      onDelete={(lid) => setLinks((prev) => prev.filter((l) => l.id !== lid))}
                    />
                  ))}
                </div>
              )}
            </div>

          </div>

          {/* Sidebar */}
          <div className="space-y-4">
            {brandOrg && (
              <div className="bg-surface border border-border-default rounded-xl p-4">
                <div className="text-xs font-semibold text-muted uppercase tracking-widest mb-3">Brand</div>
                <CommunityLink href={`/brands/${orgSlug(brandOrg)}`}>
                  <div className="flex items-center gap-2 hover:text-blue-300 transition-colors">
                    <div className="w-7 h-7 rounded bg-surface-active border border-border-default flex items-center justify-center text-xs font-bold text-muted">
                      {brandOrg.name[0]}
                    </div>
                    <div>
                      <div className="text-sm text-foreground">{brandOrg.name}</div>
                      {brandOrg.founded_year && <div className="text-[11px] text-muted">est. {brandOrg.founded_year}</div>}
                    </div>
                  </div>
                </CommunityLink>
              </div>
            )}

            {sameBrand.length > 0 && (
              <div className="bg-surface border border-border-default rounded-xl p-4">
                <div className="text-xs font-semibold text-muted uppercase tracking-widest mb-3">
                  Other {boardBrand} models
                </div>
                <div className="space-y-2">
                  {sameBrand.slice(0, 6).map((b) => {
                    const ownerCount = catalog.claims.filter((c) => c.object_id === b.id && c.predicate === "owned_board").length
                    return (
                      <CommunityLink key={b.id} href={`/boards/${boardSlug(b)}`}>
                        <div className="flex items-center justify-between py-1.5 hover:text-blue-300 transition-colors group">
                          <div>
                            <div className="text-sm text-foreground group-hover:text-blue-300">{b.model}</div>
                            <div className="text-[11px] text-muted">&apos;{String(b.model_year).slice(2)}</div>
                          </div>
                          {ownerCount > 0 && <div className="text-[10px] text-muted">{ownerCount} rider{ownerCount !== 1 ? "s" : ""}</div>}
                        </div>
                      </CommunityLink>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="bg-surface border border-border-default rounded-xl p-4">
              <div className="text-xs font-semibold text-muted uppercase tracking-widest mb-2">Add to profile</div>
              <p className="text-xs text-muted mb-3">Did you ride this board?</p>
              {isAuth ? (
                <CommunityLink href="/profile">
                  <button className="w-full px-3 py-2 bg-[#1C1917] rounded-lg text-xs text-white font-medium hover:bg-[#292524] transition-colors">
                    + Add to my profile
                  </button>
                </CommunityLink>
              ) : (
                <button
                  onClick={() => setSigninPromptOpen(true)}
                  className="w-full px-3 py-2 bg-[#1C1917] rounded-lg text-xs text-white font-medium hover:bg-[#292524] transition-colors"
                >
                  + Add to my profile
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
