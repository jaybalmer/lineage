// The board tray (brief Phase 2): catalog boards that match a spoken brand and
// model, nearest model year first. Every match is an option, with or without a
// picture (D10); the year shown is the season of the model year (D9).
//
// No imports, so the node tests can load it directly: the scorer is passed in
// (match.ts builds the app's searchBoards from similarity.ts).

type Scorer = { normalise: (s: string) => string; similarity: (q: string, name: string) => number }

export type TrayBoard = { id: string; brand: string; model: string; model_year: number; image_url?: string | null }

export const seasonOf = (modelYear: number) => `${modelYear - 1}/${String(modelYear).slice(2)}`

export const makeBoardSearch = ({ normalise, similarity }: Scorer) => function searchBoards(boards: TrayBoard[], brand: string, model: string, aroundYear?: number | null, limit = 8): TrayBoard[] {
  const b = normalise(brand ?? "")
  const m = normalise(model ?? "")
  const scored = boards
    .map((x) => {
      const bs = b ? similarity(b, normalise(x.brand)) : 1
      const ms = m ? Math.max(similarity(m, normalise(x.model)), similarity(m, normalise(`${x.brand} ${x.model}`))) : 0.5
      return { x, bs, ms }
    })
    .filter((s) => s.bs >= 0.75 && s.ms >= 0.6)
  const near = (y: number) => (aroundYear ? Math.abs(y - aroundYear) : 0)
  return scored
    .sort((p, q) => q.ms - p.ms || near(p.x.model_year) - near(q.x.model_year) || p.x.model_year - q.x.model_year)
    .slice(0, limit)
    .map((s) => s.x)
}
