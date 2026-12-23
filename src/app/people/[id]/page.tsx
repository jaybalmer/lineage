"use client"

import { use, useState, useEffect, useRef } from "react"
import { Nav } from "@/components/ui/nav"
import { CLAIMS, getPersonById, getSharedContext } from "@/lib/mock-data"
import { FeedView, type FilterType } from "@/components/feed/feed-view"
import type { EpisodeCardData } from "@/lib/episode-cards"
import { StoryCard } from "@/components/feed/story-card"
import { AddStoryModal } from "@/components/ui/add-story-modal"
import { AddPersonConnectionsPopover } from "@/components/feed/add-person-connections-popover"
import { useLineageStore } from "@/store/lineage-store"
import { getRiderTier } from "@/components/ui/rider-avatar"
import { RiderCard } from "@/components/ui/rider-card"
import { TimelinePlayer } from "@/components/ui/timeline-player"
import { showTimelineVideo } from "@/lib/timeline-video"
import { nameToSlug } from "@/lib/utils"
import { personHref } from "@/lib/entity-links"
import { useCanonicalPath } from "@/lib/use-canonical-path"
import { supabase } from "@/lib/supabase"
import Link from "next/link"
import { CommunityLink } from "@/components/ui/community-link"
import { BrandMark } from "@/components/ui/brand-mark"
import { StackTimelineToggle } from "@/components/public-timeline/stack-timeline-toggle"
import { OwnerTimelinePanel } from "@/components/profile/owner-timeline-panel"
import { PersonCredits, usePersonCredits } from "@/components/profile/person-credits"
import { PersonIntroduction, usePersonIntroductions } from "@/components/profile/person-introduction"
import { PersonResults, usePersonResults } from "@/components/profile/person-results"
import { LINKER_ADDED_BY } from "@/lib/linker-marker"
import { MemberCuratedSections } from "@/components/profile/member-curated-sections"
import { ArchivePathLink } from "@/components/fnrad/archive-path-link"
import { MagazineLinkCard } from "@/components/magazines/magazine-link-card"
import { CollectiveGraphLink } from "@/components/collective/collective-graph-link"
import { InviteRiderModal } from "@/components/ui/invite-rider-modal"
import { HelpConnectCard } from "@/components/ui/help-connect-card"
import { isInvitableNodeStatus, isInvitablePerson, trackInviteEvent } from "@/lib/invite-tracking"
import { EQUITY_SNAPSHOT_LABEL } from "@/lib/equity-offer"
import { isAuthUser } from "@/store/lineage-store"
import { notFound, useRouter } from "next/navigation"
import { encodeIntent, readIntent, stripIntent } from "@/lib/intent"
import { addStoryAboutHref } from "@/lib/fnrad"
import { ClaimRequestModal } from "@/components/ui/claim-request-modal"
import { ClaimNodeSheet } from "@/components/ui/claim-node-sheet"
import { InviteToClaimSheet } from "@/components/ui/invite-to-claim-sheet"
import { EditRiderDetailsSheet } from "@/components/ui/edit-rider-details-sheet"
import { VouchCard, type ClaimRequestWithClaimant } from "@/components/ui/vouch-card"
import { isClaimRequestOpen, userHasOpenClaim, pluralize } from "@/lib/claim-request-helpers"
import type { Claim, ClaimRequestStatus, MembershipState, Mention, Person, Story } from "@/types"
import { fetchSubjectMentions } from "@/lib/mentions"
import type { MentionYearStub } from "@/lib/mentions"
import { fetchMagazineCredits, type MagazineIssueCredits } from "@/lib/magazine-credits"

export default function RiderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const { activePersonId, profileOverride, membership, catalogLoaded, catalog, userEntities, setShowMemberCard, sessionClaims } = useLineageStore()
  const allPeople = [...catalog.people, ...(userEntities.people ?? [])]
  const router = useRouter()
  const [playingTimeline, setPlayingTimeline] = useState(false)
  // profiles.timeline_video_enabled for the viewed member (default on). Read with
  // public_slug below; the button also needs a paid tier (showTimelineVideo).
  const [timelineVideoEnabled, setTimelineVideoEnabled] = useState(true)
  // Lazy-init from localStorage so these are correct on first render without a
  // synchronous setState in an effect (react-hooks/set-state-in-effect). The
  // profile only renders once catalogLoaded (client-side), so the banner is never
  // in the SSR/hydration output and there is no hydration mismatch.
  const [showWelcomeBanner, setShowWelcomeBanner] = useState(
    () => typeof window !== "undefined" && localStorage.getItem("lineage_onboarding_banner_pending") === "1",
  )
  const [milestoneDismissed, setMilestoneDismissed] = useState(
    () => typeof window !== "undefined" && localStorage.getItem("lineage_milestone_dismissed") === "1",
  )
  const [dbClaims, setDbClaims] = useState<Claim[]>([])
  const [stories, setStories] = useState<Story[]>([])
  // Off-timeline stories this person authored (on_timeline=false). Shown in a
  // read-only Contributions section below their timeline. Public on their
  // entity pages already, so this just gathers them on the profile.
  const [contributions, setContributions] = useState<Story[]>([])
  // Podcast mentions of this rider (published only; the API never returns
  // drafts on the subject-side read).
  const [mentions, setMentions] = useState<Mention[]>([])
  const [mentionYears, setMentionYears] = useState<MentionYearStub[]>([])
  const [magazines, setMagazines] = useState<MagazineIssueCredits[]>([])
  const [feedFilter, setFeedFilter] = useState<FilterType>("all")
  // Published podcast episodes this person guested on (story-style cards).
  const [episodes, setEpisodes] = useState<EpisodeCardData[]>([])
  const [showInviteModal, setShowInviteModal] = useState(false)
  // Add-from-profile surfaces (signed-in members, public profile only).
  const [showConnectionsPopover, setShowConnectionsPopover] = useState(false)
  const [showAddStory, setShowAddStory] = useState(false)
  const [claimRequests, setClaimRequests] = useState<ClaimRequestWithClaimant[]>([])
  const [showClaimModal, setShowClaimModal] = useState(false)
  const [showClaimNodeSheet, setShowClaimNodeSheet] = useState(false)
  // Editor-only proactive invite-to-claim (node-claim-by-admin-invite). Once a
  // send succeeds this session, invitedEmailOverride reflects it immediately; on
  // a fresh load the invited state derives from person.invite_email.
  const [showInviteToClaim, setShowInviteToClaim] = useState(false)
  const [showEditDetails, setShowEditDetails] = useState(false)
  const [invitedEmailOverride, setInvitedEmailOverride] = useState<string | null>(null)
  // Public Stack (/t/[slug]) availability for this person — drives the
  // Stack/Timeline toggle. Null until resolved; only shown when enabled.
  const [publicTimeline, setPublicTimeline] = useState<{ enabled: boolean; slug: string | null } | null>(null)

  // Consume the one-time post-onboarding banner flag so the banner shows only on
  // the first profile visit after signup. The banner/milestone state is lazy-
  // initialised from localStorage above; this effect only clears the flag (a side
  // effect), with no synchronous setState (react-hooks/set-state-in-effect).
  useEffect(() => {
    if (typeof window !== "undefined" && localStorage.getItem("lineage_onboarding_banner_pending") === "1") {
      localStorage.removeItem("lineage_onboarding_banner_pending")
    }
  }, [])

  // ── Resolve person from slug, short-ID, or UUID ─────────────────────────────
  // slug  e.g. "jay_balmer"  → match by nameToSlug(display_name)
  // uuid  e.g. "0394914d-…"  → direct catalog lookup
  // short e.g. "u2"          → mock-data fallback
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)

  const resolvedPerson = catalogLoaded
    ? (isUuid
        ? (allPeople.find((p) => p.id === id) ?? getPersonById(id) ?? null)
        : (allPeople.find((p) => nameToSlug(p.display_name) === id) ??
           allPeople.find((p) => p.id === id) ??
           getPersonById(id) ??
           null))
    : null

  // The canonical UUID (or short mock ID) used for DB queries and store checks
  const resolvedId = resolvedPerson?.id ?? id

  // Contest results linked to this person (event_results.person_id).
  const isOwnerView = isAuthUser(activePersonId) && resolvedId === activePersonId
  const results = usePersonResults(catalogLoaded && !isOwnerView ? resolvedId : null)
  // The host's introductions of this person (FNRad guests).
  const introductions = usePersonIntroductions(catalogLoaded && !isOwnerView ? resolvedId : null)
  // Video credits linked to this person (event_credits.person_id).
  const credits = usePersonCredits(catalogLoaded && !isOwnerView ? resolvedId : null)

  // Rewrite the address bar to the name-based slug (/people/jay_balmer) when
  // reached via a UUID or stale slug. Falls back to the id for colliding names.
  useCanonicalPath(resolvedPerson ? personHref(resolvedPerson, allPeople) : null)

  // BUG-156: set the browser-tab title from the resolved display name. The server
  // generateMetadata humanizes the raw route param, so a page reached by UUID or
  // generated-id falls back to "Rider profile · Linestry" and the canonical
  // rewrite never re-runs server metadata. Fix it client-side once resolved; the
  // server fallback stays as the no-JS / crawler default.
  const resolvedName = resolvedPerson?.display_name
  useEffect(() => {
    if (resolvedName) document.title = `${resolvedName} · Linestry`
  }, [resolvedName])

  // Reset the public-Stack availability when switching to a different rider, during
  // render rather than with a synchronous setState in the claims effect below
  // (react-hooks/set-state-in-effect). The effect's profiles read then repopulates it.
  const [prevPublicTimelineId, setPrevPublicTimelineId] = useState(resolvedId)
  if (resolvedId !== prevPublicTimelineId) {
    setPrevPublicTimelineId(resolvedId)
    setPublicTimeline(null)
  }

  // Fetch Supabase claims for this rider — fires once resolved ID is known
  useEffect(() => {
    if (!catalogLoaded || !resolvedId) return
    // The owner's own profile renders <OwnerTimelinePanel/> below, which does its
    // own claims read (unfiltered by visibility). Skip the public read here so we
    // don't fetch a visibility-filtered set the owner never sees.
    if (isAuthUser(activePersonId) && resolvedId === activePersonId) return
    // PB-009 Phase 1: person-detail public read through claims_public.
    supabase
      .from("claims_public")
      .select("*")
      .eq("subject_id", resolvedId)
      .eq("visibility", "public")
      .then(({ data }) => setDbClaims((data ?? []) as Claim[]))

    // PB-009 Phase 2: public person profile shows stories authored by + tagged-in.
    // Tagged-in reads through story_riders_public, so pending tags stay hidden
    // until the tagged rider approves them via /me/tags.
    const isProperUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(resolvedId)

    // PB-010 cleanup: does this person have a live public Stack at /t/[slug]?
    // profiles is the source of truth for public_slug (the catalog `people`
    // table has no such column), so read it directly. Only members (UUID ids)
    // can have one; mock/catalog people never do.
    if (isProperUuid) {
      supabase
        .from("profiles")
        .select("public_slug, public_timeline_enabled, timeline_video_enabled")
        .eq("id", resolvedId)
        .maybeSingle()
        .then(({ data }) => {
          const row = data as {
            public_slug: string | null
            public_timeline_enabled: boolean | null
            timeline_video_enabled: boolean | null
          } | null
          setPublicTimeline({
            enabled: row?.public_timeline_enabled === true && !!row?.public_slug,
            slug: row?.public_slug ?? null,
          })
          setTimelineVideoEnabled(row?.timeline_video_enabled !== false)
        })
    }

    if (isProperUuid) {
      // Authored fetch filtered to on_timeline=true; off-timeline stories go
      // into Contributions below. Tagged-in fetch stays unfiltered.
      Promise.all([
        fetch(`/api/stories?author_id=${resolvedId}&on_timeline=true&limit=100`).then((r) => r.json()).catch(() => []),
        fetch(`/api/stories?rider_id=${resolvedId}&limit=100`).then((r) => r.json()).catch(() => []),
      ]).then(([authored, taggedIn]) => {
        const byId = new Map<string, Story>()
        for (const s of (Array.isArray(authored) ? authored : []) as Story[]) byId.set(s.id, s)
        for (const s of (Array.isArray(taggedIn) ? taggedIn : []) as Story[]) byId.set(s.id, s)
        const merged = Array.from(byId.values()).sort((a, b) =>
          (b.story_date ?? "").localeCompare(a.story_date ?? "")
        )
        setStories(merged)
      })

      // Contributions: off-timeline stories this person authored.
      fetch(`/api/stories?author_id=${resolvedId}&on_timeline=false&limit=100`)
        .then((r) => r.json())
        .then((rows) => setContributions(Array.isArray(rows) ? (rows as Story[]) : []))
        .catch(() => setContributions([]))
    }

    // Podcast mentions. Not gated on isProperUuid: a mention can name any
    // catalog person, including the mixed-type ids that predate the UUID
    // backfill.
    // Capped read: over SUBJECT_MENTION_CAP, busy years arrive as counts and
    // load when their card is opened.
    fetchSubjectMentions("person", resolvedId).then((p) => {
      setMentions(p.mentions)
      setMentionYears(p.years)
    })
    fetchMagazineCredits(resolvedId).then(setMagazines)

    fetch(`/api/episodes?guest=${encodeURIComponent(resolvedId)}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => setEpisodes(Array.isArray(rows) ? (rows as EpisodeCardData[]) : []))
      .catch(() => setEpisodes([]))

    fetch(`/api/claim-requests?node_id=${encodeURIComponent(resolvedId)}`)
      .then((r) => r.json())
      .then((data) => { if (Array.isArray(data)) setClaimRequests(data as ClaimRequestWithClaimant[]) })
      .catch(() => {})
  }, [catalogLoaded, resolvedId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Signup-intent replay (T5). When an authenticated viewer arrives with an
  // add-story intent naming THIS person, open the composer once and clear the
  // intent from the URL and history so it never re-fires on reload or Back (D4).
  // The subject-matches-page clause means an intent can only open a composer on
  // the page it names. Any precondition failing is a silent no-op: a signed-out
  // arrival just sees the ordinary page plus the T2.2 CTA.
  const replayedRef = useRef(false)
  useEffect(() => {
    if (!catalogLoaded || !isAuthUser(activePersonId) || replayedRef.current) return
    const intent = readIntent(window.location.search)
    if (!intent || intent.action !== "add-story" || intent.subject !== resolvedId) return
    replayedRef.current = true
    router.replace(window.location.pathname + stripIntent(window.location.search))
    // One-shot, ref-latched replay: this is the intended open-on-arrival side
    // effect, not a cascading render (the latch guarantees it runs once).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShowAddStory(true)
  }, [catalogLoaded, activePersonId, resolvedId, router])

  // Wait for catalog to hydrate before 404-ing
  if (!catalogLoaded) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-pulse text-accent"><BrandMark size={30} /></div>
      </div>
    )
  }

  // Unified profile: the viewer's own /people page renders owner mode — the full
  // timeline toolkit, claims read unfiltered by visibility, and optimistic adds
  // via getAllClaims. Placed before the notFound() guard so the owner reaching
  // their page by UUID (the redirect target from /me/timeline and
  // /{community}/profile) never 404s if their profile row is not yet in the
  // merged catalog. Everyone else falls through to the read-only public view.
  if (isAuthUser(activePersonId) && resolvedId === activePersonId) {
    return <OwnerTimelinePanel />
  }

  if (!resolvedPerson) notFound()

  const isCurrentUser = resolvedId === activePersonId

  const person = isCurrentUser
    ? {
        ...(resolvedPerson ?? {}),
        ...profileOverride,
        ...(membership.tier !== "free" ? { membership_tier: membership.tier } : {}),
      }
    : resolvedPerson

  // Merge Supabase claims + session claims + mock claims (deduplicate by id)
  const mockClaims = CLAIMS.filter((c) => c.subject_id === resolvedId)
  const riderSessionClaims = sessionClaims.filter((c) => c.subject_id === resolvedId)
  const allRiderClaims = [...dbClaims, ...riderSessionClaims, ...mockClaims]
  const personClaims = Array.from(new Map(allRiderClaims.map((c) => [c.id, c])).values())

  const { sharedPlaces, sharedEvents } = isCurrentUser
    ? { sharedPlaces: [], sharedEvents: [] }
    : getSharedContext(activePersonId, resolvedId)

  const tier = getRiderTier(person)

  // ── Summary card props (BUG-035) ────────────────────────────────────────────
  // The public profile now renders the same RiderCard the owner sees. The card's
  // tier badge reads the VIEWED person's tier (not the viewer's), so build a
  // minimal membership from person.membership_tier rather than the store viewer.
  const viewedMembership: MembershipState = {
    tier: person.membership_tier ?? "free",
    status: "active",
    founding_badge: person.membership_tier === "founding",
    token_balance: { founder: 0, member: 0, contribution: 0 },
    gift_codes: [],
    pending_credit: 0,
    is_editor: false,
  }
  const homeResort = person.home_resort_id
    ? (catalog.places.find((p) => p.id === person.home_resort_id) ?? null)
    : null

  // ── Claim-request gating (PB-008 Phase 2 Session 2) ──────────────────────
  const openClaimRequests = claimRequests.filter(isClaimRequestOpen)
  const isAuth = isAuthUser(activePersonId)
  const nodeIsClaimable = person.node_status === "catalog" || person.node_status === "unclaimed"
  const showThisIsMe =
    isAuth &&
    !isCurrentUser &&
    nodeIsClaimable &&
    !userHasOpenClaim(openClaimRequests, activePersonId)
  const showVouchSurface = isAuth && openClaimRequests.length > 0
  // Claim-first invite gate: an invitable node_status AND no bound account behind
  // it. Every email-invite affordance on this page hangs off this, so a rider who
  // already has an account (even one whose node_status lags) is never offered an
  // invite. The claim ("This is me / That's me") CTAs stay on nodeIsClaimable.
  const inviteEligible = isInvitablePerson(person)
  // node-claim-by-admin-invite: a NOT-logged-in visitor on a claimable node gets
  // the email-first claim path (the logged-in path keeps ClaimRequestModal).
  const showThatsMeAnon = !isAuth && !isCurrentUser && nodeIsClaimable
  // Editor-only proactive invite: send this node's rider an account-creating
  // claim link by email. Editors are the identity gate, so no review queue.
  const canEditorInvite =
    isAuth && membership.is_editor === true && !isCurrentUser && nodeIsClaimable && inviteEligible
  // Editor-only detail fixes (first season, birth year, bio) on an unclaimed
  // node. Same editor rule as requireEditor(): is_editor OR founding tier.
  const canEditDetails =
    isAuth &&
    (membership.is_editor === true || membership.tier === "founding") &&
    !isCurrentUser &&
    nodeIsClaimable &&
    !(person as Person).claimed_by
  const invitedEmail = invitedEmailOverride ?? (person as Person).invite_email ?? null

  return (
    <div className="min-h-screen bg-background">
      <Nav />

      {playingTimeline && (
        <TimelinePlayer
          person={person}
          claims={personClaims}
          onClose={() => setPlayingTimeline(false)}
        />
      )}

      <div className="max-w-3xl mx-auto px-4 py-10">

        {/* Breadcrumb + Stack/Timeline toggle (toggle only when this person has
            a live public Stack at /t/[slug]). */}
        <div className="flex items-center justify-between gap-3 mb-6">
          <div className="text-xs text-muted">
            <Link href="/people" className="hover:text-foreground">Riders</Link>
            <span className="mx-2">/</span>
            <span className="text-muted">{person.display_name}</span>
          </div>
          {publicTimeline?.enabled && publicTimeline.slug && (
            <StackTimelineToggle
              active="timeline"
              stackHref={`/t/${publicTimeline.slug}`}
              variant="light"
            />
          )}
        </div>

        {/* Profile header */}
        <div className="mb-8">
          {/* Public summary card (BUG-035). Same RiderCard the owner sees on their
              My Timeline; non-owners get background, avatar, tier badge, identity,
              and stat tiles, with precise location hidden (gated inside RiderCard).
              Stat tiles stay non-interactive here (no onStatClick) per BUG-034. */}
          <RiderCard
            person={person}
            claims={personClaims}
            membership={viewedMembership}
            homeResort={homeResort}
            isOwn={isCurrentUser}
            userId={isCurrentUser ? activePersonId : undefined}
            onPlayTimeline={
              showTimelineVideo({
                tier: person.membership_tier,
                enabled: timelineVideoEnabled,
                isOwner: isCurrentUser,
              })
                ? () => setPlayingTimeline(true)
                : undefined
            }
            onMemberCard={isCurrentUser ? () => setShowMemberCard(true) : undefined}
            memberCardHref={
              !isCurrentUser && person.membership_tier && person.membership_tier !== "free"
                ? `/member/${nameToSlug(person.display_name)}/card`
                : undefined
            }
          />

          {/* Curated member layer (statement, milestones, featured rail): the
              paid differentiator. Renders nothing for free riders and, for a
              member, only the blocks they have filled in. */}
          <MemberCuratedSections person={person} isOwner={isCurrentUser} />

          {/* The FNRad Archive: this rider's path through the podcast's stories.
              Renders nothing unless they are in the archive. */}
          <ArchivePathLink type="person" id={person.id} name={person.display_name} className="mt-4" />
          <CollectiveGraphLink id={person.id} name={person.display_name} className="mt-3" />
          <MagazineLinkCard
            entries={magazines}
            name={person.display_name}
            className="mt-3"
            onOpen={() => {
              setFeedFilter("magazines")
              document.getElementById("timeline-feed")?.scrollIntoView({ block: "start" })
            }}
          />

          {/* Action row */}
          {!isCurrentUser && (
            <div className="flex items-center justify-between mt-5 pt-5 border-t border-border-default">
              <span className="text-sm text-muted">
                <span className="text-foreground font-bold">{personClaims.length}</span> claims
              </span>
              <div className="flex gap-2">
                {inviteEligible && isAuthUser(activePersonId) && (
                  <button
                    onClick={() => {
                      trackInviteEvent("invite_prompt_clicked", {
                        surface: "person_profile",
                        person_id: resolvedId,
                        node_status: person.node_status,
                      })
                      setShowInviteModal(true)
                    }}
                    className="px-3 py-2 rounded-lg border text-xs font-medium transition-all"
                    style={{ borderColor: "#3b82f640", color: "#3b82f6", background: "#3b82f610" }}
                  >
                    Invite to Linestry
                  </button>
                )}
                <Link href={`/compare?b=${resolvedId}`}>
                  <button className="px-3 py-2 rounded-lg bg-surface-hover border border-border-default text-xs text-muted hover:text-foreground transition-all inline-flex items-center gap-1">
                    Compare <BrandMark size={12} dotColor="#3b82f6" />
                  </button>
                </Link>
                <CommunityLink href={`/connections/${resolvedId}`}>
                  <button className="px-3 py-2 rounded-lg bg-[#1C1917] text-white text-xs font-medium hover:bg-[#292524] transition-all">
                    View connection →
                  </button>
                </CommunityLink>
              </div>
            </div>
          )}

          {/* Editor-only proactive invite (node-claim-by-admin-invite). Jay's
              first-wave workflow: look the rider up, paste their email, send an
              account-creating claim link with their history already attached. */}
          {canEditorInvite && (
            <div className="mt-3">
              {invitedEmail ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2">
                  <span className="min-w-0 truncate text-xs text-blue-800">
                    Invite sent to <span className="font-semibold">{invitedEmail}</span>
                  </span>
                  <button
                    onClick={() => setShowInviteToClaim(true)}
                    className="shrink-0 text-xs font-semibold text-blue-700 transition-colors hover:text-blue-900"
                  >
                    Re-send
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setShowInviteToClaim(true)}
                  className="w-full rounded-lg border border-blue-300 bg-white px-3 py-2.5 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50"
                >
                  ✉ Invite {person.display_name.split(" ")[0]} to claim
                </button>
              )}
            </div>
          )}

          {canEditDetails && (
            <button
              onClick={() => setShowEditDetails(true)}
              className="mt-3 w-full rounded-lg border border-border-default bg-surface-hover px-3 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-surface-active"
            >
              ✎ Edit details
            </button>
          )}

          {/* Add-to-their-timeline row — signed-in members on someone else's
              profile. Adds flow through the PB-009 pending pipeline, so the
              person keeps control (they can decline from /me/tags). Stacks on
              mobile, side-by-side on desktop, so neither button overflows. */}
          {!isCurrentUser && isAuthUser(activePersonId) && (
            <div className="flex flex-col sm:flex-row gap-2 mt-3">
              <button
                onClick={() => setShowConnectionsPopover(true)}
                className="flex-1 px-3 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-500 transition-colors"
              >
                + Add connection
              </button>
              <button
                onClick={() => setShowAddStory(true)}
                className="flex-1 px-3 py-2.5 rounded-lg bg-surface-hover border border-border-default text-foreground text-sm font-medium hover:bg-surface-active transition-colors"
              >
                Add story about {person.display_name.split(" ")[0]}
              </button>
            </div>
          )}
          {/* Signed-out visitors (the episode-1 listener path) get one direct
              link to signup carrying an add-story intent for this person, so
              they land back here with the composer pre-tagged. Not SignInPrompt
              (D5): the label already says what it does, and a modal would put a
              click between the listener and signup. */}
          {!isCurrentUser && !isAuthUser(activePersonId) && (
            <div className="mt-3">
              <Link
                href={`/auth/signin?returnTo=${encodeURIComponent(
                  encodeIntent({ path: `/people/${resolvedId}`, action: "add-story", subject: resolvedId }),
                )}`}
                className="block text-center px-3 py-2.5 rounded-lg bg-surface-hover border border-border-default text-foreground text-sm font-medium hover:bg-surface-active transition-colors"
              >
                Add your story about {person.display_name.split(" ")[0]}
              </Link>
            </div>
          )}
        </div>

        <PersonIntroduction key={resolvedId} introductions={introductions} name={person.display_name} className="mb-8" />

        {/* ── Unclaimed profile banner ── */}
        {!isCurrentUser && tier === "unclaimed" && (
          <div
            className="mb-6 rounded-xl p-4 flex items-start gap-3"
            style={{ background: "#3b82f608", border: "1px dashed #3b82f640" }}
          >
            <span className="text-base shrink-0" style={{ color: "#3b82f6" }}>👤</span>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-foreground mb-0.5">
                This profile hasn&apos;t been claimed yet
              </p>
              <p className="text-xs text-muted leading-relaxed">
                {person.added_by === LINKER_ADDED_BY.event_results
                  ? `${person.display_name} is here because they appear in contest results.`
                  : person.added_by === LINKER_ADDED_BY.event_credits
                  ? `${person.display_name} is here because they are credited in a snowboard video.`
                  : `${person.display_name} exists in the graph because another member mentioned them.`}
                {person.added_by && (() => {
                  const addedBy = allPeople.find((p) => p.id === person.added_by)
                  return addedBy ? ` Added by ${addedBy.display_name}.` : ""
                })()}
              </p>
              {isAuthUser(activePersonId) && (
                <div className="flex items-center gap-3 mt-3 flex-wrap">
                  {/* Claim-first: the consensual "This is me" claim leads as the
                      primary filled CTA; the email invite is the quieter
                      secondary action beside it (and only when eligible). */}
                  {showThisIsMe && (
                    <button
                      onClick={() => setShowClaimModal(true)}
                      className="px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-500 transition-colors"
                    >
                      This is me →
                    </button>
                  )}
                  {inviteEligible && (
                    <button
                      onClick={() => {
                        trackInviteEvent("invite_prompt_clicked", {
                          surface: "person_profile_banner",
                          person_id: resolvedId,
                          node_status: person.node_status,
                        })
                        setShowInviteModal(true)
                      }}
                      className="text-xs font-medium text-muted transition-colors hover:text-foreground"
                    >
                      Invite them instead
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── "This is me" CTA when banner not shown (e.g. catalog tier) ── */}
        {!isCurrentUser && tier !== "unclaimed" && showThisIsMe && (
          <div className="mb-6 rounded-xl p-4 flex items-start gap-3 border border-blue-200 bg-blue-50">
            <span className="text-base shrink-0 text-blue-600">👤</span>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-gray-900 mb-0.5">Is this you?</p>
              <p className="text-xs text-gray-600 leading-relaxed">
                Claim this profile to add your timeline and verify the connections others have made.
              </p>
              <button
                onClick={() => setShowClaimModal(true)}
                className="text-xs font-semibold text-blue-700 hover:text-blue-900 transition-colors mt-2"
              >
                This is me →
              </button>
            </div>
          </div>
        )}

        {/* ── Anonymous "That's me" entry (node-claim-by-admin-invite) ──────
            Not-logged-in visitors get the email-first claim path: submit an
            email, it queues for admin review, approval emails an invite that
            creates the account and folds this node in. Covers both unclaimed
            (shown under the banner) and catalog tiers. */}
        {showThatsMeAnon && (
          <div className="mb-6 rounded-xl p-4 flex items-start gap-3 border border-blue-200 bg-blue-50">
            <span className="text-base shrink-0 text-blue-600">👤</span>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-gray-900 mb-0.5">Is this you?</p>
              <p className="text-xs text-gray-600 leading-relaxed">
                Claim this profile with your email. Once we confirm it, you get a link to finish
                setting up, with the existing history already attached.
              </p>
              <button
                onClick={() => setShowClaimNodeSheet(true)}
                className="text-xs font-semibold text-blue-700 hover:text-blue-900 transition-colors mt-2"
              >
                That&rsquo;s me →
              </button>
            </div>
          </div>
        )}

        {/* ── Help connect this person (Session 4 Item 2) ──────────────────
            Shown to any authed visitor (not the subject themselves) when the
            profile is invitable. Sits alongside "This is me" — copy-link and
            email-share are always visible, no extra click required. */}
        {!isCurrentUser && isAuth && inviteEligible && (
          <HelpConnectCard
            personId={resolvedId}
            personName={person.display_name}
            inviterName={
              (profileOverride?.display_name as string | undefined) ??
              catalog.people.find((p) => p.id === activePersonId)?.display_name ??
              "Someone"
            }
          />
        )}

        {/* ── Vouch surface: open claim requests on this profile ── */}
        {showVouchSurface && (
          <div className="mb-6">
            <div className="text-[10px] font-semibold text-muted uppercase tracking-widest mb-2">
              Open claim {pluralize(openClaimRequests.length, "request", "requests")}
            </div>
            {openClaimRequests.map((r) => (
              <VouchCard
                key={r.id}
                request={r}
                currentUserId={activePersonId}
                onVouched={(next: { status: ClaimRequestStatus; vouch_count: number }) => {
                  setClaimRequests((prev) =>
                    prev.map((p) =>
                      p.id === r.id
                        ? {
                            ...p,
                            status: next.status,
                            vouches_received: [
                              ...(p.vouches_received ?? []),
                              { voucher_id: activePersonId, relationship: "rode_with", note: null, created_at: new Date().toISOString() },
                            ],
                          }
                        : p,
                    ),
                  )
                }}
              />
            ))}
          </div>
        )}

        {/* ── Post-onboarding welcome banner ── */}
        {isCurrentUser && showWelcomeBanner && membership.tier === "free" && (
          <div className="mb-6 rounded-xl border border-border-default bg-surface p-4 flex items-start gap-3">
            <span className="text-lg shrink-0">🏂</span>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-foreground mb-0.5">
                Your timeline is live. You&apos;re part of 40 years of snowboarding history.
              </p>
              <div className="flex items-center gap-4 mt-2">
                <CommunityLink href="/connections" className="text-xs text-blue-400 hover:text-blue-300 transition-colors">
                  Explore your connections →
                </CommunityLink>
                <Link href="/membership" className="text-xs text-muted hover:text-foreground transition-colors">
                  Learn about membership →
                </Link>
              </div>
            </div>
            <button
              onClick={() => setShowWelcomeBanner(false)}
              className="text-muted hover:text-foreground transition-colors shrink-0 text-lg leading-none"
              aria-label="Dismiss"
            >×</button>
          </div>
        )}

        {/* ── Member token stats row — own profile, paid member ── */}
        {isCurrentUser && membership.tier !== "free" && (
          <div className="mb-6 rounded-xl border border-border-default bg-surface px-4 py-3 flex items-center gap-4 text-xs text-muted flex-wrap">
            <span>
              <span className="font-bold text-foreground">
                {(membership.token_balance?.founder ?? 0) * 2 +
                 (membership.token_balance?.member ?? 0) +
                 (membership.token_balance?.contribution ?? 0)}
              </span>{" "}
              weighted tokens
            </span>
            <span className="text-border-default">·</span>
            <span>Next distribution: <span className="text-foreground">{EQUITY_SNAPSHOT_LABEL}</span></span>
            <span className="text-border-default">·</span>
            <Link href="/account/membership" className="text-blue-400 hover:text-blue-300 transition-colors">
              View dashboard →
            </Link>
          </div>
        )}

        {/* ── Non-member contribution prompt ── */}
        {isCurrentUser && membership.tier === "free" && !milestoneDismissed && personClaims.length >= 5 && (
          <div className="mb-6 rounded-xl border border-border-default bg-surface p-4 flex items-start gap-3">
            <span className="text-muted text-base shrink-0">◎</span>
            <div className="flex-1 min-w-0">
              <p className="text-sm text-foreground mb-0.5">
                You&apos;ve added <span className="font-bold">{personClaims.length}</span> entries to the collective history.
              </p>
              <p className="text-xs text-muted mt-0.5 mb-2">
                Members earn tokens for every verified entry — including these.
              </p>
              <Link href="/membership" className="text-xs text-blue-400 hover:text-blue-300 transition-colors">
                What is membership? →
              </Link>
            </div>
            <button
              onClick={() => {
                setMilestoneDismissed(true)
                if (typeof window !== "undefined") localStorage.setItem("lineage_milestone_dismissed", "1")
              }}
              className="text-muted hover:text-foreground transition-colors shrink-0 text-lg leading-none"
              aria-label="Dismiss"
            >×</button>
          </div>
        )}

        {/* Shared context */}
        {!isCurrentUser && (sharedPlaces.length > 0 || sharedEvents.length > 0) && (
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 mb-6">
            <div className="text-xs font-semibold text-blue-500 uppercase tracking-widest mb-3">You both…</div>
            <div className="flex flex-wrap gap-2">
              {sharedPlaces.map(({ place }) => (
                <span key={place.id} className="text-xs px-3 py-1.5 bg-blue-100 border border-blue-200 rounded-lg text-blue-700">
                  🏔 Rode {place.name}
                </span>
              ))}
              {sharedEvents.map(({ event }) => (
                <span key={event.id} className="text-xs px-3 py-1.5 bg-blue-100 border border-blue-200 rounded-lg text-blue-700">
                  🏆 {event.name}
                </span>
              ))}
            </div>
          </div>
        )}

        <PersonResults results={results} className="mb-8" />
        <PersonCredits credits={credits} className="mb-8" />

        {/* Sparse-ghost empty state (B-2): an unclaimed profile with nothing in
            the feed body would otherwise show a blank. Reframe it as an
            invitation to help fill in their history. */}
        {!isCurrentUser && isInvitableNodeStatus(person.node_status) && personClaims.length === 0 && stories.length === 0 && mentions.length === 0 && mentionYears.length === 0 && episodes.length === 0 && results.length === 0 && credits.length === 0 && introductions.length === 0 && magazines.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border-default p-6 text-center">
            <p className="text-sm font-semibold text-foreground mb-1">Nothing here yet</p>
            <p className="text-xs text-muted leading-relaxed max-w-sm mx-auto">
              {person.display_name.split(" ")[0]}&apos;s page is new. If you rode with{" "}
              {person.display_name.split(" ")[0]}, or you were there watching, you can be the first
              to put something on it.
            </p>
            {/* FNRad Listener Landing (T7a): the action row renders for everyone,
                not only signed-in visitors, because episode 1 lands on exactly
                this empty state. Signed in, the primary opens the pre-tagged
                composer; signed out, it routes through the same addStoryAboutHref
                the challenge card and T9 use. */}
            <div className="flex items-center justify-center gap-3 mt-4 flex-wrap">
              {isAuth ? (
                <button
                  onClick={() => setShowAddStory(true)}
                  className="px-3 py-2 rounded-lg bg-violet-700 text-white text-xs font-medium hover:bg-violet-600 transition-colors"
                >
                  Add your story about {person.display_name.split(" ")[0]}
                </button>
              ) : (
                <Link
                  href={addStoryAboutHref(resolvedId)}
                  className="px-3 py-2 rounded-lg bg-violet-700 text-white text-xs font-medium hover:bg-violet-600 transition-colors"
                >
                  Add your story about {person.display_name.split(" ")[0]}
                </Link>
              )}
              <Link
                href="/people"
                className="px-3 py-2 rounded-lg bg-surface-hover border border-border-default text-xs font-medium text-foreground hover:bg-surface-active transition-colors"
              >
                Browse riders
              </Link>
            </div>
          </div>
        ) : (
          /* Feed */
          <div id="timeline-feed" className="scroll-mt-40">
          <FeedView
            filter={feedFilter}
            onFilterChange={setFeedFilter}
            claims={personClaims}
            stories={stories}
            mentions={mentions}
            mentionYears={mentionYears}
            mentionSubject={resolvedId ? { type: "person", id: resolvedId } : undefined}
            magazines={magazines}
            episodes={episodes}
            personName={person.display_name}
            isOwn={false}
            hideActionButtons={true}
            ridingSince={person.riding_since}
            person={person}
          />
          </div>
        )}

        {/* Contributions: stories this person authored but kept off their own
            timeline. Read-only here (no edit menu): they are already public on
            their linked entity pages, so this gathers them and shows the person
            as an active contributor. Renders nothing when there are none. */}
        {contributions.length > 0 && (
          <div className="mt-12">
            <h2 className="text-2xl font-black tracking-widest uppercase text-foreground">Contributions</h2>
            <p className="text-xs text-muted mt-1 mb-5">
              Stories {person.display_name.split(" ")[0]} added to other pages.
            </p>
            {contributions.map((s) => (
              <StoryCard key={s.id} story={s} />
            ))}
          </div>
        )}

      </div>

      {showInviteModal && (
        <InviteRiderModal
          personId={resolvedId}
          personName={person.display_name}
          predicate="rode_with"
          surface="person_profile"
          onClose={() => setShowInviteModal(false)}
        />
      )}

      {showClaimModal && (
        <ClaimRequestModal
          personId={resolvedId}
          personName={person.display_name}
          onClose={() => setShowClaimModal(false)}
          onCreated={(req) => {
            setClaimRequests((prev) => [
              ...prev,
              { ...req, claimant: { display_name: "You", avatar_url: null } },
            ])
            setShowClaimModal(false)
          }}
        />
      )}

      {showClaimNodeSheet && (
        <ClaimNodeSheet
          nodeId={resolvedId}
          personName={person.display_name}
          source="person_page"
          onClose={() => setShowClaimNodeSheet(false)}
        />
      )}

      {showInviteToClaim && (
        <InviteToClaimSheet
          nodeId={resolvedId}
          personName={person.display_name}
          initialEmail={invitedEmail}
          onClose={() => setShowInviteToClaim(false)}
          onInvited={(em) => setInvitedEmailOverride(em)}
        />
      )}

      {showEditDetails && (
        <EditRiderDetailsSheet
          personId={resolvedId}
          personName={person.display_name}
          initial={{
            riding_since: person.riding_since ?? null,
            birth_year: person.birth_year ?? null,
            bio: (person as Person).bio ?? null,
          }}
          onClose={() => setShowEditDetails(false)}
          onSaved={(saved) =>
            useLineageStore.setState((s) => ({
              catalog: {
                ...s.catalog,
                people: s.catalog.people.map((p) =>
                  p.id === resolvedId
                    ? {
                        ...p,
                        riding_since: saved.riding_since ?? undefined,
                        birth_year: saved.birth_year ?? undefined,
                        bio: saved.bio ?? undefined,
                      }
                    : p,
                ),
              },
            }))
          }
        />
      )}

      {showConnectionsPopover && (
        <AddPersonConnectionsPopover
          person={person}
          onClose={() => setShowConnectionsPopover(false)}
        />
      )}

      {showAddStory && (
        <AddStoryModal
          defaults={{ riderIds: [resolvedId], onTimeline: false }}
          onClose={() => setShowAddStory(false)}
          onSaved={(story) => {
            setShowAddStory(false)
            // Surface the new tagged-in story right away; it also shows on the
            // next load. on_timeline=false keeps it off the viewer's own timeline.
            setStories((prev) => [story, ...prev.filter((s) => s.id !== story.id)])
          }}
        />
      )}
    </div>
  )
}
