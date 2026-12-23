"use client"

// The page for a video (event_type='video'), rendered by events/[id]/page.tsx in
// place of the contest-style instance view.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Nav } from "@/components/ui/nav"
import { CommunityLink } from "@/components/ui/community-link"
import { AddStoryModal } from "@/components/ui/add-story-modal"
import { EditEventModal } from "@/components/ui/edit-event-modal"
import { UnverifiedBadge } from "@/components/ui/badge"
import { StoryCard } from "@/components/feed/story-card"
import { EntityMentions } from "@/components/feed/entity-mentions"
import { EntityMagazines } from "@/components/magazines/entity-magazines"
import { useLineageStore, isAuthUser } from "@/store/lineage-store"
import { usePersonHref } from "@/lib/use-person-href"
import { entityHref } from "@/lib/entity-links"
import { supabase } from "@/lib/supabase"
import { CREDIT_ROLES, videoPosterUrl, videoWatchUrl } from "@/lib/videos"
import type { Event, EventCredit, Story } from "@/types"

function Poster({ event }: { event: Event }) {
  const [failed, setFailed] = useState(false)
  const src = videoPosterUrl(event)
  const watch = videoWatchUrl(event)
  const art = src && !failed ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={`${event.name} cover`} className="w-full h-full object-cover" onError={() => setFailed(true)} />
  ) : (
    <div className="w-full h-full flex items-center justify-center text-4xl bg-surface-active" aria-hidden>🎬</div>
  )
  const frame = "block aspect-video w-full sm:w-64 shrink-0 rounded-lg overflow-hidden border border-border-default"
  return watch
    ? <a href={watch} target="_blank" rel="noopener noreferrer" className={frame} aria-label={`Watch ${event.name}`}>{art}</a>
    : <div className={frame}>{art}</div>
}

function Credits({ credits }: { credits: EventCredit[] }) {
  const personLink = usePersonHref()
  const groups = useMemo(
    () => CREDIT_ROLES
      .map(({ role, plural }) => ({
        role,
        label: plural,
        rows: credits.filter((c) => c.role === role).sort((a, b) => (a.position ?? 999) - (b.position ?? 999)),
      }))
      .filter((g) => g.rows.length > 0),
    [credits],
  )
  if (groups.length === 0) return null
  return (
    <section className="mb-8">
      <h2 className="text-xs font-semibold text-muted uppercase tracking-widest mb-3">Credits</h2>
      <div className="bg-surface border border-border-default rounded-xl divide-y divide-border-default">
        {groups.map((g) => (
          <div key={g.role} className="px-4 py-3 sm:flex sm:gap-4">
            <div className="text-xs text-muted sm:w-28 shrink-0 mb-1 sm:mb-0 sm:pt-0.5">{g.label}</div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {g.rows.map((c) => c.person_id ? (
                <Link key={c.id} href={personLink(c.person_id)} className="text-sm text-foreground underline decoration-border-default underline-offset-4 hover:text-violet-500 hover:decoration-current transition-colors">
                  {c.credited_as}
                </Link>
              ) : (
                <span key={c.id} className="text-sm text-foreground">{c.credited_as}</span>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-muted mt-2">Not the full credit roll. Names are spelled as the source printed them.</p>
    </section>
  )
}

export function VideoView({ instance, stories, setStories }: {
  instance: Event
  stories: Story[]
  setStories: React.Dispatch<React.SetStateAction<Story[]>>
}) {
  const { catalog, activePersonId, membership } = useLineageStore()
  const isAuth = isAuthUser(activePersonId)
  const [credits, setCredits] = useState<EventCredit[]>([])
  const [orgIds, setOrgIds] = useState<string[]>([])
  const [addingStory, setAddingStory] = useState(false)
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    let live = true
    supabase.from("event_credits").select("*").eq("event_id", instance.id)
      .then(({ data }) => { if (live) setCredits((data ?? []) as EventCredit[]) })
    fetch(`/api/events/${instance.id}/connections`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live) setOrgIds(((d?.orgs ?? []) as { ref_id: string }[]).map((o) => o.ref_id)) })
      .catch(() => {})
    return () => { live = false }
  }, [instance.id])

  const orgs = orgIds.flatMap((id) => catalog.orgs.filter((o) => o.id === id))
  // Printed companies with no linked org stay as text.
  const companyText = (instance.production_company ?? "").split(" / ").map((s) => s.trim())
    .filter((s) => s && !orgs.some((o) => o.name.trim().toLowerCase() === s.toLowerCase()))
  const watch = videoWatchUrl(instance)

  return (
    <div className="min-h-screen bg-background text-foreground">
      <Nav />
      {addingStory && (
        <AddStoryModal
          onClose={() => setAddingStory(false)}
          onSaved={(s) => { setStories((prev) => [s, ...prev]); setAddingStory(false) }}
          defaults={{ linkedEventId: instance.id }}
        />
      )}
      {editing && <EditEventModal event={instance} onClose={() => setEditing(false)} />}

      <div className="max-w-3xl mx-auto px-4 py-8">
        <div className="text-xs text-muted mb-6">
          <CommunityLink href="/events?tab=videos" className="hover:text-foreground">Videos</CommunityLink>
          <span className="mx-2">/</span>
          <span>{instance.name}</span>
        </div>

        <div className="bg-surface border border-border-default rounded-xl p-5 mb-8 flex flex-col sm:flex-row gap-5">
          <Poster event={instance} />
          <div className="min-w-0 flex-1">
            <div className="text-xs text-muted uppercase tracking-widest mb-1">
              Video{instance.year ? ` · ${instance.year}` : ""}
            </div>
            <div className="flex items-start justify-between gap-2">
              <h1 className="text-2xl font-bold">{instance.name}</h1>
              {isAuth && membership.is_editor && (
                <button
                  onClick={() => setEditing(true)}
                  className="shrink-0 text-xs text-muted hover:text-foreground transition-colors px-2 py-1 border border-border-default rounded-lg hover:border-blue-500/40"
                >
                  Edit
                </button>
              )}
            </div>
            {(orgs.length > 0 || companyText.length > 0) && (
              <div className="text-sm text-muted mt-1 flex flex-wrap gap-x-3">
                {orgs.map((o) => (
                  <CommunityLink key={o.id} href={entityHref(o.id, "org", catalog)} className="hover:text-foreground underline decoration-border-default underline-offset-4">
                    {o.name}
                  </CommunityLink>
                ))}
                {companyText.map((s) => <span key={s}>{s}</span>)}
              </div>
            )}
            {instance.community_status === "unverified" && !instance.added_by && <div className="mt-2"><UnverifiedBadge /></div>}
            {instance.description && <p className="text-muted text-sm mt-2 leading-relaxed">{instance.description}</p>}
            {watch && (
              <a
                href={watch}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block mt-4 px-4 py-2 rounded-lg bg-[#1C1917] text-sm font-medium text-white hover:bg-[#292524] transition-colors"
              >
                Watch ↗
              </a>
            )}
          </div>
        </div>

        <Credits credits={credits} />

        {(stories.length > 0 || isAuth) && (
          <section className="mb-8">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-xs font-semibold text-muted uppercase tracking-widest">Stories</h2>
              {isAuth && (
                <button onClick={() => setAddingStory(true)} className="text-xs text-violet-500 hover:text-violet-400 transition-colors">
                  ✍ Add a story
                </button>
              )}
            </div>
            {stories.length === 0 ? (
              <div className="py-8 text-center border border-dashed border-border-default rounded-xl text-xs text-muted">No stories yet.</div>
            ) : (
              <div className="space-y-3">
                {stories.map((s) => (
                  <StoryCard
                    key={s.id}
                    story={s}
                    isOwn={s.author_id === activePersonId}
                    onDelete={(sid) => setStories((prev) => prev.filter((x) => x.id !== sid))}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        <EntityMentions subjectType="event" subjectId={instance.id} className="mb-8" />
        <EntityMagazines key={instance.id} type="event" id={instance.id} className="mb-8" />
      </div>
    </div>
  )
}
