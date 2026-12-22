// Gate and file access for the private magazine previews (see
// src/magazine-preview/README.md). Shared password from the environment, no
// Linestry auth involved. Fails closed: with no password set, nothing is served.
import { createHash, timingSafeEqual } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"

export interface MagazinePreview {
  /** Prefix for the cookie salt, distinct id and log lines. */
  id: string
  /** Prefix for the analytics event names. */
  eventPrefix: "blunt_preview" | "sbc_341_preview"
  /** Used in the unlock email. */
  label: string
  /** Folder under src/magazine-preview. */
  dir: string
  cookie: string
  visitorCookie: string
  /** The only files the asset route may serve. */
  allowed: RegExp
  password: () => string | undefined
}

export const BLUNT_PREVIEW: MagazinePreview = {
  id: "blunt-preview",
  eventPrefix: "blunt_preview",
  label: "Blunt",
  dir: "blunt",
  cookie: "blunt_preview",
  visitorCookie: "blunt_preview_vid",
  allowed: /^(data\.json|(pages|stories)\/[a-z0-9]+\.jpg)$/,
  password: () => process.env.BLUNT_PREVIEW_PASSWORD,
}

export const SBC_341_PREVIEW: MagazinePreview = {
  id: "sbc-341-preview",
  eventPrefix: "sbc_341_preview",
  label: "Snowboard Canada Vol. 34.1",
  dir: "sbc-341",
  cookie: "sbc_341_preview",
  visitorCookie: "sbc_341_preview_vid",
  allowed: /^data\.json$/,
  // Shares the Blunt password until it is given one of its own.
  password: () => process.env.SBC_PREVIEW_PASSWORD?.trim() || process.env.BLUNT_PREVIEW_PASSWORD,
}

function password(preview: MagazinePreview): string | null {
  return preview.password()?.trim() || null
}

/** The cookie holds a hash of the password, never the password itself. */
function tokenFor(preview: MagazinePreview, value: string): string {
  return createHash("sha256").update(`${preview.id}:${value}`).digest("hex")
}

function same(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

export function previewEnabled(preview: MagazinePreview): boolean {
  return password(preview) !== null
}

/** The cookie value to set when the given password is right, otherwise null. */
export function tokenForPassword(preview: MagazinePreview, given: string): string | null {
  const real = password(preview)
  if (!real) return null
  const token = tokenFor(preview, given)
  return same(token, tokenFor(preview, real)) ? token : null
}

export function cookieIsValid(preview: MagazinePreview, value: string | undefined): boolean {
  const real = password(preview)
  return !!real && !!value && same(value, tokenFor(preview, real))
}

export function readPreviewFile(preview: MagazinePreview, relativePath: string): Promise<Buffer> {
  return readFile(path.join(process.cwd(), "src/magazine-preview", preview.dir, relativePath))
}
