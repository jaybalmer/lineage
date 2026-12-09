"use client"

// One fetch of GET /api/fnrad/archive/summary per node per page load, shared by
// every component that asks (the rider card's stat tiles and the "See {name}'s
// path" link both read it). null while loading or on any failure.

import { useEffect, useState } from "react"
import type { ArchiveSummary, ArchiveType } from "@/lib/fnrad-archive-shared"

const inflight = new Map<string, Promise<ArchiveSummary | null>>()

function load(key: string): Promise<ArchiveSummary | null> {
  let p = inflight.get(key)
  if (!p) {
    p = fetch(`/api/fnrad/archive/summary?focus=${encodeURIComponent(key)}`)
      .then((r) => (r.ok ? (r.json() as Promise<ArchiveSummary>) : null))
      .catch(() => null)
    p.then((d) => { if (!d) inflight.delete(key) }) // retry a failure next time
    inflight.set(key, p)
  }
  return p
}

export function useArchiveSummary(type: ArchiveType, id: string | null | undefined): ArchiveSummary | null {
  const key = id ? `${type}:${id}` : null
  const [state, setState] = useState<{ key: string; data: ArchiveSummary | null } | null>(null)
  useEffect(() => {
    if (!key) return
    let live = true
    load(key).then((d) => { if (live) setState({ key, data: d }) })
    return () => { live = false }
  }, [key])
  return state && state.key === key ? state.data : null
}
