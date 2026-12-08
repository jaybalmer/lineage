// Who gets the automatic Timeline video (the TimelinePlayer behind the play
// button on the rider card).
//
// Members only: a paid tier (annual, lifetime, founding) is a better signal of
// someone who fills in their timeline, and for most free or unclaimed riders the
// auto-generated video is so sparse it makes the profile look thin. A member can
// also hide it from visitors with profiles.timeline_video_enabled (default true,
// toggled at /me/settings/public-timeline). The owner always sees their own
// button while they are a member, so they can still preview it after hiding it.

export const TIMELINE_VIDEO_TIERS = new Set(["annual", "lifetime", "founding"])

export function isTimelineVideoTier(tier: string | null | undefined): boolean {
  return !!tier && TIMELINE_VIDEO_TIERS.has(tier)
}

/** Whether the rider card shows the Timeline video button.
 *  `enabled` is profiles.timeline_video_enabled; null/undefined means the
 *  default (on), so only an explicit false hides it. */
export function showTimelineVideo(opts: {
  tier: string | null | undefined
  enabled: boolean | null | undefined
  isOwner: boolean
}): boolean {
  if (!isTimelineVideoTier(opts.tier)) return false
  if (opts.isOwner) return true
  return opts.enabled !== false
}
