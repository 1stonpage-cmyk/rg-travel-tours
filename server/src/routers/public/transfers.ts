/**
 * `transferRoutes.list` — the PUBLIC transfer-route catalog
 * (transfers-launch plan, File Structure: `routers/public/transfers.ts`).
 * Restructured 2026-11-08 (owner decision: flexible places/routes/vehicle
 * types — see `docs/superpowers/plans/2026-11-08-flexible-routes.md` §2/§4).
 *
 * This router is mounted at the TOP level, beside `tours` and `packages`
 * — this project's public routers are not nested under a `public.*`
 * namespace (see `_app.ts`).
 *
 * The public `vehicleTypes.list` procedure this file used to also export was
 * removed (owner decision 2026-11-09, decision 4): confirmed unused — the
 * public booking UI resolves every vehicle type a guest needs from this
 * router's own `vehiclePrices` array, and nothing else called it. The admin
 * `admin.vehicleTypes.*` router (`routers/admin/vehicle-types.ts`) is
 * unrelated and unaffected.
 *
 * **Two independent soft-delete filters on the route, both meaning what
 * they say.** Only `transfer_routes.is_active` routes are listed, and only
 * routes whose FROM and TO place are both active — the retargeted "0D" rule
 * (owner decision 2026-11-08; `services/transfers/pricing.ts`'s
 * `vehiclePriceForRouteAndType` checks the SAME two places, so neither
 * surface relies on the other having filtered first).
 *
 * **The public visibility rule for which vehicle types to show (owner
 * decision 2026-11-08, design note §4):** a type is OFFERED on a route only
 * when (a) a price row exists for that `(route, vehicleTypeId)` pair AND
 * (b) the fleet has at least one sellable vehicle of that type RIGHT NOW.
 * (b) reuses `sellableVehiclesByType()` rather than a second fleet count —
 * see that function's own doc comment for why it is the one function in
 * `services/transfers/capacity.ts` allowed to default to the pool instead of
 * requiring a transaction: this is a read-only, unlocked public list, never
 * a capacity decision.
 *
 * No admin-only field reaches the wire: `isActive` and `sortOrder` are both
 * absent from `TransferRoutePublicRow` (`sortOrder` still ORDERS the list;
 * it is simply not a number a guest is shown).
 *
 * Three queries for the route list, never one per route — the admin list's
 * own shape, for the same reason: a price/fleet read per row would be an
 * N+1 against tables whose whole purpose is to be read beside their parent.
 */
import type {
  TransferRouteHomeCard,
  TransferRoutePublicRow,
  TransferRoutePublicVehiclePrice,
} from '@rg/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { PublicActiveVehicleType } from '@rg/shared';
import { alias } from 'drizzle-orm/mysql-core';
import { getDb } from '../../db/client';
import {
  transferPlaces,
  transferRouteVehiclePrices,
  transferRoutes,
  vehicleTypes,
} from '../../db/schema';
import { cheapestActiveOneWayCentavosByRoute, transferRouteTitle } from '../../seo/resolvers';
import { sellableVehiclesByType } from '../../services/transfers/capacity';
import {
  destinationPhotosByIds,
  routeImagesByRouteIds,
} from '../../services/transfers/route-images';
import { publicProcedure, router } from '../../trpc';

/**
 * Two aliases onto the SAME `transfer_places` table — mirrors
 * `services/transfers/pricing.ts`'s own pair, declared separately here for
 * the same reason that file's header gives: each module that needs both
 * sides of a route declares its own.
 */
const fromPlace = alias(transferPlaces, 'fromPlace');
const toPlace = alias(transferPlaces, 'toPlace');

export const transferRoutesRouter = router({
  list: publicProcedure.query(async (): Promise<TransferRoutePublicRow[]> => {
    const db = getDb();
    const rows = await db
      .select({
        id: transferRoutes.id,
        fromPlaceId: fromPlace.id,
        fromPlaceName: fromPlace.name,
        fromPlaceType: fromPlace.placeType,
        fromPlaceDestinationId: fromPlace.destinationId,
        toPlaceId: toPlace.id,
        toPlaceName: toPlace.name,
        toPlaceType: toPlace.placeType,
        toPlaceDestinationId: toPlace.destinationId,
        reverseEnabled: transferRoutes.reverseEnabled,
        slug: transferRoutes.slug,
        estimatedDurationMinutes: transferRoutes.estimatedDurationMinutes,
        freeCancelHours: transferRoutes.freeCancelHours,
        inclusionsText: transferRoutes.inclusionsText,
        exclusionsText: transferRoutes.exclusionsText,
        introText: transferRoutes.introText,
        reverseIntroText: transferRoutes.reverseIntroText,
        pickupNotes: transferRoutes.pickupNotes,
        reversePickupNotes: transferRoutes.reversePickupNotes,
        pricingMode: transferRoutes.pricingMode,
        minPayingPax: transferRoutes.minPayingPax,
      })
      .from(transferRoutes)
      // `transfer_routes.from_place_id`/`to_place_id` are both NOT NULL with
      // a RESTRICT foreign key, so an inner join drops nothing a route
      // could have.
      .innerJoin(fromPlace, eq(fromPlace.id, transferRoutes.fromPlaceId))
      .innerJoin(toPlace, eq(toPlace.id, transferRoutes.toPlaceId))
      .where(
        and(
          eq(transferRoutes.isActive, true),
          eq(fromPlace.isActive, true),
          eq(toPlace.isActive, true),
        ),
      )
      // Sort order first, then the destination (to-place) name, so two
      // routes sharing a sort order still come back in the same order on
      // every request — the admin list's own ordering.
      .orderBy(asc(transferRoutes.sortOrder), asc(toPlace.name));

    // `inArray` with an empty list is not a query worth issuing.
    if (rows.length === 0) return [];

    const types = await db
      .select({
        id: vehicleTypes.id,
        name: vehicleTypes.name,
        slug: vehicleTypes.slug,
        // Owner decision 2026-11-18, per-person pricing plan — the
        // guest-facing passenger cap. Read from THIS query, which already
        // joins `vehicle_types`, rather than a second query against it.
        defaultSeats: vehicleTypes.defaultSeats,
      })
      .from(vehicleTypes)
      .where(eq(vehicleTypes.isActive, true))
      .orderBy(asc(vehicleTypes.sortOrder), asc(vehicleTypes.name));

    const priceRows = await db
      .select({
        routeId: transferRouteVehiclePrices.routeId,
        vehicleTypeId: transferRouteVehiclePrices.vehicleTypeId,
        oneWayPriceCentavos: transferRouteVehiclePrices.oneWayPriceCentavos,
        dayUsePriceCentavos: transferRouteVehiclePrices.dayUsePriceCentavos,
      })
      .from(transferRouteVehiclePrices)
      .where(
        inArray(
          transferRouteVehiclePrices.routeId,
          rows.map((row) => row.id),
        ),
      );

    // The ONE fleet count this whole list needs — see this module's header.
    const sellable = await sellableVehiclesByType(db);

    // One BATCHED call for every route, via the SAME shared function
    // `seo/resolvers.ts`'s meta/JSON-LD reads — see that function's own doc
    // comment (bug 1D, 2026-11-24). Called from the home page
    // (`HeroSection.tsx`), not just route detail pages, so this used to be
    // 1+N queries (one per route via `Promise.all`) rather than one.
    const cheapestByRouteId = await cheapestActiveOneWayCentavosByRoute(rows.map((row) => row.id));

    // The route's own gallery, and the per-direction destination fallback —
    // owner decision 2026-12-02. Batched the same way as every other lookup
    // in this function.
    const imagesByRoute = await routeImagesByRouteIds(
      db,
      rows.map((row) => row.id),
    );
    const destinationIds = [
      ...new Set(
        rows.flatMap((row) =>
          [row.fromPlaceDestinationId, row.toPlaceDestinationId].filter(
            (id): id is number => id !== null,
          ),
        ),
      ),
    ];
    const destinationPhotos = await destinationPhotosByIds(db, destinationIds);
    const fallbackImage = (destinationId: number | null) => {
      if (destinationId === null) return null;
      const photo = destinationPhotos.get(destinationId);
      return photo ? { path: photo.path, altText: photo.alt } : null;
    };

    const priceMap = new Map<
      string,
      { oneWayPriceCentavos: number; dayUsePriceCentavos: number }
    >();
    for (const price of priceRows) {
      priceMap.set(`${price.routeId}:${price.vehicleTypeId}`, {
        oneWayPriceCentavos: price.oneWayPriceCentavos,
        dayUsePriceCentavos: price.dayUsePriceCentavos,
      });
    }

    return rows.map((row) => {
      const vehiclePrices: TransferRoutePublicVehiclePrice[] = [];
      for (const type of types) {
        const price = priceMap.get(`${row.id}:${type.id}`);
        if (!price) continue; // Not offered on this route — see §4's rule.
        if ((sellable.get(type.id) ?? 0) < 1) continue; // Priced, but nothing to sell right now.
        vehiclePrices.push({
          vehicleTypeId: type.id,
          vehicleTypeName: type.name,
          slug: type.slug,
          defaultSeats: type.defaultSeats,
          ...price,
        });
      }

      /*
       * Task 9, Step 0 (SEO fixes, 2026-11-24). The SAME stable (non-
       * sellability-filtered, active-vehicle-type-only) cheapest price
       * `loadTransferRouteSeo` (`seo/resolvers.ts`) uses for the `<title>`
       * tag — deliberately SEPARATE from `vehiclePrices` above, which stays
       * sellability-filtered for booking UX. A fleet temporarily having
       * nothing to sell must not make a route's page title lose its price
       * clause on one crawl and regain it on the next.
       */
      const stableCheapestOneWayCentavos = cheapestByRouteId.get(row.id) ?? null;

      return {
        id: row.id,
        fromPlace: {
          id: row.fromPlaceId,
          name: row.fromPlaceName,
          placeType: row.fromPlaceType,
        },
        toPlace: { id: row.toPlaceId, name: row.toPlaceName, placeType: row.toPlaceType },
        reverseEnabled: row.reverseEnabled,
        slug: row.slug,
        estimatedDurationMinutes: row.estimatedDurationMinutes,
        freeCancelHours: row.freeCancelHours,
        inclusionsText: row.inclusionsText,
        exclusionsText: row.exclusionsText,
        introText: row.introText,
        reverseIntroText: row.reverseIntroText,
        pickupNotes: row.pickupNotes,
        reversePickupNotes: row.reversePickupNotes,
        vehiclePrices,
        pricingMode: row.pricingMode,
        minPayingPax: row.minPayingPax,
        pageTitle: transferRouteTitle({
          fromPlaceName: row.fromPlaceName,
          toPlaceName: row.toPlaceName,
          cheapestOneWayCentavos: stableCheapestOneWayCentavos,
        }),
        reversePageTitle: row.reverseEnabled
          ? transferRouteTitle({
              fromPlaceName: row.toPlaceName,
              toPlaceName: row.fromPlaceName,
              cheapestOneWayCentavos: stableCheapestOneWayCentavos,
            })
          : null,
        images: (imagesByRoute.get(row.id) ?? []).map((image) => ({
          path: image.path,
          altText: image.altText,
        })),
        toPlaceFallbackImage: fallbackImage(row.toPlaceDestinationId),
        fromPlaceFallbackImage: fallbackImage(row.fromPlaceDestinationId),
      };
    });
  }),

  /**
   * "Popular transfers" home-page cards (owner decision 2026-11-13, Task 1D).
   * Same two active-place/active-route filters as `list`, narrowed further to
   * `show_on_home_page = true`, ordered by `home_page_order`. The lowest
   * one-way price is resolved here, server-side — CLAUDE.md: "DO NOT trust
   * prices... computed in the browser" — as the genuine minimum across every
   * priced-and-sellable OFFERED vehicle type on this route, full stop: no
   * van preference, no fallback framing, matching `RoutePicker.tsx`'s own
   * `cheapestOneWay()` on the booking page for the identical data (owner QA,
   * 2026-11-14). Never a price of zero; `transferPriceCentavosSchema.min(1)`
   * makes that structurally impossible.
   */
  featured: publicProcedure.query(async (): Promise<TransferRouteHomeCard[]> => {
    const db = getDb();
    const rows = await db
      .select({
        id: transferRoutes.id,
        slug: transferRoutes.slug,
        fromPlaceId: fromPlace.id,
        fromPlaceName: fromPlace.name,
        fromPlaceType: fromPlace.placeType,
        toPlaceId: toPlace.id,
        toPlaceName: toPlace.name,
        toPlaceType: toPlace.placeType,
        toPlaceDestinationId: toPlace.destinationId,
        estimatedDurationMinutes: transferRoutes.estimatedDurationMinutes,
        homePageBadge: transferRoutes.homePageBadge,
        homePageShortDescription: transferRoutes.homePageShortDescription,
        // Owner decision 2026-11-18, per-person pricing plan — carried
        // through to `cheapestOneWay` so `PopularTransfers.tsx` never has
        // to guess the unit from the vehicle name.
        pricingMode: transferRoutes.pricingMode,
      })
      .from(transferRoutes)
      .innerJoin(fromPlace, eq(fromPlace.id, transferRoutes.fromPlaceId))
      .innerJoin(toPlace, eq(toPlace.id, transferRoutes.toPlaceId))
      .where(
        and(
          eq(transferRoutes.isActive, true),
          eq(transferRoutes.showOnHomePage, true),
          eq(fromPlace.isActive, true),
          eq(toPlace.isActive, true),
        ),
      )
      .orderBy(asc(transferRoutes.homePageOrder), asc(toPlace.name));

    if (rows.length === 0) return [];

    const types = await db
      .select({ id: vehicleTypes.id, name: vehicleTypes.name, slug: vehicleTypes.slug })
      .from(vehicleTypes)
      .where(eq(vehicleTypes.isActive, true))
      .orderBy(asc(vehicleTypes.sortOrder));

    const priceRows = await db
      .select({
        routeId: transferRouteVehiclePrices.routeId,
        vehicleTypeId: transferRouteVehiclePrices.vehicleTypeId,
        oneWayPriceCentavos: transferRouteVehiclePrices.oneWayPriceCentavos,
      })
      .from(transferRouteVehiclePrices)
      .where(
        inArray(
          transferRouteVehiclePrices.routeId,
          rows.map((row) => row.id),
        ),
      );

    const sellable = await sellableVehiclesByType(db);

    // Cover image resolution (owner decision 2026-12-02): the route's own
    // uploaded photo wins; a card whose route has none AND whose `toPlace`
    // has no linked destination photo gets `imagePath: null` and the client
    // renders the existing text placeholder — never a fabricated path.
    const imagesByRoute = await routeImagesByRouteIds(
      db,
      rows.map((row) => row.id),
    );
    const destinationIds = rows
      .map((row) => row.toPlaceDestinationId)
      .filter((id): id is number => id !== null);
    const destinationPhotos = await destinationPhotosByIds(db, destinationIds);

    return rows.map((row) => {
      const offered = types
        .map((type) => {
          const price = priceRows.find((p) => p.routeId === row.id && p.vehicleTypeId === type.id);
          if (!price) return null;
          if ((sellable.get(type.id) ?? 0) < 1) return null;
          return {
            vehicleTypeId: type.id,
            name: type.name,
            slug: type.slug,
            priceCentavos: price.oneWayPriceCentavos,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const cheapestOffer =
        offered.slice().sort((a, b) => a.priceCentavos - b.priceCentavos)[0] ?? null;

      const cover = (imagesByRoute.get(row.id) ?? [])[0];
      const destinationPhoto =
        row.toPlaceDestinationId === null ? null : destinationPhotos.get(row.toPlaceDestinationId);

      return {
        id: row.id,
        slug: row.slug,
        fromPlace: { id: row.fromPlaceId, name: row.fromPlaceName, placeType: row.fromPlaceType },
        toPlace: { id: row.toPlaceId, name: row.toPlaceName, placeType: row.toPlaceType },
        estimatedDurationMinutes: row.estimatedDurationMinutes,
        badge: row.homePageBadge,
        shortDescription: row.homePageShortDescription,
        imagePath: cover ? cover.path : (destinationPhoto?.path ?? null),
        imageAlt: cover ? cover.altText : (destinationPhoto?.alt ?? null),
        offeredVehicles: offered.map((o) => ({ name: o.name, slug: o.slug })),
        // Null only when NO vehicle type is offered at all (e.g. fleet fully
        // booked) — the card's price line then reads "Price unavailable" on
        // the client, never ₱0.
        cheapestOneWay: cheapestOffer
          ? {
              vehicleTypeName: cheapestOffer.name,
              priceCentavos: cheapestOffer.priceCentavos,
              pricingMode: row.pricingMode,
            }
          : null,
      };
    });
  }),

  /**
   * "Get a fixed quote" popup's Vehicle select (owner decision 2026-12-01,
   * Task 1A) — see `PublicActiveVehicleType`'s own doc comment for why this
   * is unrelated to the removed `vehicleTypes.list` procedure's old
   * reasoning (it is genuinely used again, by one caller).
   */
  activeVehicleTypes: publicProcedure.query(async (): Promise<PublicActiveVehicleType[]> => {
    const rows = await getDb()
      .select({ id: vehicleTypes.id, name: vehicleTypes.name, slug: vehicleTypes.slug })
      .from(vehicleTypes)
      .where(eq(vehicleTypes.isActive, true))
      .orderBy(asc(vehicleTypes.sortOrder), asc(vehicleTypes.name));
    return rows;
  }),
});
