"use client"

import Link from "next/link"
import type { FeedJoin } from "@/app/api/feed/joins/route"

// "{Name} joined Linestry" card for the feed page only (Story Guide first
// testers brief, Piece F). Riders tier colour: violet. No em dashes.
export function JoinCard({ join, href, ago }: { join: FeedJoin; href: string; ago: string }) {
  const initial = join.display_name.trim().charAt(0).toUpperCase() || "?"
  const mentions = join.mention_count > 0
    ? `${join.mention_count} podcast ${join.mention_count === 1 ? "mention" : "mentions"}`
    : null
  const second = join.claimed
    ? mentions ? `Claimed their profile, ${mentions}` : "Claimed their profile"
    : mentions
  return (
    <Link
      href={href}
      className="flex items-center gap-3 rounded-xl border border-violet-700/40 bg-violet-500/10 px-4 py-3 transition-colors hover:bg-violet-500/15"
    >
      {join.avatar_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={join.avatar_url} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
      ) : (
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet-600 text-sm font-bold text-white">{initial}</span>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-foreground">
          <span className="font-semibold">{join.display_name}</span> joined Linestry
        </p>
        {second && <p className="truncate text-xs text-muted">{second}</p>}
      </div>
      {ago && <span className="shrink-0 text-[10px] text-muted">{ago}</span>}
    </Link>
  )
}
