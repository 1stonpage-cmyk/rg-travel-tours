import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { formatPeso } from '@rg/shared';
import QueryBoundary from '@/components/common/QueryBoundary';
import SectionHeading from '@/components/common/SectionHeading';
import { Button } from '@/components/ui/button';
import RouteLightbox from '@/components/transfer/RouteLightbox';
import RoutePhotoFrame from '@/components/transfer/RoutePhotoFrame';
import { friendlyDuration } from '@/lib/duration-words';
import { PLACE_TYPE_ICON } from '@/lib/place-types';
import { trpc } from '@/lib/trpc';
import { useCardStagger } from '@/lib/use-scroll-reveal';

/**
 * "Popular transfers" (owner decision 2026-11-13, Task 1D). Server-decided
 * membership (`show_on_home_page`), server-computed price (CLAUDE.md: the
 * server computes all money) — this component only renders what it is
 * given. Hidden entirely when no route is featured, per the spec's "hide
 * the whole section if none."
 *
 * **The "request a custom trip" link below uses `/?type=transfer_custom#contact`,
 * never `/#contact?type=transfer_custom`** (confirmed directly, Task 7 Step
 * 6: a browser's own URL parser puts everything after `#` into the hash —
 * `new URL('http://x/#contact?type=transfer_custom').search` is `''` and
 * `.hash` is `'#contact?type=transfer_custom'` — so with the query string
 * AFTER the hash, `useSearchParams()` sees no `type` param at all, and
 * `PublicLayout.tsx`'s own `document.getElementById(hash.slice(1))` scroll
 * looks for an element literally id'd `contact?type=transfer_custom`, which
 * does not exist, so neither the preselect nor the scroll-to-contact would
 * fire. Putting the query string BEFORE the hash keeps `search` and `hash`
 * clean and independent, which is what both `ContactSection.tsx` and
 * `PublicLayout.tsx` actually read.
 */
export default function PopularTransfers() {
  const query = trpc.transferRoutes.featured.useQuery();
  const gridRef = useRef<HTMLUListElement>(null);
  useCardStagger(gridRef, 'li', query.data?.length ?? 0);
  // Tapping a card's own photo opens the lightbox (owner decision
  // 2026-12-02) — a single shared viewer, since only one card's photo can
  // be open at a time, rather than one Dialog instance per card.
  const [activePhoto, setActivePhoto] = useState<{ path: string; altText: string } | null>(null);

  // Hidden while pending, errored, or resolved empty — not only the last of
  // those (finding I3, final review). `query.data` is `undefined` in both
  // the pending and the errored-with-no-stale-data cases, so this single
  // check covers "nothing to show yet" and "nothing to show" the same way:
  // the spec says "hide the whole section if none," and a brief flash of
  // the heading plus three skeleton cards before disappearing — the
  // default state of this whole section, since no route is featured by
  // default — does not satisfy that.
  if (!query.data || query.data.length === 0) return null;

  return (
    <section id="popular-transfers" className="bg-background">
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow="Popular transfers"
          title="Private transfers across Cebu"
          subtitle="Fixed price per vehicle, door to door. Book online in a minute."
        />

        <QueryBoundary
          query={query}
          skeleton={<PopularTransfersSkeleton />}
          errorTitle="Transfers could not load"
        >
          {(routes) => (
            <ul ref={gridRef} className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {routes.map((route) => {
                const Icon = PLACE_TYPE_ICON[route.fromPlace.placeType];
                const cheapest = route.cheapestOneWay;
                return (
                  <li
                    key={route.id}
                    className="border-brand-blue-100 overflow-hidden rounded-xl border bg-white"
                  >
                    <div className="bg-brand-blue-50 relative h-36 w-full">
                      {route.imagePath ? (
                        <RoutePhotoFrame
                          path={route.imagePath}
                          altText={
                            route.imageAlt ?? `${route.fromPlace.name} to ${route.toPlace.name}`
                          }
                          className="size-full"
                          onOpen={() =>
                            setActivePhoto({
                              path: route.imagePath!,
                              altText:
                                route.imageAlt ??
                                `${route.fromPlace.name} to ${route.toPlace.name}`,
                            })
                          }
                        />
                      ) : (
                        <div className="from-brand-blue-700 to-brand-blue-950 flex size-full flex-col items-center justify-center gap-1.5 bg-gradient-to-br text-white">
                          {(() => {
                            const ToIcon = PLACE_TYPE_ICON[route.toPlace.placeType];
                            return <ToIcon className="size-6" aria-hidden="true" />;
                          })()}
                          <span className="px-2 text-center text-xs font-semibold">
                            {route.toPlace.name}
                          </span>
                        </div>
                      )}
                      {route.badge ? (
                        <span className="absolute left-3 top-3 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900">
                          {route.badge}
                        </span>
                      ) : null}
                      <span className="absolute bottom-3 left-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white">
                        {friendlyDuration(route.estimatedDurationMinutes)}
                      </span>
                    </div>
                    <div className="p-4">
                      {/*
                       * Task 9 (SEO fixes, 2026-11-24) — links the home card
                       * through to its own FORWARD-direction landing page
                       * (`/transfers/{slug}`), never the reverse: a home card
                       * always shows one card per `show_on_home_page` route,
                       * and the forward direction is the one this card's own
                       * copy/price describes.
                       */}
                      <Link
                        to={`/transfers/${route.slug}`}
                        className="text-brand-blue-900 flex items-center gap-1.5 text-base font-semibold underline-offset-2 hover:underline"
                      >
                        <Icon className="size-4 shrink-0" aria-hidden="true" />
                        {route.fromPlace.name}
                        <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
                        {route.toPlace.name}
                      </Link>
                      {route.shortDescription ? (
                        <p className="text-muted-foreground mt-1.5 text-sm">
                          {route.shortDescription}
                        </p>
                      ) : null}
                      {route.offeredVehicles.length > 0 ? (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {route.offeredVehicles.map((v) => (
                            <span
                              key={v.slug}
                              className="bg-brand-blue-50 text-brand-blue-800 rounded-full px-2 py-0.5 text-xs font-medium"
                            >
                              {v.name}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      <div className="mt-3 flex items-center justify-between border-t pt-3">
                        <span className="text-sm">
                          {cheapest ? (
                            <>
                              <span className="text-muted-foreground">One-way from </span>
                              <span className="text-brand-blue-900 font-bold">
                                {formatPeso(cheapest.priceCentavos)}
                              </span>
                              <span className="text-muted-foreground">
                                {' '}
                                per{' '}
                                {cheapest.pricingMode === 'per_person'
                                  ? 'person'
                                  : cheapest.vehicleTypeName}
                              </span>
                            </>
                          ) : (
                            <span className="text-muted-foreground">Price unavailable</span>
                          )}
                        </span>
                      </div>
                      <Button asChild size="lg" className="tap-target mt-3 w-full">
                        <Link
                          to={`/transfer?productType=transfer_one_way&routeId=${route.id}&direction=forward`}
                        >
                          Book this transfer{' '}
                          <ArrowRight className="ml-1 size-4" aria-hidden="true" />
                        </Link>
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </QueryBoundary>

        <p className="text-muted-foreground mt-8 text-center text-sm">
          Going somewhere else?{' '}
          <Link
            to="/transfer"
            className="text-brand-blue-700 underline underline-offset-4 hover:no-underline"
          >
            See all routes
          </Link>{' '}
          or{' '}
          <Link
            to="/?type=transfer_custom#contact"
            className="text-brand-blue-700 underline underline-offset-4 hover:no-underline"
          >
            request a custom trip
          </Link>
          .
        </p>
      </div>

      <RouteLightbox
        images={activePhoto ? [activePhoto] : []}
        index={activePhoto ? 0 : -1}
        onIndexChange={() => {}}
        onClose={() => setActivePhoto(null)}
      />
    </section>
  );
}

// `QueryBoundary`'s `skeleton` prop is required, and the pending/error
// branches it would otherwise render are unreachable here now that the
// guard above returns `null` before `QueryBoundary` ever mounts for a
// pending or data-less-errored query — this component simply has nothing
// to show in either case (finding I3). Kept rather than deleted: removing
// it would mean faking a prop `QueryBoundary` still requires, which is
// scope creep beyond I3's fix.
function PopularTransfersSkeleton() {
  return (
    <ul className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 3 }, (_, i) => (
        <li key={i} className="bg-brand-blue-50 h-80 animate-pulse rounded-xl" />
      ))}
    </ul>
  );
}
