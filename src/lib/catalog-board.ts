// Member board creation, shared by POST /api/catalog/entity and
// POST /api/senditdb/pick so the dedup probe, the whitelisted row and the
// +2 token award are one implementation (Send It DB brief, A3 / D17).

import type { SupabaseClient } from "@supabase/supabase-js"
import { awardContributionTokens } from "@/lib/tokens"

export interface MemberBoardInput {
  id: string
  brand: string
  model: string
  model_year: number | null
  shape?: string | null
  external_ref?: string | null
  image_url?: string | null
}

export type MemberBoardResult =
  | { status: "created"; id: string; tokens_awarded: number }
  | { status: "duplicate"; id: string }
  | { status: "error"; error: string; code?: string }

/** Escape ilike wildcards so the dedup probe is an exact, case-insensitive match. */
export function ilikeExact(value: string): string {
  return value.replace(/([%_\\])/g, "\\$1")
}

/** A new board id in the same shape the client mints (`board_<ms>_<rand>`). */
export function newBoardId(): string {
  return `board_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
}

export async function insertMemberBoard(
  db: SupabaseClient,
  userId: string,
  input: MemberBoardInput,
): Promise<MemberBoardResult> {
  let probe = db.from("boards").select("id")
    .ilike("brand", ilikeExact(input.brand)).ilike("model", ilikeExact(input.model))
  if (input.model_year !== null) probe = probe.eq("model_year", input.model_year)
  const { data: existing } = await probe.limit(1)
  const duplicateId = (existing?.[0]?.id as string | undefined) ?? null
  if (duplicateId) return { status: "duplicate", id: duplicateId }

  const row = {
    id: input.id,
    brand: input.brand,
    model: input.model,
    model_year: input.model_year,
    shape: input.shape ?? null,
    external_ref: input.external_ref ?? null,
    // Optional cover image captured at creation time. Already a permanent
    // Supabase Storage URL (uploaded / archived client-side before submit).
    image_url: input.image_url ?? null,
    community_status: "unverified",
    added_by: userId,
  }
  const { error } = await db.from("boards").insert(row)
  if (error) {
    console.error("[catalog-board] boards insert failed:", error)
    return { status: "error", error: error.message, code: error.code }
  }

  // Token earning (brief §5.1): a new reusable catalog node is +2, under the
  // daily content cap. source_ref stamps the award with the entity (BUG-103).
  const tokens = await awardContributionTokens(db, userId, 2, "contribution_entity", `entity:${input.id}`)
  return { status: "created", id: input.id, tokens_awarded: tokens }
}
