// Password-protected magazine preview (see src/magazine-preview/README.md).
// A route handler, so it renders outside the app layout and nav.
import { randomUUID } from "node:crypto"
import { NextRequest, NextResponse, after } from "next/server"
import { PREVIEW_COOKIE, cookieIsValid, previewEnabled, readPreviewFile, tokenForPassword } from "@/lib/magazine-preview"
import { VISITOR_COOKIE, emailUnlock, trackPreviewEvent, visitInfo } from "@/lib/magazine-preview-tracking"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
}

function gatePage(wrong: boolean): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Linestry magazine pilot</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F6F6F5;color:#1C1917;font-family:system-ui,sans-serif}
form{background:#fff;border:1px solid #E7E5E4;border-radius:14px;padding:28px;width:min(360px,calc(100vw - 32px));box-sizing:border-box}
h1{font-size:20px;margin:0 0 6px}p{margin:0 0 18px;color:#78716C;font-size:14px;line-height:1.5}
label{display:block;font-size:13px;font-weight:600;margin-bottom:6px}
input{width:100%;box-sizing:border-box;font:inherit;padding:10px 12px;border:1px solid #D6D3D1;border-radius:8px}
button{margin-top:14px;width:100%;font:inherit;font-weight:600;padding:10px;border:0;border-radius:8px;background:#2563EB;color:#fff;cursor:pointer}
.err{color:#B91C1C;font-size:13px;margin-top:10px}</style></head>
<body><form method="post"><h1>Linestry magazine pilot</h1><p>This is a private preview. Enter the password you were given to open it.</p>
<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
${wrong ? '<div class="err">That password is not right. Check it and try again.</div>' : ""}
<button type="submit">Open the preview</button></form></body></html>`
}

export async function GET(req: NextRequest) {
  if (!previewEnabled()) return new NextResponse("Not found", { status: 404 })
  if (!cookieIsValid(req.cookies.get(PREVIEW_COOKIE)?.value)) {
    return new NextResponse(gatePage(false), { status: 401, headers: HEADERS })
  }
  const info = visitInfo(req)
  const visitorId = req.cookies.get(VISITOR_COOKIE)?.value ?? null
  after(() => trackPreviewEvent("blunt_preview_viewed", info, visitorId))
  const page = await readPreviewFile("index.html")
  return new NextResponse(new Uint8Array(page), { headers: HEADERS })
}

export async function POST(req: NextRequest) {
  if (!previewEnabled()) return new NextResponse("Not found", { status: 404 })
  const form = await req.formData().catch(() => null)
  const given = form?.get("password")
  const token = typeof given === "string" ? tokenForPassword(given) : null
  const info = visitInfo(req)
  const knownVisitor = req.cookies.get(VISITOR_COOKIE)?.value ?? null
  if (!token) {
    after(() => trackPreviewEvent("blunt_preview_wrong_password", info, knownVisitor))
    return new NextResponse(gatePage(true), { status: 401, headers: HEADERS })
  }
  const pathname = req.nextUrl.pathname.replace(/\/$/, "")
  const visitorId = knownVisitor ?? randomUUID()
  const previewUrl = new URL(pathname, req.url).toString()
  after(async () => {
    await Promise.all([
      trackPreviewEvent("blunt_preview_unlocked", info, visitorId),
      emailUnlock(info, previewUrl),
    ])
  })
  const res = NextResponse.redirect(new URL(pathname, req.url), 303)
  const cookie = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: pathname,
    maxAge: 60 * 60 * 24 * 30,
  }
  res.cookies.set(PREVIEW_COOKIE, token, cookie)
  // Anonymous id so /admin/activity can tell one visitor's return visits apart
  // from a second person; set once, kept for a year.
  res.cookies.set(VISITOR_COOKIE, visitorId, { ...cookie, maxAge: 60 * 60 * 24 * 365 })
  return res
}
