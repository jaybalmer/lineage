import type { SupabaseClient } from "@supabase/supabase-js"

/** Where a claim request's node went once its people row is gone. */
export interface ResolvedNode {
  id: string
  display_name: string
  /** The profile (member account) is what the request now points at. */
  kind: "person" | "account"
}

/**
 * Work out where an orphaned claim request's node ended up. Order matters:
 *
 *  1. profiles.id = node_id. merge_person_into repoints claim_requests.node_id
 *     to the canonical row, and when that canonical is a member account the
 *     request points at a profiles id that never had (or no longer has) a
 *     people row. Not a missing person at all: the account is live.
 *  2. people.merged_from_id, 3. profiles.merged_from_id.
 *  4. merge_log.ghost_id, resolved through canonical_id.
 *
 * Returns null when there is no trace. Read-only; never throws on a miss.
 */
export async function resolveMissingNode(db: SupabaseClient, nodeId: string): Promise<ResolvedNode | null> {
  async function lookup(
    table: "people" | "profiles",
    column: "id" | "merged_from_id",
    value: string,
  ): Promise<ResolvedNode | null> {
    const { data } = await db
      .from(table)
      .select("id, display_name")
      .eq(column, value)
      .limit(1)
      .maybeSingle()
    if (!data) return null
    return {
      id: data.id as string,
      display_name: (data.display_name as string | null) ?? "Unknown",
      kind: table === "profiles" ? "account" : "person",
    }
  }

  const direct =
    (await lookup("profiles", "id", nodeId)) ??
    (await lookup("people", "merged_from_id", nodeId)) ??
    (await lookup("profiles", "merged_from_id", nodeId))
  if (direct) return direct

  const { data: log } = await db
    .from("merge_log")
    .select("canonical_id")
    .eq("ghost_id", nodeId)
    .order("merged_at", { ascending: false })
    .limit(1)
    .maybeSingle()
  const canonicalId = log?.canonical_id as string | null | undefined
  if (!canonicalId) return null
  return (await lookup("people", "id", canonicalId)) ?? (await lookup("profiles", "id", canonicalId))
}
