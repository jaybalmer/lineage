# Magazine preview (Blunt Issue 4.0 pilot)

A self-contained, password-protected prototype served at
`/[community]/brands/blunt`. It is NOT part of the product: no database reads or
writes, no Linestry auth. It exists so a prospective archive host can see how an
indexed magazine issue would appear on Linestry.

- `blunt/index.html`, `blunt/data.json`, `blunt/pages/`, `blunt/stories/`: the
  prototype. These files live outside `public/` on purpose, so the page scans
  are only served by the gated route handlers.
- Gate: `src/lib/magazine-preview.ts`. The password is the
  `BLUNT_PREVIEW_PASSWORD` environment variable. With it unset, both routes
  return 404.
- Routes: `src/app/(community)/[community]/brands/blunt/route.ts` (page and
  password form) and `.../blunt/[...asset]/route.ts` (data and images).
- The static `blunt` segment takes this address ahead of the dynamic brand page.
  Remove this folder and both routes when Blunt gets a real brand page.
