"use client"

import { useLineageStore } from "@/store/lineage-store"
import { BrandMark } from "@/components/ui/brand-mark"
import { Nav } from "@/components/ui/nav"

/**
 * Defers rendering of a detail page until the client-only catalog has hydrated.
 *
 * Board/place/event/brand detail pages resolve their entity from the Zustand
 * catalog and call notFound() when it is missing. On a fresh server load (a
 * direct visit, a refresh, a crawler, or opening "View board" in a new tab) the
 * catalog is empty, so the page used to 404 before the catalog could load. This
 * wrapper renders a loading state (HTTP 200) until catalogLoaded flips true, at
 * which point the wrapped page mounts and resolves the entity on the client.
 *
 * The children element is only mounted once catalogLoaded is true, so the wrapped
 * page's hooks and notFound() never run during the loading window. SSR and the
 * first client render both show the loader, so there is no hydration mismatch.
 */
export function CatalogGate({ children }: { children: React.ReactNode }) {
  const catalogLoaded = useLineageStore((s) => s.catalogLoaded)

  if (!catalogLoaded) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-pulse text-accent">
          <BrandMark size={30} />
        </div>
      </div>
    )
  }

  return <>{children}</>
}

/**
 * List-page variant of CatalogGate. The store seeds `catalog` with the mock
 * entities from mock-data.ts, so a list page that renders before the live
 * catalog lands shows placeholder places, boards, events or brands (on the
 * server render and for the first seconds of every refresh). This keeps the nav
 * up, shows the loader until catalogLoaded, and offers a retry if the load fails
 * instead of leaving the mock list on screen.
 */
export function CatalogListGate({ children }: { children: React.ReactNode }) {
  const catalogLoaded = useLineageStore((s) => s.catalogLoaded)
  const catalogError = useLineageStore((s) => s.catalogError)

  if (!catalogLoaded) {
    return (
      <div className="min-h-screen bg-background">
        <Nav />
        <div className="flex flex-col items-center justify-center gap-3 py-24 text-sm text-muted">
          {catalogError ? (
            <>
              <span>Could not load this list.</span>
              <button onClick={() => window.location.reload()} className="text-blue-500 hover:text-blue-400">
                Try again
              </button>
            </>
          ) : (
            <div className="animate-pulse text-accent">
              <BrandMark size={30} />
            </div>
          )}
        </div>
      </div>
    )
  }

  return <>{children}</>
}
