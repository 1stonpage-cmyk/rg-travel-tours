/**
 * Shared discriminators for the transfer product, plus the public QUOTE wire
 * shapes (Task T9). Vehicle types used to be a hard-coded `van`/`suv` enum
 * (owner decision 2026-10-28/31); as of owner decision 2026-11-08, vehicle
 * types are an admin-managed list (`vehicle_types` table), so every surface
 * that used to read `VehicleType`/`VEHICLE_TYPES` now identifies a vehicle
 * type by its numeric id (`vehicleTypeId`). See
 * `docs/superpowers/plans/2026-11-08-flexible-routes.md`.
 *
 * The constants are plain data with no database anywhere near them, so every
 * surface — schema, server, client — reads the same vocabulary. Task T9 added
 * the quote input/result and the public route-list row.
 *
 * **The guest-facing HOLD input lives in `./transfers-checkout.ts`, not here,
 * and that is forced rather than chosen** (Task T11). It has to reuse
 * `PAY_MODES`, `civilDateSchema` and `leadSchema`, which live in `./booking`
 * and `./checkout` — and `./booking` imports THIS file (for
 * `TRANSFER_PRODUCT_TYPES`), so importing either of them from here is a
 * module cycle. Measured, not theorised: the whole suite failed at import
 * time with `z.enum(undefined)` thrown from inside `checkout.ts` —
 * `./booking` was already mid-load when this file imported `./checkout`, so
 * **`checkout.ts` got a half-initialised `booking.ts`** and `PAY_MODES` was
 * still `undefined`. So the hold input sits DOWNSTREAM of all three, in a
 * module nothing else imports. Keep adding guest-form fields there rather than
 * widening
 * `quoteTransferInput` below: a quote names a product, a hold describes a
 * journey (which is also why `direction` — new, owner decision 2026-11-08 —
 * lives on the hold input in `./transfers-checkout.ts`, never here). Anything
 * admin-shaped belongs in `transfers-admin.ts`.
 */
import { z } from 'zod';

/**
 * Which way a reversible route was travelled (owner decision 2026-11-08).
 * `'forward'` is `route.fromPlaceId → route.toPlaceId` as the route is
 * stored; `'reverse'` is the same route, same price, same duration, the
 * other way. Lives on the booking's `booking_transfer_details.direction`,
 * never on `quoteTransferInput` (a quote has no journey to describe yet).
 */
export const TRANSFER_DIRECTIONS = ['forward', 'reverse'] as const;
export type TransferDirection = (typeof TRANSFER_DIRECTIONS)[number];

/**
 * What a pickup/drop-off place IS — replaces the old `isAirport` boolean
 * (owner decision 2026-11-13). `'airport'` keeps every existing flight-field
 * rule unchanged (it is the same gate `isAirport === true` used to be);
 * `'pier'` is new and gates the ferry fields (Task 1E); `'city'` and
 * `'destination'` carry no special field requirements today but exist so a
 * place's type is always a real fact, never a residual "false".
 */
export const TRANSFER_PLACE_TYPES = ['airport', 'pier', 'city', 'destination'] as const;
export type TransferPlaceType = (typeof TRANSFER_PLACE_TYPES)[number];

/**
 * What a booking IS — the `bookings.product_type` discriminator.
 *
 * `'tour'` is first and is the column's default, because every booking that
 * existed before the column did was a tour. The two transfer members are the
 * two products the plan sells: a one-way point-to-point trip and a day-use
 * hire (the same vehicle held for the day), which price from different
 * columns of `transfer_route_vehicle_prices`.
 */
export const PRODUCT_TYPES = ['tour', 'transfer_one_way', 'transfer_day_use'] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];

/**
 * What a surface puts where a tour title would go, on a booking that has no
 * tour (Task T6's audit).
 *
 * A booking with `tour_id IS NULL` is a transfer and cannot be anything else —
 * the `bookings_product_type_shape` CHECK says so in the database — so this is
 * a fact about the row rather than a guess, and it is honest wherever a
 * now-nullable `tourTitle` reaches a heading or a label.
 *
 * Deliberately generic. Naming the real route, vehicle type and times is the
 * display work of T18 (reports), T22 (driver portal), T23 (admin screens) and
 * T24 (portal + notification copy); this constant is the single string those
 * tasks replace, and the single grep that finds every place needing it.
 */
export const TRANSFER_BOOKING_LABEL = 'Transfer booking';

/**
 * The two members of {@link PRODUCT_TYPES} that are transfers — everything
 * that can be priced from `transfer_route_vehicle_prices`.
 *
 * `satisfies readonly ProductType[]` is the whole point of declaring it rather
 * than retyping the pair at each call site (`services/transfers/overlap.ts`
 * already spells it inline twice): a rename in `PRODUCT_TYPES` is then a
 * compile error here instead of a string that silently matches nothing. The
 * `'tour'` member is deliberately absent — a tour prices from per-person
 * tiers, and a transfer price is a flat per-vehicle rate.
 */
export const TRANSFER_PRODUCT_TYPES = [
  'transfer_one_way',
  'transfer_day_use',
] as const satisfies readonly ProductType[];
export type TransferProductType = (typeof TRANSFER_PRODUCT_TYPES)[number];

/**
 * `transfer_routes.pricing_mode` (owner decision 2026-11-18, per-person
 * pricing plan). A route prices per vehicle (flat catalog rate, today's
 * behaviour) or per person (`transferSubtotalCentavos()` multiplies by
 * `max(pax, minPayingPax)`). Default `per_vehicle`/`1` so every existing
 * route is unchanged.
 */
export const TRANSFER_PRICING_MODES = ['per_vehicle', 'per_person'] as const;
export type TransferPricingMode = (typeof TRANSFER_PRICING_MODES)[number];

/**
 * Both of one vehicle type's prices on one route: the one-way fare and the
 * day-use hire, integer centavos (CLAUDE.md, "Money").
 *
 * Structurally the same two fields as `transfers-admin.ts`'s
 * `TransferRouteVehiclePriceRow` (which is the Zod-inferred admin INPUT shape)
 * and re-declared here on purpose: `transfers-admin.ts` imports from this file,
 * so importing it back would make a module cycle out of two field names. There
 * is nothing to drift — both describe the same two `NOT NULL` columns.
 */
export interface TransferVehiclePriceRow {
  oneWayPriceCentavos: number;
  dayUsePriceCentavos: number;
}

/** A pickup/drop-off place, as a guest needs to see it (Task T9/1C). */
export interface TransferPlacePublicRow {
  id: number;
  name: string;
  placeType: TransferPlaceType;
}

/**
 * One route photo (owner decision 2026-12-02, "Admin → Transfer routes:
 * upload photos per route"). `path` is server-relative (`/api/route-photos/
 * {name}`), never a filesystem path; `altText` is always a real sentence —
 * `transfer_route_images.alt_text` is `NOT NULL` and the upload refuses
 * without one.
 */
export interface TransferRouteImagePublic {
  path: string;
  altText: string;
}

/**
 * One OFFERED vehicle type on one route — present only when a price row
 * exists AND the fleet has at least one sellable vehicle of that type (owner
 * decision 2026-11-08, decision 4's second half; design note §4). There is
 * no `null` placeholder for an unoffered type here, unlike the old fixed
 * `Record<VehicleType, ... | null>` shape: a type simply isn't in this array
 * if it isn't offered, because the SET of possible types is no longer fixed
 * at two and a guest's UI renders over however many entries exist.
 */
export interface TransferRoutePublicVehiclePrice extends TransferVehiclePriceRow {
  vehicleTypeId: number;
  vehicleTypeName: string;
  slug: string;
  /**
   * `vehicle_types.default_seats` (owner decision 2026-11-18, per-person
   * pricing plan) — the guest-facing passenger cap for this vehicle type.
   * `null` means no cap. Carried here, not re-derived, so the booking page
   * can disable an option a party does not fit without a second query.
   */
  defaultSeats: number | null;
}

/**
 * One row of the PUBLIC transfer-route list (Task T9) — what a guest choosing
 * a route is allowed to see.
 *
 * Deliberately narrower than `TransferRouteAdminRow`: `isActive` is absent
 * because the list only ever contains active routes (an inactive one is not
 * "shown as off", it is not shown), and `sortOrder` is absent because it is
 * an internal ordering key a guest has no use for.
 *
 * **Replaces the old single `destinationName` (owner decision 2026-11-08):**
 * a route is now FROM one place TO another, and `reverseEnabled` tells the
 * guest-facing picker whether to also offer the trip the other way (same
 * price, same duration — see `shared/src/transfers.ts`'s `TransferDirection`).
 *
 * `vehiclePrices` is an ARRAY of only the OFFERED types (see
 * `TransferRoutePublicVehiclePrice`'s own note) — never a fixed-shape record
 * with nulls. A fabricated price is the one answer this project refuses to
 * give; an unlisted type is a vehicle a surface renders as unavailable rather
 * than free.
 */
export interface TransferRoutePublicRow {
  id: number;
  fromPlace: TransferPlacePublicRow;
  toPlace: TransferPlacePublicRow;
  reverseEnabled: boolean;
  slug: string;
  estimatedDurationMinutes: number;
  freeCancelHours: number;
  inclusionsText: string | null;
  exclusionsText: string | null;
  vehiclePrices: TransferRoutePublicVehiclePrice[];
  /**
   * `transfer_routes.pricing_mode`/`min_paying_pax` (owner decision
   * 2026-11-18, per-person pricing plan) — route-level, not per-vehicle,
   * because one route prices every offered vehicle type the same way.
   */
  pricingMode: TransferPricingMode;
  minPayingPax: number;
  /**
   * The server's own `transferRouteTitle()` output (`server/src/seo/
   * resolvers.ts`) for THIS route's FORWARD direction — a complete,
   * fully-formed title string, computed from the SAME stable (non-
   * sellability-filtered) cheapest price `loadTransferRouteSeo` uses for the
   * `<title>` tag at `/transfers/{slug}` (SEO fixes, 2026-11-24, Task 9, Step
   * 0). CLAUDE.md: "Never build meta in a surface — if a title is wrong it
   * is wrong in the resolver, for both." `TransferRoutePage.tsx` reads this
   * VERBATIM via `useRawDocumentTitle`, never recomposing it client-side.
   */
  pageTitle: string;
  /**
   * The same formula for the REVERSE direction (places swapped) — `null`
   * exactly when `reverseEnabled` is `false`, since there is no reverse page
   * to title. Matches `resolvePage('/transfers/{reverseSlug}')`'s own
   * injected title byte-for-byte.
   */
  reversePageTitle: string | null;
  /**
   * Admin-edited body copy (route links & content batch, Task 5) — the same
   * both-directions-on-the-wire convention `pageTitle`/`reversePageTitle`
   * use: `introText` is THIS row's FORWARD direction's own intro paragraph,
   * `reverseIntroText` the REVERSE direction's own. The page (`matchRouteDirection`
   * in `TransferRoutePage.tsx`) picks exactly one per the direction it
   * resolved — direction is resolved on the CLIENT, never here — and renders
   * it; the other direction's copy must never appear on a page it doesn't
   * belong to. `null` when the admin hasn't written one, and a page must
   * render nothing at all in that case, never placeholder copy.
   */
  introText: string | null;
  reverseIntroText: string | null;
  /**
   * Admin-edited pickup guidance — same both-directions-on-the-wire,
   * pick-per-direction convention as `introText`/`reverseIntroText` above.
   * The page renders this ABOVE its own hardcoded place-type guidance
   * (`pickupGuidance()`/`dropoffGuidance()`), which stays as a fallback for
   * a route with nothing written yet.
   */
  pickupNotes: string | null;
  reversePickupNotes: string | null;
  /**
   * The route's own uploaded gallery (owner decision 2026-12-02), sorted by
   * `sortOrder`, index 0 is the cover — shared by both directions, since a
   * photo of the vehicle/route is not "of" one place. Empty when the admin
   * has not uploaded any.
   */
  images: TransferRouteImagePublic[];
  /**
   * The FORWARD dropoff place's (`toPlace`) linked destination photo, for
   * when `images` is empty — same fallback `transferRoutes.featured` already
   * used before this decision, exposed per-direction the same way
   * `pageTitle`/`reversePageTitle` are: `null` when no destination is linked
   * or it carries no photo.
   */
  toPlaceFallbackImage: TransferRouteImagePublic | null;
  /** The REVERSE direction's own dropoff place (`fromPlace`) fallback — see `toPlaceFallbackImage`. */
  fromPlaceFallbackImage: TransferRouteImagePublic | null;
}

/**
 * One "Popular transfers" home-page card (owner decision 2026-11-13, Task
 * 1D). Narrower than `TransferRoutePublicRow` on purpose: a home card shows
 * one headline price, not every offered vehicle's full price card, and the
 * price it shows is resolved server-side (`transferRoutes.featured`,
 * `server/src/routers/public/transfers.ts`) — never recomputed in the
 * browser (CLAUDE.md: "the server computes all money").
 *
 * `cheapestOneWay` is `null` only when NO vehicle type is offered on the
 * route at all (priced AND sellable) — never a price of zero, since
 * `transferPriceCentavosSchema.min(1)` makes a zero-priced row structurally
 * impossible.
 */
export interface TransferRouteHomeCard {
  id: number;
  /**
   * The route's own FORWARD slug (Task 9, SEO fixes 2026-11-24) — a home
   * card always shows one card per `show_on_home_page` route, and the
   * forward direction is the one its own copy/price describes, so this
   * links straight to `/transfers/{slug}` with no direction ambiguity.
   */
  slug: string;
  fromPlace: { id: number; name: string; placeType: TransferPlaceType };
  toPlace: { id: number; name: string; placeType: TransferPlaceType };
  estimatedDurationMinutes: number;
  badge: string | null;
  shortDescription: string | null;
  /**
   * Resolved server-side (owner decision 2026-12-02): the route's own cover
   * photo when uploaded, else the `toPlace` destination's linked photo (the
   * ORIGINAL fallback this field carried), else `null` — never a fabricated
   * path. `imageAlt` is `null` only alongside `imagePath: null`.
   */
  imagePath: string | null;
  imageAlt: string | null;
  offeredVehicles: { name: string; slug: string }[];
  /**
   * `pricingMode` rides along here (owner decision 2026-11-18, per-person
   * pricing plan) so `PopularTransfers.tsx` never has to guess the unit
   * from the vehicle name — "per person" for a per-person route's cheapest
   * card, the vehicle name otherwise.
   */
  cheapestOneWay: {
    vehicleTypeName: string;
    priceCentavos: number;
    pricingMode: TransferPricingMode;
  } | null;
}

/**
 * `transferRoutes.activeVehicleTypes` — the "Get a fixed quote" popup's own
 * Vehicle select (owner decision 2026-12-01, Task 1A). Reintroduces the
 * shape the old public `vehicleTypes.list` procedure had before it was
 * removed as unused (owner decision 2026-11-09, decision 4) — now genuinely
 * used again. Deliberately NOT tied to a route or to fleet sellability:
 * this is a quote REQUEST, answered by a human, not a live booking quote —
 * every active type is offered, same as the admin screen's own list.
 */
export interface PublicActiveVehicleType {
  id: number;
  name: string;
  slug: string;
}

/**
 * What the browser may ask `checkout.quoteTransfer` for (Task T9).
 *
 * **Nothing here is money.** A transfer's price is a flat per-vehicle catalog
 * rate the server reads from `transfer_route_vehicle_prices`, so this input
 * names the route, the vehicle and the product and never a price, a subtotal or
 * a total — `.strict()` makes a request that carries one a REFUSAL rather than
 * a silently dropped field, the same rule `quoteInput` (`checkout.ts`) is built
 * on.
 *
 * **`pax` is required (owner decision 2026-11-18, per-person pricing plan,
 * Decision 4) — and that is a change from this field's original absence.**
 * A `per_vehicle` route still ignores it (a head count cannot change a flat
 * catalog rate), but a `per_person` route multiplies by it
 * (`transferSubtotalCentavos()`), and either way the SEAT-FIT check needs a
 * head count to compare against a vehicle type's `defaultSeats` — so the
 * quote preview and the hold must agree on how many passengers are travelling
 * before either refuses. Same bounds as the hold input's own `pax` field
 * (`./transfers-checkout.ts`), which is required to repeat here rather than
 * reused, for that file's own module-cycle reason.
 *
 * `routeId`, `vehicleType` and `productType` are the three identifiers every
 * later schema in this plan keys on — spelled here so T10/T12 reuse them
 * rather than inventing a second spelling.
 */
export const quoteTransferInput = z
  .object({
    routeId: z.number().int().positive(),
    vehicleTypeId: z.number().int().positive(),
    productType: z.enum(TRANSFER_PRODUCT_TYPES),
    pax: z
      .number()
      .int('Enter a whole number of passengers.')
      .min(1, 'Enter how many passengers are travelling.')
      .max(30, 'For a party that size, please contact us so we can arrange several vehicles.'),
    /*
     * The ONE field on this input a guest types, and so the one whose bound a
     * guest can trip — the same 40-character bound, and the same guest-facing
     * sentence, as `quoteInput.couponCode` in `checkout.ts`. Zod's own default
     * there is written for whoever wrote the bound; this one names the field.
     */
    couponCode: z
      .string()
      .min(1, 'Enter a coupon code of up to 40 characters.')
      .max(40, 'Enter a coupon code of up to 40 characters.')
      .optional(),
  })
  .strict();
export type QuoteTransferInput = z.infer<typeof quoteTransferInput>;

/**
 * The wire shape of a transfer quote (Task T9) — every money field
 * `quoteTransfer()` (`server/src/services/transfers/pricing.ts`) returns, plus
 * the route's free-cancellation window.
 *
 * Two deliberate differences from `quoteResultSchema` (the tour's):
 *
 *  - **No `tier`.** A transfer has no price tier at all; the catalog rate IS
 *    the subtotal.
 *  - **No `quoteId`.** The tour's digest (owner decision Q3) exists so
 *    `createHold()` can detect a price edited between quote and hold by
 *    comparing a replayed client-sent digest. T10's `createTransferBooking()`
 *    re-derives the price itself, server-side, from
 *    `vehiclePriceForRouteAndType()` at hold time and trusts no client total,
 *    so there is nothing left for a digest to protect — and a `quoteId` on this
 *    wire would be a field the hold has no contract for.
 */
export const quoteTransferResultSchema = z.object({
  subtotalCentavos: z.number().int().nonnegative(),
  discountCentavos: z.number().int().nonnegative(),
  totalCentavos: z.number().int().nonnegative(),
  depositCentavos: z.number().int().nonnegative(),
  amountDueNowCentavos: z.object({
    full: z.number().int().nonnegative(),
    deposit: z.number().int().nonnegative(),
  }),
  balanceCentavos: z.object({
    full: z.number().int().nonnegative(),
    deposit: z.number().int().nonnegative(),
  }),
  freeCancelHours: z.number().int().nonnegative(),
  /** Which rule produced `subtotalCentavos` — owner decision 2026-11-18. */
  pricingMode: z.enum(TRANSFER_PRICING_MODES),
  /**
   * The pax `subtotalCentavos` was actually multiplied by — `max(pax,
   * minPayingPax)` on a per-person route, `input.pax` unmultiplied on a
   * per-vehicle one (see `transferSubtotalCentavos()`,
   * `server/src/services/transfers/pricing.ts`).
   */
  paxCharged: z.number().int().positive(),
});
export type QuoteTransferResult = z.infer<typeof quoteTransferResultSchema>;

/**
 * The guest-facing sentence for `pax_exceeds_vehicle_seats` (owner decision
 * 2026-11-18, per-person pricing plan, Decision 1 — the seat cap applies to
 * both pricing modes). One function, called by `checkout.quoteTransfer`'s own
 * refusal AND by `translateHoldTransferError`'s branch for the same reason
 * (`server/src/routers/public/checkout.ts`), so the two surfaces cannot drift
 * into two different sentences about one rule — the same discipline
 * `gatewayMinimumMessage()` (`./checkout.ts`) is built on.
 */
export function seatCapMessage(seats: number): string {
  return (
    `This vehicle seats up to ${seats} ${seats === 1 ? 'passenger' : 'passengers'}. ` +
    'Please choose a smaller party or a larger vehicle.'
  );
}

/**
 * A human duration from minutes — used by the route landing pages' meta
 * description (SEO fixes, 2026-11-24, Task 8) rather than inventing a second
 * formatter server-side.
 */
export function formatDurationMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h} hr`;
  return `${h} hr ${m} min`;
}

/**
 * Pattern matches GREEDILY on the first group, so a slug with more than one
 * "-to-" occurrence splits at the LAST one (`a-to-b-to-c` -> group1=`a-to-b`,
 * group2=`c`) — an accepted, documented edge case; every seeded slug has
 * exactly one occurrence.
 */
const FROM_TO_SLUG_PATTERN = /^(.+)-to-(.+)$/;

/**
 * Derives the OTHER direction's own public URL slug from a route's stored
 * (forward) `transfer_routes.slug` — no second column, no migration (owner
 * decision 2026-11-24, superseding this plan's original "one URL per route"
 * design). Every seeded slug already reads `{from}-to-{to}`, so swapping the
 * two halves produces the exact human-readable reverse URL the owner asked
 * for. A slug that does not contain the literal `-to-` segment (an admin
 * free-typed something else) falls back to a `-return` suffix instead of
 * guessing — still a real, distinct, valid URL, just a less descriptive one.
 */
export function reverseTransferRouteSlug(slug: string): string {
  const match = slug.match(FROM_TO_SLUG_PATTERN);
  if (!match) return `${slug}-return`;
  return `${match[2]}-to-${match[1]}`;
}
