# Magazine previews

Both previews share `src/lib/magazine-preview.ts` (one config per preview),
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

## Snowboard Canada Vol. 34.1

Served at `/[community]/brands/snowboard-canada/vol-34-1`. The live brand page
keeps its own address.

- `sbc-341/index.html` and `sbc-341/data.json` only. No scans, covers or photos:
  the issue's masthead (p67) forbids reproduction without the publisher's
  written consent, so every page number links to the publisher's flipbook on
  sbcmedia.com. Do not add page images here without that consent.
- `data.json` is a static export of the index. Rows held as sensitive, and
  riders identified without a printed name, are left out of it entirely.
- "On Linestry" links use catalog ids checked on 2026-12-22.
- Password: `SBC_PREVIEW_PASSWORD`, falling back to `BLUNT_PREVIEW_PASSWORD`.
- Tracking events are `sbc_341_preview_*`.
