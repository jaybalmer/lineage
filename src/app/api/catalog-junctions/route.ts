import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { NextResponse } from "next/server"

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) return null
  return createClient(url, key, { auth: { persistSession: false } })
}

/** Every row. PostgREST caps one select at 1000, and these tables outgrew it. */
async function selectAll(client: SupabaseClient, table: string, cols: string) {
  const out: unknown[] = []
  const [a, b] = cols.split(", ")
  for (let from = 0; ; from += 1000) {
    const { data } = await client.from(table).select(cols).order(a).order(b).range(from, from + 999)
    out.push(...(data ?? []))
    if (!data || data.length < 1000) return out
  }
}

export async function GET() {
  const client = getServiceClient()
  if (!client) {
    return NextResponse.json({
      eventBrands: [], seriesBrands: [],
      communities: [],
      communityPeople: [], communityPlaces: [], communityOrgs: [],
      communityBoards: [], communityEvents: [],
    })
  }

  const [eb, esb, comm, cp, cpl, co, cb, ce] = await Promise.all([
    selectAll(client, "event_brands", "event_id, org_id"),
    selectAll(client, "event_series_brands", "series_id, org_id"),
    // Community data
    client.from("communities").select("*").order("sort_order"),
    selectAll(client, "community_people", "community_id, person_id"),
    selectAll(client, "community_places", "community_id, place_id"),
    selectAll(client, "community_orgs", "community_id, org_id"),
    selectAll(client, "community_boards", "community_id, board_id"),
    selectAll(client, "community_events", "community_id, event_id"),
  ])

  return NextResponse.json({
    eventBrands: eb,
    seriesBrands: esb,
    communities: comm.data ?? [],
    communityPeople: cp,
    communityPlaces: cpl,
    communityOrgs: co,
    communityBoards: cb,
    communityEvents: ce,
  })
}
