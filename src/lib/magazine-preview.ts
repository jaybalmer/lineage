// Gate and file access for the private magazine previews (see
// src/magazine-preview/README.md). Shared password from the environment, no
// Linestry auth involved. Fails closed: with no password set, nothing is served.
import { createHash, timingSafeEqual } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { getServiceClient } from "@/lib/auth"

export interface MagazinePreview {
  /** Prefix for the cookie salt, distinct id and log lines. */
  id: string
  /** Prefix for the analytics event names. */
  eventPrefix: "blunt_preview" | "magazine_preview"
  /** Used in the unlock email. */
  label: string
  /** Folder under src/magazine-preview, or inside the bucket when one is set. */
  dir: string
  /** Private storage bucket holding the files. The GitHub repo is public, so
   *  anything that must stay private belongs here, never in the repo. */
  bucket?: string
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

/** A preview whose page and data live only in private storage, by folder name. */
export function storedPreview(slug: string): MagazinePreview | null {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return null
  return {
    id: `magazine-preview-${slug}`,
    eventPrefix: "magazine_preview",
    label: slug,
    dir: slug,
    bucket: "magazine-previews",
    cookie: "magazine_preview",
    visitorCookie: "magazine_preview_vid",
    allowed: /^data\.json$/,
    password: () => process.env.MAGAZINE_PREVIEW_PASSWORD,
  }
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

export async function readPreviewFile(preview: MagazinePreview, relativePath: string): Promise<Buffer> {
  if (preview.bucket) {
    const { data, error } = await getServiceClient()
      .storage.from(preview.bucket)
      .download(`${preview.dir}/${relativePath}`)
    if (error) throw error
    return Buffer.from(await data.arrayBuffer())
  }
  return readFile(path.join(process.cwd(), "src/magazine-preview", preview.dir, relativePath))
}
