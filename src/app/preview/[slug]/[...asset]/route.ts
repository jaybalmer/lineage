// Data file for a stored preview, behind the same password cookie as the page.
import { NextResponse, type NextRequest } from "next/server"
import { storedPreview } from "@/lib/magazine-preview"
import { previewAssetHandler } from "@/lib/magazine-preview-handlers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string; asset: string[] }> },
) {
  const { slug, asset } = await params
  const preview = storedPreview(slug)
  if (!preview) return new NextResponse("Not found", { status: 404 })
  return previewAssetHandler(preview)(req, { params: Promise.resolve({ asset }) })
}
