// Password-protected magazine preview (see src/magazine-preview/README.md).
import { BLUNT_PREVIEW } from "@/lib/magazine-preview"
import { previewPageHandlers } from "@/lib/magazine-preview-handlers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const { GET, POST } = previewPageHandlers(BLUNT_PREVIEW)
