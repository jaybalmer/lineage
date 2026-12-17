// Data and page images for the magazine preview, behind the same password
// cookie as the page (see src/magazine-preview/README.md).
import { NextRequest, NextResponse } from "next/server"
import { PREVIEW_COOKIE, cookieIsValid, readPreviewFile } from "@/lib/magazine-preview"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Only the prototype's own files; nothing else on disk is reachable.
const ALLOWED = /^(data\.json|(pages|stories)\/[a-z0-9]+\.jpg)$/

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ community: string; asset: string[] }> },
) {
  const { asset } = await params
  const relativePath = asset.join("/")
  if (!ALLOWED.test(relativePath) || !cookieIsValid(req.cookies.get(PREVIEW_COOKIE)?.value)) {
    return new NextResponse("Not found", { status: 404 })
  }
  try {
    const file = await readPreviewFile(relativePath)
    return new NextResponse(new Uint8Array(file), {
      headers: {
        "Content-Type": relativePath.endsWith(".json") ? "application/json; charset=utf-8" : "image/jpeg",
        "Cache-Control": "private, max-age=3600",
        "X-Robots-Tag": "noindex, nofollow",
      },
    })
  } catch {
    return new NextResponse("Not found", { status: 404 })
  }
}
