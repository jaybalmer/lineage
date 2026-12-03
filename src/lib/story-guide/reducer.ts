// Session draft state (brief T5). A component-level reducer: NOT the persisted
// Zustand store. The guide's tools and the tap-to-edit cards dispatch the same
// actions, so a voice correction and a click behave identically.

import type { DraftItem, ItemPatch } from "./types"

export type DraftState = {
  items: DraftItem[]
  /** Item id to the short handle the guide uses (i1, i2, ...). */
  handleOf: Record<string, string>
  idOf: Record<string, string>
  next: number
  /** Last item touched, for the highlight in both views. */
  touched: string | null
  touchedAt: number
}

export type DraftAction =
  | { type: "load"; items: DraftItem[] }
  | { type: "add"; item: DraftItem }
  | { type: "update"; id: string; patch: ItemPatch }
  | { type: "touch"; id: string | null }

export const initialDraft: DraftState = { items: [], handleOf: {}, idOf: {}, next: 1, touched: null, touchedAt: 0 }

function withHandle(s: DraftState, id: string): Pick<DraftState, "handleOf" | "idOf" | "next"> {
  if (s.handleOf[id]) return { handleOf: s.handleOf, idOf: s.idOf, next: s.next }
  const h = `i${s.next}`
  return { handleOf: { ...s.handleOf, [id]: h }, idOf: { ...s.idOf, [h]: id }, next: s.next + 1 }
}

export function draftReducer(s: DraftState, a: DraftAction): DraftState {
  switch (a.type) {
    case "load": {
      // Handles follow draft order, matching the server's resume summary.
      let acc: DraftState = { ...initialDraft, items: a.items }
      for (const it of a.items) acc = { ...acc, ...withHandle(acc, it.id) }
      return acc
    }
    case "add":
      return { ...s, ...withHandle(s, a.item.id), items: [...s.items, a.item], touched: a.item.id, touchedAt: Date.now() }
    case "update":
      return {
        ...s,
        items: s.items.map((it) => (it.id === a.id ? { ...it, ...a.patch } : it)),
        touched: a.patch.status === "removed" ? null : a.id,
        touchedAt: Date.now(),
      }
    case "touch":
      return { ...s, touched: a.id, touchedAt: Date.now() }
  }
}

/** Resolve a handle (i3) or a raw id from the guide to an item id. */
export function resolveId(s: DraftState, ref: unknown): string | null {
  if (typeof ref !== "string") return null
  const r = ref.trim()
  if (s.idOf[r]) return s.idOf[r]
  if (s.handleOf[r]) return r
  return null
}
