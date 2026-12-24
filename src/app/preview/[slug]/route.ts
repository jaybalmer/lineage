// Password-protected preview read from private storage
// (see src/magazine-preview/README.md).
import { NextResponse, type NextRequest } from "next/server"
import { storedPreview } from "@/lib/magazine-preview"
import { previewPageHandlers } from "@/lib/magazine-preview-handlers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Context = { params: Promise<{ slug: string }> }

export async function GET(req: NextRequest, { params }: Context) {
  const preview = storedPreview((await params).slug)
  return preview ? previewPageHandlers(preview).GET(req) : new NextResponse("Not found", { status: 404 })
}

export async function POST(req: NextRequest, { params }: Context) {
  const preview = storedPreview((await params).slug)
  return preview ? previewPageHandlers(preview).POST(req) : new NextResponse("Not found", { status: 404 })
}
