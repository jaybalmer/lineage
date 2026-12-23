# Magazine preview

The preview uses `src/lib/magazine-preview.ts` (its config),
`magazine-preview-handlers.ts` (routes and password form) and
`magazine-preview-tracking.ts`.

## Blunt Issue 4.0 pilot

A self-contained, password-protected prototype served at
`/[community]/brands/blunt`. It is NOT part of the product: no catalog reads or
writes, no Linestry auth. The only database write is visit tracking (below). It exists so a prospective archive host can see how an
indexed magazine issue would appear on Linestry.

- `blunt/index.html`, `blunt/data.json`, `blunt/pages/`, `blunt/stories/`: the
  prototype. These files live outside `public/` on purpose, so the page scans
  are only served by the gated route handlers.
- The password is the
  `BLUNT_PREVIEW_PASSWORD` environment variable. With it unset, both routes
  return 404.
- Routes: `src/app/(community)/[community]/brands/blunt/route.ts` (page and
  password form) and `.../blunt/[...asset]/route.ts` (data and images).
- The static `blunt` segment takes this address ahead of the dynamic brand page.
  Remove this folder and both routes when Blunt gets a real brand page.
- Visit tracking: `src/lib/magazine-preview-tracking.ts`. Unlocks, page views
  and wrong passwords become `analytics_events` rows (category `content`,
  events `blunt_preview_*`, shown at `/admin/activity`) with time, city/country
  from Vercel's geo headers, and browser. Never the IP or the typed password.
  Each unlock also emails jay@lineage.community. An anonymous
  `blunt_preview_vid` cookie tells return visits from a new visitor.

## Snowboard Canada

No longer a preview: all 18 issues are public at
`/[community]/brands/snowboard-canada/<issue>` (`src/lib/magazine-archives.ts`,
`src/lib/magazine-archive-server.ts`), loaded by
`scripts/import-magazine-credits.mjs`. Facts and links only. The mastheads forbid
reproduction without the publisher's written consent, so do not add page images,
covers or photos without it.
