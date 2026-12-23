// FNRad Listener Landing (features/fnrad-listener-landing-brief.md).
//
// One tiny constants module for the FNRad campaign. No reads, no schema: the
// hub, the challenge card and the episode-page surfaces all point at the values
// here so the campaign is configured in one place a non-engineer can edit.

/** The FNRad show's public_slug (orgs.public_slug, org_type='media'). Confirmed
 *  in Supabase on 2026-09-06: the row is `fnrad_podcast`, not `fnrad`. If the
 *  show is ever re-slugged, change this one line. See the brief's prerequisite 3
 *  and risk 1: a wrong value silently drops the hub's episode list, so the hub
 *  degrades gracefully (D3) rather than 404ing. */
export const FNRAD_SHOW_SLUG = "fnrad_podcast"

/** Ref code the hub's own CTAs carry, and the code the /r route should mint for
 *  the spoken URL once features/funnel-attribution-brief.md ships. Inert today:
 *  it is just a query string on an href (T7). */
export const FNRAD_HUB_REF = "fnrad"

/** Route of the public listener hub. Fixed path, so it is a constant everywhere.
 *  (FNRAD_HUB_REF above is the ref-code string "fnrad"; this is the "/fnrad" path.) */
export const FNRAD_HUB_HREF = "/fnrad"

/** The public FNRad Archive page (briefs/fnrad-archive-surface-brief-v1.md). */
export const FNRAD_ARCHIVE_HREF = "/fnrad/archive"

/** Every FNRad episode, searchable (briefs/fnrad-archive-front-doors-brief-v1.md, B2). */
export const FNRAD_EPISODES_HREF = "/fnrad/episodes"

/** The FNRad Archive logo (white, for the archive's dark surfaces). Built by
 *  scripts/build-fnrad-archive-logo.mjs into public/brand/fnrad-archive/, which
 *  also holds the black and sticker versions and PNGs. width/height are the
 *  SVG viewBox, so an <img> reserves the right box before it loads. */
export const FNRAD_ARCHIVE_LOGO = { src: "/brand/fnrad-archive/fnrad-archive-logo-white.svg", width: 784, height: 485 } as const
/** The small two-line mark (FNRad / ARCHIVE), for anything under about 120 px wide. */
export const FNRAD_ARCHIVE_MARK = { src: "/brand/fnrad-archive/fnrad-archive-mark-white.svg", width: 784, height: 417 } as const
/** The same mark in black, for light surfaces such as a .postcard. */
export const FNRAD_ARCHIVE_MARK_BLACK = { src: "/brand/fnrad-archive/fnrad-archive-mark-black.svg", width: 784, height: 417 } as const

/** The show's host, matched case-insensitively against person names. He is in
 *  every episode, so the archive constellation and the admin Sketches tab leave
 *  him out of the drawing (he stays in lists and search). One list, two users. */
export const FNRAD_HOST_NAMES = ["erik traulsen"]

/** Brand page of the FNRad org. The slug is name-derived (orgSlug(org) =
 *  slugify(org.name), rendering as "FNRad_Podcast"), so if the org is ever
 *  renamed this constant moves with it. The hub never holds the org object, so
 *  it links to the brand page through this constant rather than deriving it. */
export const FNRAD_BRAND_HREF = "/snowboarding/brands/FNRad_Podcast"

/** Where the episodes page's back link can return to. A linking page adds
 *  `?from=<key>` (fnradEpisodesHref) so the back link names it; no key, or an
 *  unknown one, goes back to the archive. A query param rather than
 *  document.referrer, which client-side navigation never updates. */
export const FNRAD_EPISODES_BACK = {
  hub: { href: FNRAD_HUB_HREF, label: "FNRad Season 12" },
  brand: { href: FNRAD_BRAND_HREF, label: "FNRad Podcast" },
  archive: { href: FNRAD_ARCHIVE_HREF, label: "The archive" },
} as const
export type FnradEpisodesFrom = keyof typeof FNRAD_EPISODES_BACK

/** The episodes page href, tagged with where it was opened from. */
export function fnradEpisodesHref(from?: FnradEpisodesFrom): string {
  return from && from !== "archive" ? `${FNRAD_EPISODES_HREF}?from=${from}` : FNRAD_EPISODES_HREF
}

/** Where "Listen to the podcast" goes: the FNRad YouTube channel. Explicit, not
 *  read from orgs.website, so the destination does not depend on an editor field. */
export const FNRAD_LISTEN_HREF = "https://www.youtube.com/@fnradsnowboarding"

/** Per-episode ref code pattern, e.g. fnrad-s12e04. Season is not derivable from
 *  data (AUDIT-4), so this is a helper for minting codes by hand, not a read of
 *  anything. Same pattern the attribution brief's worked example uses (F23). */
export function fnradEpisodeRef(season: number, episode: number): string {
  return `fnrad-s${season}e${String(episode).padStart(2, "0")}`
}

/** Where the challenge's "Add your story about {guest}" goes: the guest's page.
 *
 *  That page is the universal correct destination for every auth state. Signed
 *  out, the signup-intent handoff (PR #234) already renders a direct
 *  "Add your story about {First}" link there that carries an add-story intent
 *  through signup (its T2.2), and replays it into a pre-tagged composer on
 *  arrival (its T5). Signed in, the page already shows the pre-tagged
 *  "Add story about {First}" button (F43).
 *
 *  Deliberately NOT short-circuited to /auth/signin here (T7b's optional path):
 *  the challenge card is a server component on public pages that does not know
 *  the viewer's auth state, and /auth/signin does not forward an already
 *  signed-in member, so a signin href would strand signed-in members. Routing
 *  everyone through the guest's page lets that page do the right thing per auth
 *  state. */
export function addStoryAboutHref(guestId: string): string {
  return `/people/${guestId}`
}

/** True when a guestId is a real configured value rather than the shipped
 *  placeholder. A placeholder resolves to nobody, which under D5 render state 3
 *  means no challenge card anywhere. */
export function hasChallengeGuest(guestId: string): boolean {
  return Boolean(guestId) && !guestId.startsWith("<")
}

/** This week's challenge spotlight (D5). Hand-edited. The schema stores nothing
 *  about it, deliberately: there is no challenges table and this brief is not
 *  adding one (section 14 follow-up 2 is where that changes if it earns it).
 *
 *  guestId is the ONLY required field. It is a person or profile id and it is
 *  what BOTH surfaces resolve for the spotlight: the hub and the public episode
 *  page. A null / placeholder guestId means no challenge card anywhere, with no
 *  empty state (D5 render state 3).
 *
 *  Set 2026-11-29 to Pat Bridges' people.id for S12E9; uuid-shaped, no profiles row, one Pat Bridges in the catalog, both F18 pre-flights pass.
 *
 *  episodeSlug and episodeLabel are OPTIONAL and arrive later, when the S12 E01
 *  page exists. episodeSlug is the episode's `public_slug`, NOT its id, because
 *  the only thing it feeds is the /t/{slug} href (Appendix A
 *  [challenge-action-hub-secondary]). episodeLabel is what the
 *  [challenge-kicker-hub] line prints. Both the kicker and the secondary link
 *  are hidden when episodeSlug is null; turning them on later is an edit to
 *  these two lines and a deploy (D5 state 2, A8b). */
export const FNRAD_CHALLENGE = {
  guestId: "2bd48494-ed69-4b4f-bbd3-7e9549ad0473", // Justin Hostynek (people.id), set 2026-12-23
  guestName: "Justin Hostynek", // display fallback if the node is unreadable
  episodeSlug: "justin_hostynek__fnrad_s12e13" as string | null, // OPTIONAL. The episode's public_slug.
  episodeLabel: "FNRad S12E13" as string | null, // OPTIONAL. What the hub kicker prints.
} as const

// Ingemar Backman fbf34ae7-f056-4457-ad90-3be67adac0f1 stays pre-flighted (PR #235) and is available for a catch-up week.

/** How listeners know an episode (FNRad Archive brief, Part C4). The stored
 *  label is the show's own (events.episode_label, from the staging archive
 *  label); this prints it. Null in, null out: a surface with no label shows the
 *  year alone and never falls back to the internal episode_number.
 *    S10E15 -> "S10 E15"    S3E1b -> "S3 E1b"     S9BONUS8 -> "S9 Bonus 8"
 *    S12BONUS -> "S12 Bonus"  SPECIAL -> "Special"   S5 -> "Season 5" */
export function episodeDisplayLabel(e: { episode_label?: string | null } | null | undefined): string | null {
  const raw = e?.episode_label?.trim()
  if (!raw) return null
  const u = raw.toUpperCase()
  if (u === "SPECIAL") return "Special"
  let m = u.match(/^S0*(\d+)E0*(\d+)([A-Z]?)$/)
  if (m) return `S${m[1]} E${m[2]}${m[3].toLowerCase()}`
  m = u.match(/^S0*(\d+)BONUS0*(\d*)$/)
  if (m) return m[2] ? `S${m[1]} Bonus ${m[2]}` : `S${m[1]} Bonus`
  m = u.match(/^S0*(\d+)$/)
  if (m) return `Season ${m[1]}`
  return raw
}
