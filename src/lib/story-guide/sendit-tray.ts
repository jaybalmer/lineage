// Send It DB in the Story Guide board tray (brief Part C, C2 and C3).

import type { TrayBoard } from "@/lib/story-guide/boards"
import { brandsEquivalent, modelYearOfSeason, modelsEquivalent, type SenditBoard } from "@/lib/senditdb-shared"

export type TrayOption = TrayBoard & {
  /** The Send It DB record for this board and season, when there is one. */
  sendit?: SenditBoard
  /** A season Linestry does not have yet; picking it finds or creates the board. */
  fromSendit?: boolean
}

/**
 * Linestry's own options first, each given its Send It DB record (the one the
 * board is linked to, else same model and model year) so a board without a
 * picture gets one (C2). Then seasons no option covers, nearest first, as extra
 * options (C3), up to 8 in all. Partial matches never join the tray, and with
 * no records the tray is Linestry's own options unchanged (C6).
 */
export function senditTray(own: (TrayBoard & { senditdb_id?: number | null })[], matches: SenditBoard[], around: number | null | undefined): TrayOption[] {
  const records = matches.filter((m) => m.match !== "partial" && modelYearOfSeason(m.season) != null)
  const used = new Set<number>()
  const options: TrayOption[] = own.map((b) => {
    const rec = records.find((m) => b.senditdb_id != null && m.id === b.senditdb_id)
      ?? records.find((m) => !used.has(m.id) && modelYearOfSeason(m.season) === b.model_year && brandsEquivalent(m.brand, b.brand) && modelsEquivalent(m.model, b.model))
    if (rec) used.add(rec.id)
    return rec ? { ...b, sendit: rec } : { ...b }
  })
  const near = (y: number) => (around ? Math.abs(y - around) : 0)
  const extra = records
    .filter((m) => !used.has(m.id) && !own.some((b) => b.model_year === modelYearOfSeason(m.season) && modelsEquivalent(m.model, b.model)))
    .sort((a, z) => near(modelYearOfSeason(a.season)!) - near(modelYearOfSeason(z.season)!))
  for (const m of extra) {
    if (options.length >= 8) break
    options.push({ id: `sendit:${m.id}`, brand: m.brand, model: m.model, model_year: modelYearOfSeason(m.season)!, image_url: null, sendit: m, fromSendit: true })
  }
  return options
}
