// Videos (events with event_type='video') and their credits.

import { parseYouTubeId } from "@/lib/utils"
import type { Event, EventCredit } from "@/types"

/** Credit roles in page order. */
export const CREDIT_ROLES: { role: EventCredit["role"]; label: string; plural: string }[] = [
  { role: "rider", label: "Rider", plural: "Riders" },
  { role: "director", label: "Director", plural: "Directed by" },
  { role: "filmer", label: "Filmer", plural: "Filmed by" },
  { role: "editor", label: "Editor", plural: "Edited by" },
  { role: "photographer", label: "Photographer", plural: "Photography" },
  { role: "producer", label: "Producer", plural: "Produced by" },
  { role: "other", label: "Appears", plural: "Also appears" },
]

export function creditRoleLabel(role: EventCredit["role"]): string {
  return CREDIT_ROLES.find((r) => r.role === role)?.label ?? "Credit"
}

/** Cover art, else the YouTube frame grab. Never stored, derived each render. */
export function videoPosterUrl(event: Event): string | null {
  if (event.image_url) return event.image_url
  const id = event.youtube_url ? parseYouTubeId(event.youtube_url) : null
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null
}

export function videoWatchUrl(event: Event): string | null {
  return event.youtube_url || event.website_url || null
}
