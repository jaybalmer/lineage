import Link from "next/link"
import { redirect } from "next/navigation"
import { getServiceClient, requireEditor } from "@/lib/auth"
import { RefutedMentionsClient, type RefutedRow } from "./refuted-client"

// Refuted mentions (episode page brief, follow-up 2): every archive mention a
// member said was "Not me", newest first, with whether it has been handed on
// to the rider it really is. Editors reassign the unclaimed ones, or
// re-publish a refute that was a mistake. /admin/* is also gated by the layout.

export const dynamic = "force-dynamic"

type Raw = {
  id: string
  episode_event_id: string
  subject_id: string
  timestamp_seconds: number | null
  excerpt: string | null
  story_title: string | null
  story_start_year: number | null
  refuted_by: string | null
  refuted_at: string
}

export default async function RefutedMentionsPage() {
  const { response } = await requireEditor()
  if (response) redirect(response.status === 401 ? "/auth/signin" : "/")

  const db = getServiceClient()
  const { data, error } = await db
    .from("mentions")
    .select("id, episode_event_id, subject_id, timestamp_seconds, excerpt, story_title, story_start_year, refuted_by, refuted_at")
    .not("refuted_at", "is", null)
    .order("refuted_at", { ascending: false })
    .limit(500)
  if (error) {
    return <div className="min-h-screen bg-background p-8 text-sm text-red-600">Failed to load refuted mentions: {error.message}</div>
  }
  const rows = (data ?? []) as Raw[]
  const ids = rows.map((r) => r.id)

  const { data: copyData } = ids.length
    ? await db.from("mentions").select("id, reassigned_from, subject_id, status, confirmed_at").in("reassigned_from", ids)
    : { data: [] }
  const copies = (copyData ?? []) as { id: string; reassigned_from: string; subject_id: string; status: string; confirmed_at: string | null }[]

  // Names: episodes, and people from both catalogs (ids are text, mixed-shape).
  const episodeIds = [...new Set(rows.map((r) => r.episode_event_id))]
  const personIds = [...new Set([...rows.map((r) => r.subject_id), ...rows.map((r) => r.refuted_by ?? ""), ...copies.map((c) => c.subject_id)].filter(Boolean))]
  const uuidIds = personIds.filter((p) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p))
  const [{ data: eps }, { data: people }, { data: profiles }] = await Promise.all([
    episodeIds.length ? db.from("events").select("id, name").in("id", episodeIds) : Promise.resolve({ data: [] }),
    personIds.length ? db.from("people").select("id, display_name").in("id", personIds) : Promise.resolve({ data: [] }),
    uuidIds.length ? db.from("profiles").select("id, display_name").in("id", uuidIds) : Promise.resolve({ data: [] }),
  ])
  const epName = new Map(((eps ?? []) as { id: string; name: string }[]).map((e) => [e.id, e.name]))
  const name = new Map<string, string>()
  for (const p of [...((people ?? []) as { id: string; display_name: string | null }[]), ...((profiles ?? []) as { id: string; display_name: string | null }[])]) {
    if (p.display_name) name.set(p.id, p.display_name)
  }
  const copyOf = new Map(copies.map((c) => [c.reassigned_from, c]))

  const list: RefutedRow[] = rows.map((r) => {
    const c = copyOf.get(r.id)
    return {
      id: r.id,
      episode_event_id: r.episode_event_id,
      episode: epName.get(r.episode_event_id) ?? "Podcast episode",
      seconds: r.timestamp_seconds,
      story_title: r.story_title,
      excerpt: r.excerpt,
      year: r.story_start_year,
      subject_id: r.subject_id,
      subject: name.get(r.subject_id) ?? "Unknown member",
      refuted_at: r.refuted_at,
      copy: c ? { id: c.id, subject_id: c.subject_id, name: name.get(c.subject_id) ?? "Unknown rider", confirmed: Boolean(c.confirmed_at), published: c.status === "published" } : null,
    }
  })

  return (
    <div className="min-h-screen bg-background text-foreground">
      <main className="mx-auto max-w-4xl px-4 pb-16 pt-6">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="text-2xl font-extrabold" style={{ fontFamily: "var(--font-display)" }}>Refuted mentions</h1>
          <Link href="/admin" className="text-sm text-muted hover:text-foreground">Back to admin</Link>
        </div>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Archive mentions a member said were &ldquo;Not me&rdquo;. They are off that member&rsquo;s record everywhere. Reassign an unclaimed one to the rider it really is, or re-publish it if the refute was a mistake.
        </p>
        <RefutedMentionsClient rows={list} />
      </main>
    </div>
  )
}
