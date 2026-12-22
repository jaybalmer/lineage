// Files for the magazine preview, behind the same password cookie as the page.
import { SBC_341_PREVIEW } from "@/lib/magazine-preview"
import { previewAssetHandler } from "@/lib/magazine-preview-handlers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = previewAssetHandler(SBC_341_PREVIEW)
