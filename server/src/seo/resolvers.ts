/**
 * The route → `PageMeta` map for the public site, and the database reads
 * behind it.
 *
 * ONE module, used by BOTH surfaces (plan decision D6):
 *   - production: `server/src/html.ts`, mounted last in `app.ts`
 *   - development: the `rg-seo-dev` middleware in `client/vite.config.ts`
 * Neither surface may build meta of its own — if a title is wrong, it is
 * wrong here, in one place, for both.
 *
 * Nothing in here is HTML. Escaping is `seo/render.ts`'s job, and happens
 * once, for every value, there. A resolver returning markup would smuggle an
 * un-escaped database string past that boundary.
 *
 * Task 4.2 added the JSON-LD each route publishes: the nodes themselves are
 * built by the pure builders in `seo/jsonld.ts`, and this module's only job
 * is to hand them the rows and settings they need.
 */
import {
  APP_SURFACE_TITLES,
  formatDurationMinutes,
  formatPeso,
  HERO_IMAGE_PRELOAD,
  reverseTransferRouteSlug,
  STATIC_PUBLIC_TITLES,
  type TransferDirection,
  type TransferPlaceType,
  type TransferPricingMode,
} from '@rg/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import {
  readContentUnverified,
  readSettingBlock,
  readShowTours,
  resolvePaymentMethods,
} from '../content/settings';
import { getDb } from '../db/client';
import {
  destinations,
  packages,
  tourImages,
  tourPriceTiers,
  tours,
  transferPlaces,
  transferRoutes,
  transferRouteVehiclePrices,
  vehicleTypes,
} from '../db/schema';
import { env } from '../env';
import { isPrivatePath, type NOINDEX_PATH_PREFIXES } from '../middleware/robots-header';
import { realAggregate } from '../services/ratings';
import { routeImagesByRouteIds } from '../services/transfers/route-images';
import { BRAND, LEGAL_OPERATOR } from './brand';
import {
  aggregateRatingNode,
  breadcrumbListNode,
  faqPageNode,
  serviceNode,
  touristTripNode,
  travelAgencyNode,
  type JsonLdNode,
} from './jsonld';
import type { ImagePreload, PageMeta, Resolver } from './types';

/** Meta descriptions longer than this are truncated (5A). */
const MAX_DESCRIPTION = 155;

/**
 * The hero preload the home page carries, and no other route does (4.4b).
 *
 * The candidate list itself lives in `@rg/shared` because HeroSection's WebP
 * `<source>` renders from the same constant — see its comment there for why
 * they may never be two separate literals.
 */
const HERO_PRELOAD: ImagePreload = HERO_IMAGE_PRELOAD;

// ---------------------------------------------------------------------------
// Paths and URLs
// ---------------------------------------------------------------------------

/**
 * Lowercases, and drops a trailing slash so `/tours/` and `/tours` are one
 * page with one canonical URL. `/` stays `/`.
 *
 * Lowercasing covers the slug segments too, deliberately: every slug in the
 * database is lowercase, so `/Tours/OSLOB-...` resolves to the same tour
 * instead of 404ing, and its canonical tag points at the one lowercase URL.
 */
export function normalisePath(pathname: string): string {
  const trimmed = pathname.toLowerCase().replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

/**
 * Absolute URL for a site-relative path, from `PUBLIC_BASE_URL` (default
 * `http://localhost:5180`; the production value comes from the deploy .env).
 * An already-absolute URL is returned untouched, so an `og_image` row holding
 * a full CDN URL still works.
 */
export function absoluteUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = env.PUBLIC_BASE_URL.replace(/\/+$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

/** A trimmed non-empty string, or null — an empty `seo_title` means "fall back", not "use an empty title". */
function nonEmpty(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Collapses whitespace (an `about` column holds multi-line prose) and cuts to
 * at most `max` characters INCLUDING the ellipsis, on a word boundary where
 * one is near enough to the limit to look deliberate.
 */
function truncate(text: string, max: number = MAX_DESCRIPTION): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;

  const cut = flat.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  const body = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${body.replace(/[\s,;:.–—-]+$/, '')}…`;
}

/** First non-empty candidate, as an absolute URL — the `og:image` fallback chain. */
function firstImageUrl(...candidates: Array<string | null | undefined>): string | null {
  for (const candidate of candidates) {
    const path = nonEmpty(candidate);
    if (path) return absoluteUrl(path);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Database reads
//
// Each loader returns exactly the columns the meta (and task 4.2's JSON-LD)
// needs, and returns null — never throws — for a slug that is missing or
// soft-deleted, because "no such tour" is a 404 page, not a server error.
// ---------------------------------------------------------------------------

/** One tour's SEO inputs: its own columns, its destination, its lowest price tier and its first image. */
export interface TourSeoRow {
  id: number;
  slug: string;
  title: string;
  summary: string | null;
  about: string | null;
  durationHours: number | null;
  seoTitle: string | null;
  seoDescription: string | null;
  ogImage: string | null;
  destinationName: string;
  destinationSlug: string;
  /** Integer centavos — MIN(price_per_person_centavos) across tiers. Null when a tour has no tiers. */
  fromPriceCentavos: number | null;
  /** `tour_images.path` of the lowest-sorted image, or null. */
  firstImagePath: string | null;
}

/** One package's SEO inputs. `newPriceCentavos` is NOT NULL in the schema. */
export interface PackageSeoRow {
  id: number;
  slug: string;
  title: string;
  days: number;
  description: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  ogImage: string | null;
  imagePath: string | null;
  /** Integer centavos. */
  newPriceCentavos: number;
  /** Integer centavos, or null when there is no "was" price. */
  oldPriceCentavos: number | null;
}

// ---------------------------------------------------------------------------
// Transfer route landing pages (SEO fixes, 2026-11-24, Task 8)
//
// One URL per DIRECTION of a `reverseEnabled` route, not one per route (owner
// decision 2026-11-24, superseding the plan's original single-direction
// design). No second `slug` column: the reverse URL is DERIVED from the
// stored forward slug via `reverseTransferRouteSlug` (`@rg/shared`) — see
// that function's own doc comment.
// ---------------------------------------------------------------------------

export interface TransferRouteSeoRow {
  id: number;
  /** The slug THIS page answers to — the stored forward slug, or the derived reverse one. */
  slug: string;
  direction: TransferDirection;
  /** PICKUP for this direction (swapped from the stored row when `direction === 'reverse'`). */
  fromPlaceName: string;
  fromPlaceType: TransferPlaceType;
  /** DROPOFF for this direction. */
  toPlaceName: string;
  toPlaceType: TransferPlaceType;
  reverseEnabled: boolean;
  estimatedDurationMinutes: number;
  freeCancelHours: number;
  inclusionsText: string | null;
  exclusionsText: string | null;
  pricingMode: TransferPricingMode;
  minPayingPax: number;
  updatedAt: Date;
  /**
   * The lowest `oneWayPriceCentavos` across the route's ACTIVE vehicle types
   * only (`vehicle_types.is_active` — see `cheapestActiveOneWayCentavosByRoute`)
   * — deliberately NOT filtered by `sellableVehiclesByType()` (live fleet
   * status: a van going `on_trip` or `for_repair` flips that set minute to
   * minute). Indexed meta (`<title>`, description) and the sitemap must
   * describe a STABLE fact — the catalog's own price list — not whichever
   * vehicle happens to be sellable at crawl time, or the same URL's title
   * would alternate between "from ₱2,500" and no price clause across two
   * crawls of the same, unchanged route. Null when the route has no price
   * row at all, OR when every price row it has belongs to a now-deactivated
   * vehicle type. Identical either direction — price and duration do not
   * change by direction (CLAUDE.md-adjacent product rule, already true of
   * the booking flow).
   */
  cheapestOneWayCentavos: number | null;
  /**
   * The route's own uploaded cover photo (owner decision 2026-12-02), or —
   * when it has none — the DROPOFF place's linked destination photo for
   * this direction. `null` when neither exists.
   */
  imagePath: string | null;
}

/** One row of the active, both-places-active route catalog — the base every direction match is tried against. */
export interface ActiveTransferRouteBaseRow {
  id: number;
  slug: string;
  fromPlaceName: string;
  fromPlaceType: TransferPlaceType;
  fromPlaceDestinationId: number | null;
  toPlaceName: string;
  toPlaceType: TransferPlaceType;
  toPlaceDestinationId: number | null;
  reverseEnabled: boolean;
  estimatedDurationMinutes: number;
  freeCancelHours: number;
  inclusionsText: string | null;
  exclusionsText: string | null;
  pricingMode: TransferPricingMode;
  minPayingPax: number;
  updatedAt: Date;
}

const seoFromPlace = alias(transferPlaces, 'seoFromPlace');
const seoToPlace = alias(transferPlaces, 'seoToPlace');

/**
 * Every active route whose from/to place is also active — the same filter
 * `transferRoutes.list` (public router) and `collectSitemapUrls` both apply.
 * One query, reused by the forward-or-reverse match below AND by the
 * sitemap — a route table small enough (seeded: 4 rows) that a full scan per
 * request is the same order of cost `transferRoutes.list` already pays on
 * every page view.
 *
 * Exported so `seo/sitemap.ts` reuses it rather than re-querying — this
 * file's own "no URL whose own resolver says noindex" discipline, applied to
 * which routes qualify at all.
 */
export async function loadActiveTransferRouteRows(): Promise<ActiveTransferRouteBaseRow[]> {
  const db = getDb();
  return db
    .select({
      id: transferRoutes.id,
      slug: transferRoutes.slug,
      fromPlaceName: seoFromPlace.name,
      fromPlaceType: seoFromPlace.placeType,
      fromPlaceDestinationId: seoFromPlace.destinationId,
      toPlaceName: seoToPlace.name,
      toPlaceType: seoToPlace.placeType,
      toPlaceDestinationId: seoToPlace.destinationId,
      reverseEnabled: transferRoutes.reverseEnabled,
      estimatedDurationMinutes: transferRoutes.estimatedDurationMinutes,
      freeCancelHours: transferRoutes.freeCancelHours,
      inclusionsText: transferRoutes.inclusionsText,
      exclusionsText: transferRoutes.exclusionsText,
      pricingMode: transferRoutes.pricingMode,
      minPayingPax: transferRoutes.minPayingPax,
      updatedAt: transferRoutes.updatedAt,
    })
    .from(transferRoutes)
    .innerJoin(seoFromPlace, eq(seoFromPlace.id, transferRoutes.fromPlaceId))
    .innerJoin(seoToPlace, eq(seoToPlace.id, transferRoutes.toPlaceId))
    .where(
      and(
        eq(transferRoutes.isActive, true),
        eq(seoFromPlace.isActive, true),
        eq(seoToPlace.isActive, true),
      ),
    );
}

/**
 * The cheapest one-way price among a route's ACTIVE vehicle types, for
 * every routeId given — "active" meaning `vehicle_types.is_active`,
 * deliberately never fleet sellability (see `loadTransferRouteSeo`'s
 * stability note / the pinned test in transfer-route-page-seo.test.ts). The
 * ONE function both the public page's own title clause
 * (`routers/public/transfers.ts`) and this file's meta description/
 * JSON-LD read, so the two can never independently drift (bug 1D,
 * 2026-11-24). Batched — one query for any number of routes — since its
 * first caller batches several routes at once on the home page; a
 * single-route caller passes a one-element array and reads the one key.
 */
export async function cheapestActiveOneWayCentavosByRoute(
  routeIds: number[],
): Promise<Map<number, number | null>> {
  const result = new Map<number, number | null>(routeIds.map((id) => [id, null]));
  if (routeIds.length === 0) return result;
  const rows = await getDb()
    .select({
      routeId: transferRouteVehiclePrices.routeId,
      oneWayPriceCentavos: transferRouteVehiclePrices.oneWayPriceCentavos,
    })
    .from(transferRouteVehiclePrices)
    .innerJoin(vehicleTypes, eq(vehicleTypes.id, transferRouteVehiclePrices.vehicleTypeId))
    .where(
      and(inArray(transferRouteVehiclePrices.routeId, routeIds), eq(vehicleTypes.isActive, true)),
    );
  for (const row of rows) {
    const current = result.get(row.routeId);
    if (current === null || current === undefined || row.oneWayPriceCentavos < current) {
      result.set(row.routeId, row.oneWayPriceCentavos);
    }
  }
  return result;
}

async function finishTransferRouteSeoRow(
  row: ActiveTransferRouteBaseRow,
  direction: TransferDirection,
  requestedSlug: string,
): Promise<TransferRouteSeoRow> {
  const db = getDb();
  // Deliberately NOT filtered by current fleet sellability — see this
  // interface's own field comment above. Meta describes the catalog price
  // list (among ACTIVE vehicle types), not a live dispatch fact.
  const cheapestOneWayCentavos =
    (await cheapestActiveOneWayCentavosByRoute([row.id])).get(row.id) ?? null;

  // The route's own cover photo wins (owner decision 2026-12-02); only a
  // route with none falls back to the DROPOFF place's illustrative photo
  // for this direction, if any.
  const ownCover = (await routeImagesByRouteIds(db, [row.id])).get(row.id)?.[0] ?? null;
  const dropoffDestinationId =
    direction === 'forward' ? row.toPlaceDestinationId : row.fromPlaceDestinationId;
  const imagePath =
    ownCover?.path ??
    (dropoffDestinationId === null
      ? null
      : ((
          await db
            .select({ imagePath: destinations.imagePath })
            .from(destinations)
            .where(eq(destinations.id, dropoffDestinationId))
        )[0]?.imagePath ?? null));

  return {
    id: row.id,
    slug: requestedSlug,
    direction,
    fromPlaceName: direction === 'forward' ? row.fromPlaceName : row.toPlaceName,
    fromPlaceType: direction === 'forward' ? row.fromPlaceType : row.toPlaceType,
    toPlaceName: direction === 'forward' ? row.toPlaceName : row.fromPlaceName,
    toPlaceType: direction === 'forward' ? row.toPlaceType : row.fromPlaceType,
    reverseEnabled: row.reverseEnabled,
    estimatedDurationMinutes: row.estimatedDurationMinutes,
    freeCancelHours: row.freeCancelHours,
    inclusionsText: row.inclusionsText,
    exclusionsText: row.exclusionsText,
    pricingMode: row.pricingMode,
    minPayingPax: row.minPayingPax,
    updatedAt: row.updatedAt,
    cheapestOneWayCentavos,
    imagePath,
  };
}

/**
 * Tries a FORWARD match (`transfer_routes.slug === requestedSlug`) first,
 * then a REVERSE one (`reverseTransferRouteSlug(route.slug) ===
 * requestedSlug`, and only among `reverseEnabled` routes) — the forward slug
 * is the stored, admin-chosen identity; the reverse slug is derived and
 * never stored, so it cannot be looked up by an indexed `WHERE` and is
 * matched in JS against the same small active-route scan the sitemap uses.
 */
export async function loadTransferRouteSeo(
  requestedSlug: string,
): Promise<TransferRouteSeoRow | null> {
  const rows = await loadActiveTransferRouteRows();

  const forwardMatch = rows.find((r) => r.slug === requestedSlug);
  if (forwardMatch) return finishTransferRouteSeoRow(forwardMatch, 'forward', requestedSlug);

  const reverseMatch = rows.find(
    (r) => r.reverseEnabled && reverseTransferRouteSlug(r.slug) === requestedSlug,
  );
  if (reverseMatch) return finishTransferRouteSeoRow(reverseMatch, 'reverse', requestedSlug);

  return null;
}

/**
 * The single formula for a transfer route's title, direction included — the
 * caller passes the DIRECTION-RESOLVED names `loadTransferRouteSeo` already
 * swapped, so this needs no direction parameter of its own.
 *
 * Falls back through progressively shorter candidates, dropping the price
 * clause and then the brand suffix, because the real place names in this
 * catalog (`"Mactan-Cebu International Airport"`) do not leave room for
 * either at the 60-character bound a title tag wants to stay under.
 */
export function transferRouteTitle(
  route: Pick<TransferRouteSeoRow, 'fromPlaceName' | 'toPlaceName' | 'cheapestOneWayCentavos'>,
): string {
  const price =
    route.cheapestOneWayCentavos === null ? null : formatPeso(route.cheapestOneWayCentavos);
  const candidates = [
    price &&
      `${route.fromPlaceName} to ${route.toPlaceName} Private Transfer — from ${price} | ${BRAND}`,
    `${route.fromPlaceName} to ${route.toPlaceName} Private Transfer | ${BRAND}`,
    price && `${route.fromPlaceName} to ${route.toPlaceName} Transfer — from ${price}`,
    `${route.fromPlaceName} to ${route.toPlaceName} Transfer`,
  ].filter((c): c is string => Boolean(c));
  return candidates.find((c) => c.length <= 60) ?? truncate(candidates[candidates.length - 1]!, 60);
}

/**
 * The single formula for a transfer route's description, direction included
 * — same reasoning as {@link transferRouteTitle}.
 */
export function transferRouteDescription(
  route: Pick<
    TransferRouteSeoRow,
    | 'fromPlaceName'
    | 'toPlaceName'
    | 'estimatedDurationMinutes'
    | 'cheapestOneWayCentavos'
    | 'freeCancelHours'
  >,
): string {
  const price =
    route.cheapestOneWayCentavos === null ? null : formatPeso(route.cheapestOneWayCentavos);
  const duration = formatDurationMinutes(route.estimatedDurationMinutes);
  const priceClause = price ? `from ${price}` : 'contact us for pricing';
  return truncate(
    `Private transfer from ${route.fromPlaceName} to ${route.toPlaceName} with ${BRAND}, ${priceClause}. ` +
      `About ${duration} door to door with a licensed driver. Free cancellation up to ${route.freeCancelHours} hours before pickup — book online in minutes.`,
    160,
  );
}

/**
 * The published tour behind a slug, or null.
 *
 * Soft deletes count on BOTH sides, exactly as `tours.bySlug` treats them
 * (I1): an inactive tour and a tour under an inactive destination are both
 * "not publicly visible", so both resolve to a 404 page rather than to meta
 * for a page the site no longer offers.
 */
export async function loadTourSeo(slug: string): Promise<TourSeoRow | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: tours.id,
      slug: tours.slug,
      title: tours.title,
      summary: tours.summary,
      about: tours.about,
      durationHours: tours.durationHours,
      seoTitle: tours.seoTitle,
      seoDescription: tours.seoDescription,
      ogImage: tours.ogImage,
      destinationName: destinations.name,
      destinationSlug: destinations.slug,
      fromPriceCentavos: sql<string | null>`min(${tourPriceTiers.pricePerPersonCentavos})`,
    })
    .from(tours)
    .innerJoin(destinations, eq(tours.destinationId, destinations.id))
    .leftJoin(tourPriceTiers, eq(tourPriceTiers.tourId, tours.id))
    .where(and(eq(tours.slug, slug), eq(tours.isActive, true), eq(destinations.isActive, true)))
    // Every selected non-aggregate column, as this server's ONLY_FULL_GROUP_BY requires.
    .groupBy(
      tours.id,
      tours.slug,
      tours.title,
      tours.summary,
      tours.about,
      tours.durationHours,
      tours.seoTitle,
      tours.seoDescription,
      tours.ogImage,
      destinations.name,
      destinations.slug,
    );

  if (!row) return null;

  const [image] = await db
    .select({ path: tourImages.path })
    .from(tourImages)
    .where(eq(tourImages.tourId, row.id))
    // `id` breaks a sort_order tie deterministically (I3) — the same order
    // the catalog uses, so the OG image matches the card image.
    .orderBy(asc(tourImages.sortOrder), asc(tourImages.id))
    .limit(1);

  return {
    ...row,
    fromPriceCentavos: row.fromPriceCentavos === null ? null : Number(row.fromPriceCentavos),
    firstImagePath: image?.path ?? null,
  };
}

/** The published package behind a slug, or null. */
export async function loadPackageSeo(slug: string): Promise<PackageSeoRow | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: packages.id,
      slug: packages.slug,
      title: packages.title,
      days: packages.days,
      description: packages.description,
      seoTitle: packages.seoTitle,
      seoDescription: packages.seoDescription,
      ogImage: packages.ogImage,
      imagePath: packages.imagePath,
      newPriceCentavos: packages.newPriceCentavos,
      oldPriceCentavos: packages.oldPriceCentavos,
    })
    .from(packages)
    .where(and(eq(packages.slug, slug), eq(packages.isActive, true)));

  return row ?? null;
}

/**
 * `site_seo` + `hero` — the last two links of every page's `og:image`
 * fallback chain, and the home page's own title and description. Two
 * primary-key reads in one round trip's worth of latency.
 */
async function readSiteBlocks() {
  const [siteSeo, hero] = await Promise.all([
    readSettingBlock('site_seo'),
    readSettingBlock('hero'),
  ]);
  return { siteSeo, hero };
}

// ---------------------------------------------------------------------------
// JSON-LD inputs (4.2)
//
// The nodes are built by `seo/jsonld.ts`, which is pure; everything below
// only fetches what those builders need. The rating is ALWAYS
// `realAggregate()` — published reviews with `is_sample = 0` — never
// `displayAggregate()` and never `settings.trust.ratingAverage`.
// ---------------------------------------------------------------------------

/**
 * The organization node every indexable page carries, plus the review
 * threshold its page-level nodes need, in one round trip's worth of latency.
 *
 * The site-wide `aggregateRating` passes through the same gate as a tour's:
 * `realAggregate()` with no tour filter today returns null (every seeded
 * review is a sample), so the key is absent from the emitted node.
 */
async function buildSiteGraph(
  description: string,
  imageUrl: string | null,
): Promise<{ agency: JsonLdNode; minReviewsForRating: number }> {
  const [contact, businessHours, trust, aggregate] = await Promise.all([
    readSettingBlock('contact'),
    readSettingBlock('business_hours'),
    readSettingBlock('trust'),
    realAggregate(),
  ]);

  return {
    agency: travelAgencyNode({
      siteUrl: absoluteUrl('/'),
      description,
      imageUrl,
      contact,
      businessHours,
      rating: aggregateRatingNode(aggregate, trust.minReviewsForRating),
    }),
    minReviewsForRating: trust.minReviewsForRating,
  };
}

// ---------------------------------------------------------------------------
// 5A fallbacks — applied when seo_title / seo_description are empty
// ---------------------------------------------------------------------------

/**
 * The single formula for a tour's title, admin override included — exported
 * so `tours.bySlug` (`routers/public/tours.ts`) can publish the SAME string
 * on the wire as `pageTitle`, rather than a client-side re-derivation of it.
 * Narrowed to exactly the four fields it reads, rather than the full
 * `TourSeoRow`, because `tours.bySlug`'s own row shape differs (a nested
 * `destination.name`, not a flat `destinationName`) — this lets each caller
 * pass a small object literal built from its own row instead of either
 * widening that row or duplicating the formula.
 */
export function tourTitle(
  tour: Pick<TourSeoRow, 'title' | 'seoTitle' | 'fromPriceCentavos' | 'destinationName'>,
): string {
  const explicit = nonEmpty(tour.seoTitle);
  if (explicit) return explicit;

  const price = tour.fromPriceCentavos === null ? null : formatPeso(tour.fromPriceCentavos);
  const from = price ? ` from ${price}` : '';
  return `${tour.title} — ${tour.destinationName} day tour${from} | ${BRAND}`;
}

function tourDescription(tour: TourSeoRow): string {
  // Admin-entered copy is used verbatim — only the generated FALLBACKS below
  // are truncated. Silently cutting a deliberate `seo_description` would be
  // the tool editing the client's words.
  const explicit = nonEmpty(tour.seoDescription);
  if (explicit) return explicit;

  const prose = nonEmpty(tour.summary) ?? nonEmpty(tour.about);
  if (prose) return truncate(prose);

  const price = tour.fromPriceCentavos === null ? null : formatPeso(tour.fromPriceCentavos);
  const from = price ? `, from ${price} per person` : '';
  return `Book the ${tour.title} day tour in ${tour.destinationName} with ${BRAND}. Private van, licensed driver${from}.`;
}

/**
 * The single formula for a package's title, admin override included —
 * exported for the same reason as {@link tourTitle}: `packages.bySlug`
 * publishes this SAME string as `pageTitle` rather than re-deriving it. Its
 * row is a flat `packages` row with no joins, so the narrowed `Pick` here
 * happens to match every field `PackageSeoRow` has except `id`/`slug` — kept
 * narrow anyway, for the same reason as `tourTitle`'s.
 */
export function packageTitle(
  pkg: Pick<PackageSeoRow, 'title' | 'seoTitle' | 'days' | 'newPriceCentavos'>,
): string {
  const explicit = nonEmpty(pkg.seoTitle);
  if (explicit) return explicit;

  return `${pkg.title} — ${pkg.days}-day Cebu package from ${formatPeso(pkg.newPriceCentavos)} | ${BRAND}`;
}

function packageDescription(pkg: PackageSeoRow): string {
  const explicit = nonEmpty(pkg.seoDescription);
  if (explicit) return explicit;

  const prose = nonEmpty(pkg.description);
  if (prose) return truncate(prose);

  return `Book the ${pkg.title}, a ${pkg.days}-day Cebu package with ${BRAND}. Private van, licensed driver, from ${formatPeso(pkg.newPriceCentavos)} per person.`;
}

// ---------------------------------------------------------------------------
// Resolvers
// ---------------------------------------------------------------------------

/**
 * The meta for a path with no page behind it — an unknown route, or a known
 * route whose slug does not resolve to published content.
 *
 * Pure, and deliberately so: a crawler hammering nonsense URLs must not cost
 * a settings read each time, and a 404 shell must still render when the
 * database is unreachable. `canonical` echoes the requested (normalised) path
 * rather than claiming to be the home page; `noindex,nofollow` is what
 * actually keeps it out of the index.
 */
export function notFoundMeta(pathname: string): PageMeta {
  return {
    title: `Page not found | ${BRAND}`,
    description: `This page does not exist. Browse private airport and island transfers across Cebu on ${BRAND}.`,
    canonical: absoluteUrl(normalisePath(pathname)),
    ogImage: null,
    ogType: 'website',
    jsonLd: [],
    // A 404 shell renders the not-found page, never the hero.
    preload: null,
    status: 404,
    robots: 'noindex,nofollow',
    bodyLinks: [],
  };
}

/**
 * What each app surface calls itself, keyed by the exact prefixes the
 * `X-Robots-Tag` middleware treats as private. Typed against that list, so a
 * surface added there without a title here is a compile error rather than a
 * crash on a driver's phone.
 *
 * The title WORDS come from `APP_SURFACE_TITLES` (`@rg/shared`) because the
 * SPA re-asserts them as `document.title` on client-side navigation (Task
 * 17, item 4) — the browser is a third reader of these names, and a map of
 * its own in the client would be the drifting copy "never build meta in a
 * surface" exists to prevent. The descriptions stay here: they are meta, and
 * no browser tab shows them.
 */
const APP_SURFACE_COPY: Record<
  (typeof NOINDEX_PATH_PREFIXES)[number],
  { title: string; description: string }
> = {
  '/driver': {
    title: `${APP_SURFACE_TITLES['/driver']} | ${BRAND}`,
    description: `Sign-in for ${BRAND} drivers. Not a public page.`,
  },
  '/admin': {
    title: `${APP_SURFACE_TITLES['/admin']} | ${BRAND}`,
    description: `Sign-in for ${BRAND} staff. Not a public page.`,
  },
  '/portal': {
    title: `${APP_SURFACE_TITLES['/portal']} | ${BRAND}`,
    description: `Manage your ${BRAND} booking. Not a public page.`,
  },
  /*
   * BUG-116: `/checkout` and `/booking` are real public SPA routes
   * (`client/src/App.tsx`'s `checkout/:tourSlug` and the booking-status
   * route) that had no entry here, so they 404'd with "Page not found" —
   * the same defect Task 9 fixed for the three surfaces above. Unlike
   * those three, neither requires auth, so the description does not claim
   * "Not a public page" — it would be false. They are noindexed anyway
   * (thin-content, and both hold a guest's personal data on the wire).
   */
  '/checkout': {
    title: `${APP_SURFACE_TITLES['/checkout']} | ${BRAND}`,
    description: `Complete your ${BRAND} booking.`,
  },
  '/booking': {
    title: `${APP_SURFACE_TITLES['/booking']} | ${BRAND}`,
    description: `Track your ${BRAND} booking.`,
  },
};

/**
 * The three app surfaces: the driver portal, the admin console and the
 * customer portal. **200, and permanently `noindex`** (owner decision
 * 2026-10-16, C2).
 *
 * They had no case in the route table, so every one of them fell through to
 * `notFoundMeta` and was served HTTP 404 with the title "Page not found" —
 * measured 2026-10-16. The SPA booted and rendered correctly regardless (a
 * browser renders a 404 body), so nothing was broken; what it cost was real
 * anyway. A driver's tab read "Page not found" for an entire shift, and an
 * uptime monitor pointed at `/driver` reported the portal down.
 *
 * **`noindex` and `404` are not the same statement.** "Do not list this" and
 * "there is nothing here" are different claims, and only the first is true of
 * these routes. They already carry an `X-Robots-Tag`
 * (`middleware/robots-header.ts`); this makes the meta tag agree.
 *
 * "Is this an app surface" is `isPrivatePath`, imported from that same
 * middleware, not a second list of prefixes. Two answers to one question
 * drift, and the one that drifts is the security-relevant one. It matches
 * whole first segments (`/drivers` and `/driverfoo` are not the driver portal
 * and keep 404ing) and is prefix-based rather than a route-table entry because
 * the table matches on an exact segment count, while these surfaces have
 * open-ended paths (`/admin/bookings/3`, `/portal/RG-7KQ4M9`).
 *
 * Pure and SYNCHRONOUS, deliberately: no settings read, no database. A
 * crawler hammering `/admin/...` must not cost a query each time, and these
 * pages must still answer when MySQL is unreachable — which is exactly when
 * somebody is looking at an uptime monitor. Being synchronous is the proof: a
 * function that returns the meta itself cannot have awaited a query. That also
 * means the site-wide noindex gate in `resolvePage` never applies to these:
 * they are `noindex` unconditionally, which is strictly stronger.
 */
export function appSurfaceMeta(pathname: string): PageMeta | null {
  if (!isPrivatePath(pathname)) return null;

  const path = normalisePath(pathname);
  const first = path.split('/')[1] ?? '';
  // `isPrivatePath` has just established that `/${first}` is one of the
  // prefixes, so this lookup cannot miss.
  const copy = APP_SURFACE_COPY[`/${first}` as keyof typeof APP_SURFACE_COPY];

  return {
    title: copy.title,
    description: copy.description,
    canonical: absoluteUrl(path),
    ogImage: null,
    ogType: 'website',
    jsonLd: [],
    // Not content: no hero, no structured data.
    preload: null,
    status: 200,
    robots: 'noindex,nofollow',
    bodyLinks: [],
  };
}

const resolveHome: Resolver = async () => {
  const { siteSeo, hero } = await readSiteBlocks();
  const ogImage = firstImageUrl(siteSeo.ogImage, hero.imagePath);

  const [{ agency }, faqs, paymentMethods] = await Promise.all([
    buildSiteGraph(siteSeo.description, ogImage),
    readSettingBlock('faqs'),
    readSettingBlock('payment_methods'),
  ]);
  // Omitted, not emitted empty, when there are no FAQs to publish.
  const faq = faqPageNode(faqs, resolvePaymentMethods(paymentMethods));

  return {
    title: siteSeo.title,
    description: siteSeo.description,
    canonical: absoluteUrl('/'),
    ogImage,
    ogType: 'website',
    jsonLd: faq ? [agency, faq] : [agency],
    // The ONLY route that renders HeroSection, and so the only one that may
    // ask the browser to fetch the hero photo early.
    preload: HERO_PRELOAD,
    status: 200,
    robots: 'index,follow',
    bodyLinks: [],
  };
};

/**
 * `/transfer` (task: SEO fixes, 2026-11-24). Used to be an `appSurfaceMeta`
 * entry — permanently `noindex` — even though it is the MAIN booking page
 * for a transfers-only launch (`settings.show_tours = false`). A real
 * resolver with a title/description/JSON-LD and `index,follow` (still
 * subject to the site-wide `content_unverified` gate `resolvePage` applies
 * at the end, exactly like every other indexable route).
 */
const resolveTransfer: Resolver = async () => {
  const { siteSeo, hero } = await readSiteBlocks();
  const ogImage = firstImageUrl(siteSeo.ogImage, hero.imagePath);
  const { agency } = await buildSiteGraph(siteSeo.description, ogImage);

  return {
    title: `${STATIC_PUBLIC_TITLES['/transfer']} | ${BRAND}`,
    description:
      'Private airport, pier and island transfers across Cebu with TravelSugbo. ' +
      'Fixed prices, licensed drivers, pay online or by GCash. Book your pickup in minutes.',
    canonical: absoluteUrl('/transfer'),
    ogImage,
    ogType: 'website',
    jsonLd: [agency],
    preload: null,
    status: 200,
    robots: 'index,follow',
    bodyLinks: [],
  };
};

/**
 * `/tours` — the catalog index. Its title is navigational rather than
 * content: there is no `settings` key for it, and inventing one would be a
 * schema change this task does not own. It is read from
 * `STATIC_PUBLIC_TITLES` (`@rg/shared`) so `PublicLayout` can re-assert the
 * same words as `document.title` after a client-side navigation. Its
 * description is the site description, so there is no invented marketing
 * copy on the page.
 */
const resolveToursIndex: Resolver = async () => {
  // The `show_tours` gate (transfers-launch plan, Task T15). A hidden
  // catalog is a page that does not exist, so it gets `notFoundMeta` —
  // 404 and `noindex,nofollow`, the same answer a nonsense path gets, and
  // the reason `collectSitemapUrls` drops `/tours` under the same flag.
  if (!(await readShowTours())) return notFoundMeta('/tours');
  const { siteSeo, hero } = await readSiteBlocks();
  const ogImage = firstImageUrl(siteSeo.ogImage, hero.imagePath);
  // The organization only. No ItemList of tours: a carousel of links to
  // /tours/:slug would point at pages the SPA does not render yet (D5), and
  // no CollectionPage node earns a rich result.
  const { agency } = await buildSiteGraph(siteSeo.description, ogImage);

  return {
    title: `${STATIC_PUBLIC_TITLES['/tours']} | ${BRAND}`,
    description: siteSeo.description,
    canonical: absoluteUrl('/tours'),
    ogImage,
    ogType: 'website',
    jsonLd: [agency],
    preload: null,
    status: 200,
    robots: 'index,follow',
    bodyLinks: [],
  };
};

/**
 * The four legal pages (task 2B, 2026-10-27). Titles match the `<h1>` each page's own
 * `LegalPage` component renders from its static content module
 * (`client/src/content/legal/*.tsx`) — `/privacy` and `/terms` no longer read
 * `settings.legal_*`; see docs/superpowers/plans/2026-10-27-legal-pages.md for why.
 */
const LEGAL_PAGES = {
  privacy: {
    path: '/privacy',
    title: `${STATIC_PUBLIC_TITLES['/privacy']} | ${BRAND}`,
    description: `How ${BRAND} (operated by ${LEGAL_OPERATOR}) collects, uses and protects your personal data under the Data Privacy Act of 2012 (RA 10173).`,
  },
  terms: {
    path: '/terms',
    title: `${STATIC_PUBLIC_TITLES['/terms']} | ${BRAND}`,
    description:
      'Find out about booking, payment, cancellation and safety rules for private airport and island transfers in Cebu with TravelSugbo. Reserve online in minutes.',
  },
  refund: {
    path: '/refund-policy',
    title: `${STATIC_PUBLIC_TITLES['/refund-policy']} | ${BRAND}`,
    description:
      'Learn about our cancellation windows, refund policy and how to claim refunds for private airport and island transfers in Cebu with TravelSugbo.',
  },
  cookies: {
    path: '/cookies',
    title: `${STATIC_PUBLIC_TITLES['/cookies']} | ${BRAND}`,
    description: `The essential, analytics and marketing cookies ${BRAND} uses, and how to change your choice.`,
  },
} as const;

function resolveLegal(page: keyof typeof LEGAL_PAGES): Resolver {
  return async () => {
    const { siteSeo, hero } = await readSiteBlocks();
    const copy = LEGAL_PAGES[page];
    const ogImage = firstImageUrl(siteSeo.ogImage, hero.imagePath);
    // The organization only — the identity behind the policy. The policy
    // text itself is prose; there is no Schema.org type a crawler does
    // anything useful with here.
    const { agency } = await buildSiteGraph(siteSeo.description, ogImage);

    return {
      title: copy.title,
      description: copy.description,
      canonical: absoluteUrl(copy.path),
      ogImage,
      ogType: 'article',
      jsonLd: [agency],
      preload: null,
      status: 200,
      robots: 'index,follow',
      bodyLinks: [],
    };
  };
}

/**
 * `/photo-credits` (Task 1D, "Real photos for transfers from free, legal
 * stock", owner decision 2026-11-10). A real, public, unauthenticated SPA
 * route with no entry here would hit the exact BUG-116/QA-1 defect this file
 * already fixed twice — `resolvePage` falls through to `notFoundMeta` for
 * any path `ROUTES` doesn't match, serving the real page as HTTP 404 with
 * the title "Page not found".
 *
 * **Deliberately `noindex,nofollow`, unlike the four legal pages.** It is
 * thin, non-marketing content (a short photographer credit list) that adds
 * nothing to the index, so it is not added to `sitemap.ts`'s static list
 * either — same treatment `/checkout` and `/booking` get, for the same
 * "real page, nothing worth indexing" reason (see `APP_SURFACE_COPY`'s own
 * note). Pure and synchronous in spirit (no settings/database read needed:
 * the credits are static, not `settings`-driven), wrapped `async` only to
 * satisfy `Resolver`'s shared signature.
 */
const resolvePhotoCredits: Resolver = async () => ({
  title: `${STATIC_PUBLIC_TITLES['/photo-credits']} | ${BRAND}`,
  description: `Photographer credits for the free stock photos used on ${BRAND}'s transfer booking page.`,
  canonical: absoluteUrl('/photo-credits'),
  ogImage: null,
  ogType: 'website',
  jsonLd: [],
  preload: null,
  status: 200,
  robots: 'noindex,nofollow',
  bodyLinks: [],
});

const resolveTour: Resolver = async (params) => {
  const slug = params.slug ?? '';
  // The `show_tours` gate (Task T15), checked before the tour and settings
  // reads: a hidden tour is indistinguishable from a slug that names
  // nothing, exactly as `tours.bySlug` refuses it.
  if (!(await readShowTours())) return notFoundMeta(`/tours/${slug}`);
  const [tour, site] = await Promise.all([loadTourSeo(slug), readSiteBlocks()]);
  if (!tour) return notFoundMeta(`/tours/${slug}`);

  const canonical = absoluteUrl(`/tours/${tour.slug}`);
  const description = tourDescription(tour);
  const ogImage = firstImageUrl(
    tour.ogImage,
    tour.firstImagePath,
    site.siteSeo.ogImage,
    site.hero.imagePath,
  );

  const [{ agency, minReviewsForRating }, aggregate] = await Promise.all([
    buildSiteGraph(site.siteSeo.description, ogImage),
    // Samples excluded, so a tour carrying only seeded reviews publishes no
    // rating at all — the key is absent, never a zero.
    realAggregate(tour.id),
  ]);

  return {
    title: tourTitle(tour),
    description,
    canonical,
    ogImage,
    ogType: 'website',
    jsonLd: [
      touristTripNode({
        name: tour.title,
        url: canonical,
        description,
        imageUrl: ogImage,
        priceCentavos: tour.fromPriceCentavos,
        destinationName: tour.destinationName,
        siteUrl: absoluteUrl('/'),
        rating: aggregateRatingNode(aggregate, minReviewsForRating),
      }),
      agency,
    ],
    preload: null,
    status: 200,
    robots: 'index,follow',
    bodyLinks: [],
  };
};

const resolvePackage: Resolver = async (params) => {
  const slug = params.slug ?? '';
  // The `show_tours` gate (owner decision 2026-11-10, Decision 2) —
  // supersedes the earlier ruling that packages are a separate product.
  // Same shape as resolveTour: a hidden package is indistinguishable from
  // one that does not exist.
  if (!(await readShowTours())) return notFoundMeta(`/packages/${slug}`);
  const [pkg, site] = await Promise.all([loadPackageSeo(slug), readSiteBlocks()]);
  if (!pkg) return notFoundMeta(`/packages/${slug}`);

  const canonical = absoluteUrl(`/packages/${pkg.slug}`);
  const description = packageDescription(pkg);
  const ogImage = firstImageUrl(
    pkg.ogImage,
    pkg.imagePath,
    site.siteSeo.ogImage,
    site.hero.imagePath,
  );
  const { agency } = await buildSiteGraph(site.siteSeo.description, ogImage);

  return {
    title: packageTitle(pkg),
    description,
    canonical,
    ogImage,
    ogType: 'website',
    jsonLd: [
      touristTripNode({
        name: pkg.title,
        url: canonical,
        description,
        imageUrl: ogImage,
        // The discounted price guests actually pay. `old_price_centavos` is a
        // strike-through display figure, not an offer.
        priceCentavos: pkg.newPriceCentavos,
        siteUrl: absoluteUrl('/'),
        // `reviews` rows join to a TOUR (`reviews.tour_id`); nothing in the
        // schema links a review to a package, so no package can ever have a
        // real aggregate to publish. Hard-coded undefined, not a lookup.
        rating: undefined,
      }),
      agency,
    ],
    preload: null,
    status: 200,
    robots: 'index,follow',
    bodyLinks: [],
  };
};

/**
 * `/transfers/:slug` — one direction of a transfer route (Task 8, SEO fixes,
 * 2026-11-24). Direction-agnostic: `loadTransferRouteSeo` already resolved
 * forward vs. reverse, so this resolver reads the row it returns and asks
 * nothing further about direction.
 */
const resolveTransferRoute: Resolver = async (params) => {
  const requestedSlug = params.slug ?? '';
  const [route, site] = await Promise.all([loadTransferRouteSeo(requestedSlug), readSiteBlocks()]);
  if (!route) return notFoundMeta(`/transfers/${requestedSlug}`);

  const canonical = absoluteUrl(`/transfers/${route.slug}`);
  const description = transferRouteDescription(route);
  const ogImage = firstImageUrl(route.imagePath, site.siteSeo.ogImage, site.hero.imagePath);
  const { agency } = await buildSiteGraph(site.siteSeo.description, ogImage);

  const offers =
    route.cheapestOneWayCentavos === null
      ? []
      : [
          {
            name: `${route.fromPlaceName} to ${route.toPlaceName}`,
            priceCentavos: route.cheapestOneWayCentavos,
          },
        ];

  return {
    title: transferRouteTitle(route),
    description,
    canonical,
    ogImage,
    ogType: 'website',
    jsonLd: [
      serviceNode({
        name: `${route.fromPlaceName} to ${route.toPlaceName} Private Transfer`,
        url: canonical,
        description,
        imageUrl: ogImage,
        siteUrl: absoluteUrl('/'),
        areaServed: 'Cebu, Philippines',
        offers,
      }),
      breadcrumbListNode([
        { name: 'Home', url: absoluteUrl('/') },
        { name: 'Transfers', url: absoluteUrl('/transfer') },
        { name: `${route.fromPlaceName} to ${route.toPlaceName}`, url: canonical },
      ]),
      agency,
    ],
    preload: null,
    status: 200,
    robots: 'index,follow',
    bodyLinks: [],
  };
};

// ---------------------------------------------------------------------------
// The route table
// ---------------------------------------------------------------------------

export interface RouteEntry {
  /** Path pattern. A `:name` segment captures into `params.name`. */
  pattern: string;
  resolve: Resolver;
}

/**
 * Every public URL shape the site answers, most specific first is NOT
 * required — patterns are matched by segment count and literal segments, so
 * `/tours` and `/tours/:slug` cannot collide.
 *
 * This is the list task 4.3's sitemap walks and the list Week 2D extends.
 */
export const ROUTES: RouteEntry[] = [
  { pattern: '/', resolve: resolveHome },
  { pattern: '/transfer', resolve: resolveTransfer },
  { pattern: '/tours', resolve: resolveToursIndex },
  { pattern: '/tours/:slug', resolve: resolveTour },
  { pattern: '/packages/:slug', resolve: resolvePackage },
  { pattern: '/transfers/:slug', resolve: resolveTransferRoute },
  { pattern: '/privacy', resolve: resolveLegal('privacy') },
  { pattern: '/terms', resolve: resolveLegal('terms') },
  { pattern: '/refund-policy', resolve: resolveLegal('refund') },
  { pattern: '/cookies', resolve: resolveLegal('cookies') },
  { pattern: '/photo-credits', resolve: resolvePhotoCredits },
];

export interface RouteMatch {
  /** The matched entry's pattern — handy for logging and for task 4.3. */
  pattern: string;
  resolve: Resolver;
  params: Record<string, string>;
}

/**
 * Finds the route for a pathname, or null when nothing matches.
 *
 * A hand-rolled segment comparison on purpose: a path matcher is twenty lines
 * and this project adds no dependency it does not need. Trailing slashes and
 * letter case are normalised away first (see `normalisePath`).
 */
export function matchRoute(pathname: string): RouteMatch | null {
  const segments = normalisePath(pathname).split('/');

  for (const route of ROUTES) {
    const patternSegments = route.pattern.split('/');
    if (patternSegments.length !== segments.length) continue;

    const params: Record<string, string> = {};
    let matched = true;

    for (let i = 0; i < patternSegments.length; i += 1) {
      // `?? ''` only satisfies noUncheckedIndexedAccess — both arrays are
      // the same length by the guard above, so neither index is ever absent.
      const expected = patternSegments[i] ?? '';
      const actual = segments[i] ?? '';

      if (expected.startsWith(':')) {
        // No empty-capture guard here on purpose: `normalisePath` has already
        // removed every trailing slash, so a `:slug` position can never be an
        // empty segment — a guard for it would be a branch no test could ever
        // reach. And were one to slip through, `loadTourSeo('')` finds no row
        // and the page 404s, which is the right answer anyway.
        params[expected.slice(1)] = actual;
      } else if (expected !== actual) {
        matched = false;
        break;
      }
    }

    if (matched) return { pattern: route.pattern, resolve: route.resolve, params };
  }

  return null;
}

/**
 * The route links placed in the shell's body (2026-12-10). The SAME set the
 * sitemap lists, read through the same helper (`loadActiveTransferRouteRows`,
 * defined in this file and reused by `seo/sitemap.ts`), so "every route URL
 * in the sitemap is linked" cannot quietly become false.
 *
 * This block is a fallback, not cloaking, because every href it emits is
 * already reachable from RENDERED content somewhere on the site: the
 * forward URLs and `/transfer` from `SiteFooter`'s "Popular routes" column
 * on every public page, and each reverse URL from its own forward route
 * page's existing reverse link (`TransferRoutePage.tsx`'s `otherSlug` link)
 * and from `/transfer`'s "All transfer routes" hub. It disappears on
 * hydration — `createRoot().render()` replaces `#root`'s children — which is
 * also why `render.ts` places it INSIDE `#root` and never after it.
 *
 * Fails SOFT and returns `[]` on any error: `html.ts` falls back to the
 * wholly UN-injected shell when meta resolution throws, so a database
 * hiccup here would otherwise cost the page its entire head to add nothing.
 */
async function crawlableRouteLinks(): Promise<PageMeta['bodyLinks']> {
  try {
    const rows = await loadActiveTransferRouteRows();
    const links: PageMeta['bodyLinks'] = [{ href: '/transfer', label: 'All transfers' }];
    for (const row of rows) {
      links.push({
        href: `/transfers/${row.slug}`,
        label: `${row.fromPlaceName} to ${row.toPlaceName}`,
      });
      if (row.reverseEnabled) {
        links.push({
          href: `/transfers/${reverseTransferRouteSlug(row.slug)}`,
          label: `${row.toPlaceName} to ${row.fromPlaceName}`,
        });
      }
    }
    return links;
  } catch {
    return [];
  }
}

/**
 * The one entry point both injection surfaces call: pathname in, `PageMeta`
 * out, 404 meta for anything that does not resolve. Never throws for an
 * unknown path — only a database failure can throw, and both callers treat
 * that as "serve the un-injected shell".
 *
 * Task 4.3 added the site-wide gate at the end: while
 * `settings.content_unverified` is true, the database holds placeholder
 * tours, placeholder prices and `is_sample` reviews, and EVERY route is
 * served `noindex,nofollow` regardless of what its own resolver asked for.
 * Each resolver still states its own intent (`/` is `index,follow`), because
 * that intent is what takes effect the moment an admin clears the flag.
 *
 * The gate lives here, in the one function both surfaces call, rather than in
 * each resolver — a resolver added later cannot forget it. `SITE_ENV` is
 * deliberately NOT part of this: a preview deploy is a transport-level fact,
 * enforced by the `X-Robots-Tag` header and robots.txt (which is the stronger
 * signal anyway), and reading it here would make the meta tag depend on an
 * import-time environment variable no test could vary.
 */
export async function resolvePage(pathname: string): Promise<PageMeta> {
  // Before the route table and before any settings read — see
  // `appSurfaceMeta`. Returning here also bypasses the site-wide noindex gate
  // below, which these routes do not need: they are noindex always.
  const appSurface = appSurfaceMeta(pathname);
  if (appSurface) return appSurface;

  const match = matchRoute(pathname);
  if (!match) return notFoundMeta(pathname);

  const [meta, bodyLinks] = await Promise.all([
    match.resolve(match.params),
    crawlableRouteLinks(),
  ]);
  // Only a matched, resolved (status 200) route carries the body fallback —
  // a 404 from inside a resolver (e.g. a hidden tour) gets none, same as
  // `notFoundMeta` itself.
  const withLinks = { ...meta, bodyLinks: meta.status === 200 ? bodyLinks : [] };
  // Fails closed: an unreadable flag resolves to "unverified" (see
  // readContentUnverified), so the shell is served noindex rather than
  // indexable-by-accident.
  return (await readContentUnverified())
    ? { ...withLinks, robots: 'noindex,nofollow' }
    : withLinks;
}
