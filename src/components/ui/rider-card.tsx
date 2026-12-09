"use client"

import { useArchiveSummary } from "@/lib/use-archive-summary"
import { useState, useRef, useEffect } from "react"
import type { Claim, Person, MembershipState } from "@/types"
import type { ProfileLink } from "@/types"
import { getLinkIcon } from "@/components/ui/edit-profile-modal"
import { ImageLightbox } from "@/components/ui/image-lightbox"
import { supabase } from "@/lib/supabase"
import { useLineageStore } from "@/store/lineage-store"
import { usePersonHref } from "@/lib/use-person-href"
import { memberBadgeFor } from "@/components/ui/member-badge"
import Link from "next/link"

// ── Card themes ───────────────────────────────────────────────────────────────

const THEMES = {
  alpine: {
    label: "Alpine",
    grad: ["#0c1e4a", "#071428", "#050d1a"],
    accent: "#3b82f6",
  },
  forest: {
    label: "Forest",
    grad: ["#052e16", "#031a0e", "#020c07"],
    accent: "#34d399",
  },
  crimson: {
    label: "Crimson",
    grad: ["#3f0d0d", "#260707", "#160404"],
    accent: "#f87171",
  },
  midnight: {
    label: "Midnight",
    grad: ["#1a1a2e", "#16213e", "#0f3460"],
    accent: "#a78bfa",
  },
  slate: {
    label: "Slate",
    grad: ["#1e2130", "#151820", "#0d0f14"],
    accent: "#94a3b8",
  },
} as const

// ── Mountain SVG header illustration ─────────────────────────────────────────

function MountainHeader({ accent }: { accent: string }) {
  return (
    <svg
      viewBox="0 0 400 140"
      preserveAspectRatio="xMidYMid slice"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
    >
      {/* Sky stars */}
      {[[30,18],[85,10],[165,20],[265,8],[345,15],[385,6]].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={1.2} fill="rgba(255,255,255,0.45)" />
      ))}
      {/* Ridges back → front */}
      <path d="M0 100 L40 60 L80 80 L130 38 L175 68 L225 28 L275 58 L325 43 L375 63 L400 50 L400 140 L0 140Z"
        fill="rgba(255,255,255,0.04)" />
      <path d="M0 115 L30 80 L70 96 L115 58 L165 84 L215 48 L265 74 L315 57 L365 77 L400 64 L400 140 L0 140Z"
        fill="rgba(255,255,255,0.07)" />
      <path d="M0 130 L22 102 L58 114 L95 76 L145 102 L195 68 L245 90 L295 73 L345 92 L382 78 L400 86 L400 140 L0 140Z"
        fill="rgba(255,255,255,0.11)" />
      {/* Snow caps */}
      <path d="M122 41 L130 26 L138 41Z" fill="rgba(255,255,255,0.65)" />
      <path d="M216 31 L225 16 L234 31Z" fill="rgba(255,255,255,0.60)" />
      <path d="M315 46 L323 32 L331 46Z" fill="rgba(255,255,255,0.55)" />
      {/* Bottom accent glow */}
      <defs>
        <radialGradient id="rg" cx="50%" cy="100%" r="60%">
          <stop offset="0%" stopColor={accent} stopOpacity="0.18" />
          <stop offset="100%" stopColor={accent} stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect x="0" y="60" width="400" height="80" fill="url(#rg)" />
    </svg>
  )
}

// ── Stat cell ─────────────────────────────────────────────────────────────────

function Stat({ value, label, note, onClick }: { value: string | number; label: string; note?: string; onClick?: () => void }) {
  const inner = (
    <>
      <span className="text-xl font-bold text-foreground leading-none tabular-nums">{value}</span>
      <span className="text-[9px] text-muted uppercase tracking-widest mt-1"
        style={{ fontFamily: "var(--font-body)" }}>
        {label}
      </span>
      {note && (
        <span className="text-[9px] text-muted mt-0.5 leading-tight" style={{ fontFamily: "var(--font-body)" }}>
          {note}
        </span>
      )}
    </>
  )
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="flex flex-col items-center justify-center py-3 px-1 bg-surface-hover hover:bg-surface-active transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
      >
        {inner}
      </button>
    )
  }
  return (
    <div className="flex flex-col items-center justify-center py-3 px-1 bg-surface-hover">
      {inner}
    </div>
  )
}

// ── Upload helper shared by avatar + card bg ──────────────────────────────────

async function uploadToStorage(file: File, path: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from("board-images")
    .upload(path, file, { contentType: file.type, upsert: false })
  if (error || !data) throw new Error(error?.message ?? "Upload failed")
  const { data: { publicUrl } } = supabase.storage.from("board-images").getPublicUrl(data.path)
  return publicUrl
}

// ── RiderCard ─────────────────────────────────────────────────────────────────

interface Place { id: string; name: string }

export interface RiderCardProps {
  person: Partial<Person> & { display_name?: string }
  claims: Claim[]
  membership: MembershipState
  homeResort?: Place | null
  isOwn?: boolean
  userId?: string
  onEdit?: () => void
  /** Opens the Timeline video. Omit to hide the button (non-members, or a
   *  member who turned it off for visitors). */
  onPlayTimeline?: () => void
  onMemberCard?: () => void
  /** Public card URL for the tier pill on a non-owner profile (Curated Member
   *  Profile T5). When set and onMemberCard is absent, the pill links here so a
   *  visitor's tap lands on the member's shareable card instead of a dead pill. */
  memberCardHref?: string
  /** When provided, the Boards / Places / Events stat tiles become clickable and
   *  call this with the matching FeedView filter category (BUG-034). Omit to
   *  render the tiles as static cells (for example on the public profile). */
  onStatClick?: (category: "gear" | "places" | "events") => void
}

export function RiderCard({
  person,
  claims,
  membership,
  homeResort,
  isOwn,
  userId,
  onEdit,
  onPlayTimeline,
  onMemberCard,
  memberCardHref,
  onStatClick,
}: RiderCardProps) {
  const { setProfileOverride } = useLineageStore()
  const personLink = usePersonHref()

  // Stats: distinct claimed objects, plus the places / events / boards named
  // alongside this rider in their FNRad Archive stories. A story mention is not
  // a claim (being named in a story about Baker is not "rode at Baker"), so the
  // tile says how many came from the archive.
  const archive = useArchiveSummary("person", person.id)
  const named = archive?.inArchive ? archive.named : undefined
  const tally = (claimed: string[], fromStories: string[] = []) => {
    const own = new Set(claimed)
    const extra = new Set(fromStories.filter((id) => !own.has(id)))
    return { total: own.size + extra.size, fromStories: extra.size }
  }
  const boards = tally(claims.filter((c) => c.predicate === "owned_board").map((c) => c.object_id), named?.boards)
  const places = tally(
    claims.filter((c) => ["rode_at", "worked_at"].includes(c.predicate)).map((c) => c.object_id),
    named?.places,
  )
  const events = tally(
    claims.filter((c) => ["competed_at", "spectated_at", "organized_at"].includes(c.predicate)).map((c) => c.object_id),
    named?.events,
  )
  const storyNote = (t: { fromStories: number }) => (t.fromStories > 0 ? `${t.fromStories} from FNRad` : undefined)
  const yearsRiding = person.riding_since
    ? new Date().getFullYear() - person.riding_since
    : null

  // Card theme — fixed to alpine; tint picker removed per product direction.
  const t = THEMES.alpine

  // ── Avatar ────────────────────────────────────────────────────────────────
  const [avatarUrl, setAvatarUrl] = useState<string | null>(
    (person as Person).avatar_url ?? null
  )
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [avatarError, setAvatarError]         = useState<string | null>(null)
  const [avatarLightbox, setAvatarLightbox]   = useState(false)
  const avatarInputRef = useRef<HTMLInputElement>(null)

  // Sync when profileOverride loads from DB after async auth (e.g. fresh session in Safari)
  useEffect(() => {
    const url = (person as Person).avatar_url ?? null
    if (url) setAvatarUrl(url)
  }, [(person as Person).avatar_url]) // eslint-disable-line react-hooks/exhaustive-deps

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file || !userId) return
    if (file.size > 5 * 1024 * 1024) { setAvatarError("Max 5 MB"); return }
    if (!file.type.startsWith("image/")) { setAvatarError("Images only"); return }
    setUploadingAvatar(true)
    setAvatarError(null)
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "jpg"
      const url = await uploadToStorage(file, `avatars/${userId}-${Date.now()}.${ext}`)
      await supabase.from("profiles").update({ avatar_url: url }).eq("id", userId)
      setAvatarUrl(url)
      setProfileOverride({ avatar_url: url })
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "Upload failed")
    } finally {
      setUploadingAvatar(false)
      if (avatarInputRef.current) avatarInputRef.current.value = ""
    }
  }

  // ── Card background photo ──────────────────────────────────────────────────
  const [cardBgUrl, setCardBgUrl]         = useState<string | null>(
    (person as Person).card_bg_url ?? null
  )

  // Sync when profileOverride loads from DB after async auth (e.g. fresh session in Safari)
  useEffect(() => {
    const url = (person as Person).card_bg_url ?? null
    if (url) setCardBgUrl(url)
  }, [(person as Person).card_bg_url]) // eslint-disable-line react-hooks/exhaustive-deps

  const [uploadingBg, setUploadingBg]     = useState(false)
  const [bgError, setBgError]             = useState<string | null>(null)
  const [shareCopied, setShareCopied]     = useState(false)
  const bgInputRef = useRef<HTMLInputElement>(null)

  async function handleBgUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file || !userId) return
    if (file.size > 10 * 1024 * 1024) { setBgError("Max 10 MB"); return }
    if (!file.type.startsWith("image/")) { setBgError("Images only"); return }
    setUploadingBg(true)
    setBgError(null)
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "jpg"
      const url = await uploadToStorage(file, `avatars/bg-${userId}-${Date.now()}.${ext}`)
      await supabase.from("profiles").update({ card_bg_url: url }).eq("id", userId)
      setCardBgUrl(url)
      setProfileOverride({ card_bg_url: url })
    } catch (err) {
      setBgError(err instanceof Error ? err.message : "Upload failed")
    } finally {
      setUploadingBg(false)
      if (bgInputRef.current) bgInputRef.current.value = ""
    }
  }

  async function clearCardBg() {
    if (!userId) return
    await supabase.from("profiles").update({ card_bg_url: null }).eq("id", userId)
    setCardBgUrl(null)
    setProfileOverride({ card_bg_url: undefined })
  }

  // ── Derived display values ─────────────────────────────────────────────────
  // Tier pill routes through the canonical member badge (one source of truth for
  // color/symbol/label, the BUG-099 intent) instead of a local label map.
  const badge    = memberBadgeFor(membership.tier)
  const foundingNumber = membership.tier === "founding" ? membership.founding_member_number : undefined
  const name     = person.display_name ?? "Rider"
  const initials = name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()
  const shareUrl = typeof window !== "undefined"
    ? (userId ? `${window.location.origin}${personLink(userId)}` : window.location.href)
    : ""

  const grad = `linear-gradient(170deg, ${t.grad[0]} 0%, ${t.grad[1]} 55%, ${t.grad[2]} 100%)`

  return (
    <>
      {avatarLightbox && avatarUrl && (
        <ImageLightbox
          src={avatarUrl}
          alt={name}
          hrefLabel="Open full size"
          href={avatarUrl}
          onClose={() => setAvatarLightbox(false)}
        />
      )}

      <div className="postcard rounded-2xl overflow-hidden border border-border-default shadow-xl mb-8">

        {/* ── Header / scene area ─────────────────────────────────────────── */}
        {/* No overflow:hidden on this div so the -bottom-10 avatar isn't clipped */}
        <div
          className="relative h-44 flex items-center justify-center"
          style={{ background: cardBgUrl ? "transparent" : grad }}
        >
          {cardBgUrl ? (
            /* Custom background photo */
            <div className="absolute inset-0 overflow-hidden rounded-t-2xl">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={cardBgUrl} alt="" className="absolute inset-0 w-full h-full object-cover" />
              {/* Dark vignette so avatar + controls stay readable */}
              <div className="absolute inset-0" style={{
                background: "linear-gradient(to bottom, rgba(0,0,0,0.30) 0%, rgba(0,0,0,0.55) 100%)"
              }} />
              {/* Accent colour tint at bottom edge */}
              <div className="absolute inset-0" style={{
                background: `linear-gradient(to top, ${t.accent}40 0%, transparent 55%)`
              }} />
            </div>
          ) : (
            /* Mountain SVG illustration */
            <div className="absolute inset-0 overflow-hidden rounded-t-2xl">
              <MountainHeader accent={t.accent} />
            </div>
          )}

          {/* ── Header controls (own profile only) ── */}
          {isOwn && (
            <>
              {/* Top-left: bg photo upload / clear */}
              <div className="absolute top-3 left-3 z-10 flex items-center gap-1.5">
                <input
                  ref={bgInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={handleBgUpload}
                />
                {cardBgUrl ? (
                  <button
                    onClick={clearCardBg}
                    title="Remove background photo"
                    className="flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-medium transition-colors"
                    style={{
                      background: "rgba(0,0,0,0.45)",
                      color: "rgba(255,255,255,0.75)",
                      border: "1px solid rgba(255,255,255,0.2)",
                    }}
                  >
                    ✕ photo
                  </button>
                ) : (
                  <button
                    onClick={() => bgInputRef.current?.click()}
                    disabled={uploadingBg}
                    title="Upload background photo"
                    className="flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-medium transition-colors"
                    style={{
                      background: "rgba(0,0,0,0.35)",
                      color: "rgba(255,255,255,0.65)",
                      border: "1px solid rgba(255,255,255,0.15)",
                    }}
                  >
                    {uploadingBg ? <span className="animate-pulse">uploading…</span> : "🖼 photo"}
                  </button>
                )}
                {bgError && (
                  <span className="text-[10px] text-red-400">{bgError}</span>
                )}
              </div>
            </>
          )}

          {/* ── Avatar — hangs below header into body ── */}
          <div className="absolute -bottom-10 left-1/2 -translate-x-1/2 z-10">
            {/* Avatar circle — click to lightbox if photo set */}
            <button
              type="button"
              disabled={!avatarUrl}
              onClick={() => avatarUrl && setAvatarLightbox(true)}
              className="block w-20 h-20 rounded-full border-4 overflow-hidden flex items-center justify-center select-none focus:outline-none"
              style={{
                borderColor: "var(--color-background)",
                background: `linear-gradient(145deg, ${t.accent}40, ${t.accent}10)`,
                boxShadow: `0 0 24px ${t.accent}50, 0 4px 12px rgba(0,0,0,0.4)`,
                cursor: avatarUrl ? "zoom-in" : "default",
              }}
              aria-label={avatarUrl ? "View photo" : undefined}
            >
              {avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={avatarUrl} alt={name} className="w-full h-full object-cover" />
              ) : (
                <span style={{ fontSize: 26, fontWeight: 800, color: t.accent, letterSpacing: -1, lineHeight: 1 }}>
                  {initials}
                </span>
              )}
            </button>

            {/* Avatar upload trigger (own profile) */}
            {isOwn && (
              <>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={handleAvatarUpload}
                />
                <button
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={uploadingAvatar}
                  title="Change photo"
                  className="absolute -bottom-0.5 -right-0.5 w-7 h-7 rounded-full bg-surface border border-border-default flex items-center justify-center text-xs hover:bg-surface-active transition-colors shadow-md"
                >
                  {uploadingAvatar ? <span className="animate-pulse text-[10px]">…</span> : "📷"}
                </button>
              </>
            )}
          </div>
        </div>

        {/* ── Card body ─────────────────────────────────────────────────────── */}
        <div className="pt-12 px-5 pb-5 bg-surface">

          {/* Member tier badge: canonical color/symbol/label. Owner opens the
              member-card overlay; a visitor's pill links to the public card
              (T5); with neither wiring it is a static chip. */}
          {badge && (() => {
            const pillCls = "inline-flex items-center gap-1 px-3 py-0.5 rounded-full text-[10px] font-bold tracking-widest transition-opacity"
            const pillStyle = {
              background: `${badge.color}22`,
              color: badge.color,
              border: `1px solid ${badge.color}55`,
              fontFamily: "var(--font-body)",
            } as const
            const label = (
              <>
                <span aria-hidden="true">{badge.symbol}</span>
                {badge.label.toUpperCase()} MEMBER
                {foundingNumber ? <span className="opacity-70">· #{foundingNumber} of 500</span> : null}
              </>
            )
            return (
              <div className="flex justify-center mb-2">
                {onMemberCard ? (
                  <button onClick={onMemberCard} className={`${pillCls} hover:opacity-80`} style={pillStyle}>
                    {label}
                  </button>
                ) : memberCardHref ? (
                  <Link href={memberCardHref} className={`${pillCls} hover:opacity-80`} style={pillStyle}>
                    {label}
                  </Link>
                ) : (
                  <span className={pillCls} style={pillStyle}>{label}</span>
                )}
              </div>
            )
          })()}

          {/* Name */}
          <h1 className="text-2xl font-bold text-foreground text-center leading-tight">
            {name}
          </h1>

          {/* Sub-info line */}
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 mt-1">
            {homeResort && (
              <span className="text-xs text-muted flex items-center gap-1">🏔 {homeResort.name}</span>
            )}
            {/* Precise location is owner-only (BUG-035 privacy decision). Non-owners
                fall through to birth year; the owner sees location on their own card. */}
            {isOwn && (person.city || person.region || person.country) ? (
              <span className="text-xs text-muted flex items-center gap-1">
                📍 {[person.city, person.region, person.country].filter(Boolean).join(", ")}
              </span>
            ) : person.birth_year ? (
              <span className="text-xs text-muted">b. {person.birth_year}</span>
            ) : null}
            {person.riding_since && (
              <span className="text-xs text-muted">Since {person.riding_since}</span>
            )}
          </div>

          {/* Upload errors */}
          {avatarError && (
            <p className="text-xs text-red-400 text-center mt-1">{avatarError}</p>
          )}

          {/* ── Stats row ── */}
          <div
            className="grid grid-cols-4 gap-px mt-5 rounded-xl overflow-hidden border border-border-default"
            style={{ background: "var(--color-border-default)" }}
          >
            <Stat value={boards.total} label="Boards" note={storyNote(boards)} onClick={onStatClick ? () => onStatClick("gear")   : undefined} />
            <Stat value={places.total} label="Places" note={storyNote(places)} onClick={onStatClick ? () => onStatClick("places") : undefined} />
            <Stat value={events.total} label="Events" note={storyNote(events)} onClick={onStatClick ? () => onStatClick("events") : undefined} />
            <Stat
              value={yearsRiding != null ? `${yearsRiding}y` : (person.riding_since ?? "—")}
              label="Riding"
            />
          </div>

          {/* Bio */}
          {(person as Person).bio ? (
            <p className="text-sm text-muted mt-4 leading-relaxed text-center max-w-sm mx-auto">
              {(person as Person).bio}
            </p>
          ) : isOwn ? (
            <button
              onClick={onEdit}
              className="w-full mt-4 text-xs text-muted hover:text-foreground transition-colors text-center py-1"
            >
              + Add a bio
            </button>
          ) : null}

          {/* Social links */}
          {(person as Person).links && (person as Person).links!.length > 0 && (
            <div className="flex flex-wrap justify-center gap-2 mt-4">
              {(person as Person).links!.map((link: ProfileLink, i: number) => (
                <a
                  key={i}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-hover border border-border-default rounded-lg text-xs text-muted hover:text-foreground hover:border-blue-600 transition-all"
                >
                  <span>{getLinkIcon(link.url)}</span>
                  <span>{link.label}</span>
                </a>
              ))}
            </div>
          )}

          {/* ── Action bar ── */}
          <div className="flex items-center justify-between gap-2 mt-5 pt-4 border-t border-border-default flex-wrap">
            <div className="flex gap-2 flex-wrap">
              {/* Timeline video: members only, and a member can hide it from
                  visitors. Callers decide via showTimelineVideo() and omit
                  onPlayTimeline when it should not appear. */}
              {onPlayTimeline && (
                <button
                  onClick={onPlayTimeline}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-900 text-white text-xs font-semibold hover:opacity-80 transition-opacity"
                >
                  {/* Possessive label on a non-owner card (public profile) so it does
                      not read "My Timeline" on someone else's page (BUG-035). */}
                  <span className="text-[10px]">▶</span> {isOwn ? "My Timeline" : `${name.split(" ")[0]}'s Timeline`}
                </button>
              )}
              {isOwn && (
                <button
                  onClick={onEdit}
                  className="text-xs text-muted hover:text-foreground transition-colors px-2 py-1.5 rounded hover:bg-surface-active"
                >
                  Edit profile
                </button>
              )}
            </div>

            {/* Share */}
            <button
              onClick={() => {
                navigator.clipboard.writeText(shareUrl).then(() => {
                  setShareCopied(true)
                  setTimeout(() => setShareCopied(false), 2000)
                }).catch(() => null)
              }}
              className="text-xs text-muted hover:text-foreground transition-colors px-2 py-1.5 rounded hover:bg-surface-active flex items-center gap-1"
            >
              <span>↗</span> {shareCopied ? "Copied link ✓" : "Share"}
            </button>
          </div>
        </div>

        {/* Tier accent edge (Curated Member Profile T7). A 3px line in the
            member's tier color along the card's bottom, echoing the member
            card's accent-line motif. Free riders render nothing. */}
        {badge && <div style={{ height: 3, background: badge.color }} />}
      </div>
    </>
  )
}
