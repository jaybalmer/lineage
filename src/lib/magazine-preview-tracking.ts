// Visit tracking for the magazine previews (src/magazine-preview/README.md).
// Each unlock, page view and wrong password becomes an analytics_events row
// (category 'content', visible at /admin/activity), and each unlock also emails
// Jay. Records time, rough location from Vercel's geo headers, and browser.
// Never the IP address or the password typed. Best effort: nothing here throws.
import type { NextRequest } from "next/server"
import { captureServerEvent } from "@/lib/analytics-server"
import { EMAIL_REPLY_TO } from "@/lib/emails/shared-header"
import type { MagazinePreview } from "@/lib/magazine-preview"

export type PreviewEvent = "unlocked" | "viewed" | "wrong_password"

interface VisitInfo {
  city: string | null
  region: string | null
  country: string | null
  browser: string
  user_agent: string | null
  referrer: string | null
}

function header(req: NextRequest, name: string): string | null {
  const value = req.headers.get(name)
  if (!value) return null
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** A short "Chrome on Mac" label from the user agent. */
function browserLabel(ua: string | null): string {
  if (!ua) return "Unknown browser"
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Unknown browser"
  const os = /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X/.test(ua)
        ? "Mac"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : null
  return os ? `${browser} on ${os}` : browser
}

export function visitInfo(req: NextRequest): VisitInfo {
  const ua = req.headers.get("user-agent")
  return {
    city: header(req, "x-vercel-ip-city"),
    region: header(req, "x-vercel-ip-country-region"),
    country: header(req, "x-vercel-ip-country"),
    browser: browserLabel(ua),
    user_agent: ua ? ua.slice(0, 300) : null,
    referrer: req.headers.get("referer"),
  }
}

function placeLabel(info: VisitInfo): string {
  const parts = [info.city, info.region, info.country].filter(Boolean)
  return parts.length ? parts.join(", ") : "Unknown location"
}

export async function trackPreviewEvent(
  preview: MagazinePreview,
  event: PreviewEvent,
  info: VisitInfo,
  visitorId: string | null,
): Promise<void> {
  await captureServerEvent({
    category: "content",
    event: `${preview.eventPrefix}_${event}`,
    props: { ...info, visitor_id: visitorId },
    distinctId: visitorId ? `${preview.id}:${visitorId}` : null,
  })
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
}

/** Email Jay that someone got past the password. */
export async function emailUnlock(
  preview: MagazinePreview,
  info: VisitInfo,
  previewUrl: string,
): Promise<void> {
  const key = process.env.RESEND_API_KEY
  if (!key) {
    console.warn(`${preview.id}: RESEND_API_KEY absent, unlock not emailed`)
    return
  }
  const place = placeLabel(info)
  const when = new Date().toLocaleString("en-CA", {
    timeZone: "America/Vancouver",
    dateStyle: "medium",
    timeStyle: "short",
  })
  const lines = [
    `When: ${when} (Vancouver time)`,
    `Where: ${place}`,
    `Browser: ${info.browser}`,
    `Came from: ${info.referrer || "direct (no referrer)"}`,
  ]
  try {
    const { Resend } = await import("resend")
    const { error } = await new Resend(key).emails.send({
      from: "Linestry <noreply@linestry.com>",
      to: "jay@lineage.community",
      replyTo: EMAIL_REPLY_TO,
      subject: `${preview.label} preview opened: ${place}, ${info.browser}`,
      html: `<p>Someone entered the password on the ${preview.label} magazine preview.</p><ul>${lines
        .map((l) => `<li>${escapeHtml(l)}</li>`)
        .join("")}</ul><p><a href="${escapeHtml(previewUrl)}">${escapeHtml(previewUrl)}</a></p><p>Later page views are logged at /admin/activity (category: content).</p>`,
      text: `Someone entered the password on the ${preview.label} magazine preview.\n\n${lines.join("\n")}\n\n${previewUrl}\n\nLater page views are logged at /admin/activity (category: content).`,
    })
    if (error) console.error(`${preview.id} unlock email error:`, error)
  } catch (err) {
    console.error(`${preview.id} unlock email threw:`, err)
  }
}
