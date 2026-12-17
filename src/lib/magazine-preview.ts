// Gate and file access for the Blunt magazine preview (see
// src/magazine-preview/README.md). Shared password from the environment, no
// Linestry auth involved. Fails closed: with no password set, nothing is served.
import { createHash, timingSafeEqual } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"

export const PREVIEW_COOKIE = "blunt_preview"

const DIR = path.join(process.cwd(), "src/magazine-preview/blunt")

function password(): string | null {
  const value = process.env.BLUNT_PREVIEW_PASSWORD?.trim()
  return value ? value : null
}

/** The cookie holds a hash of the password, never the password itself. */
function tokenFor(value: string): string {
  return createHash("sha256").update(`blunt-preview:${value}`).digest("hex")
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function previewEnabled(): boolean {
  return password() !== null
}

/** The cookie value to set when the given password is right, otherwise null. */
export function tokenForPassword(given: string): string | null {
  const real = password()
  if (!real) return null
  const token = tokenFor(given)
  return same(token, tokenFor(real)) ? token : null
}

export function cookieIsValid(value: string | undefined): boolean {
  const real = password()
  return !!real && !!value && same(value, tokenFor(real))
}

export function readPreviewFile(relativePath: string): Promise<Buffer> {
  return readFile(path.join(DIR, relativePath))
}
