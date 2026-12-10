# 1A findings — why `/transfers/:slug` is orphaned (2026-12-10)

Read-only investigation behind `2026-12-10-route-links-and-content.md`. Recorded because the
task brief's diagnosis is a month out of date and the real cause is architectural.

## 1. Who links to `/transfers/:slug` today

| File                                                            | Link                                                                             | Status                                            |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------- |
| `client/src/components/home/PopularTransfers.tsx:125`           | `<Link to={` + "`/transfers/${route.slug}`" + `}>` — the card's From→To title    | **already built** (Task 9, SEO fixes, 2026-11-24) |
| `client/src/components/home/PopularTransfers.tsx` (Book button) | `/transfer?productType=transfer_one_way&routeId={id}&direction=forward`          | already built, already a separate control         |
| `client/src/pages/public/TransferBookingPage.tsx:1409,1418`     | `/transfer`'s "All transfer routes" — every forward slug plus every reverse slug | already built                                     |
| `client/src/pages/public/TransferRoutePage.tsx:366`             | FAQ "Need the return trip?" → the other direction                                | already built                                     |
| `client/src/pages/public/TransferRoutePage.tsx:427`             | "Other transfers from {place}" related list                                      | already built                                     |
| `client/src/components/layout/SiteFooter.tsx`                   | nothing — `visibleNav` only                                                      | **MISSING**                                       |
| `client/src/components/layout/SiteHeader.tsx`                   | nav only                                                                         | by design                                         |

Every one of those is a React Router `<Link>`, which renders a real `<a href>`. So the brief's
2A bullets 1, 3 and 4 are satisfied already; **only the footer list is missing.**

`/transfer` already resolves `index,follow` (`server/src/seo/resolvers.ts:856`), so the brief's
"do NOT make `/transfer` indexable" rests on a wrong premise. It stays untouched either way.

## 2. The measured root cause

```
$ curl -H "Accept: text/html" https://travelsugbo.com/
  <body><div id="root"></div><script …></body>
$ grep -o 'href="[^"]*"'
  only /assets/index-0rOppo51.css and four favicons — ZERO internal links
$ curl https://travelsugbo.com/assets/index-CWzLuOrL.js | grep "All transfer routes"
  present
```

`server/src/html.ts` serves the built shell with **head-only** injection — `seo/render.ts`'s
`insertIntoHead`, `insertIntoRoot` does not exist. So every internal link on the entire live
site exists only after JavaScript executes. The deployed bundle does contain them; Google's raw
first crawl sees none.

**Calibration.** Raw-HTML links are seen on first crawl; render-only links wait on the render
queue, which is deprioritised for a low-authority new site. GSC's "Referring page: None
detected" on a URL that has never been crawled is weak evidence either way. Body injection is a
defensible low-risk improvement, **not a guaranteed indexing fix**, and probably a smaller lever
than the thin-content work. Adding more React `<Link>`s alone changes nothing in raw HTML.

## 3. `transfer_routes` route-content fields (`server/src/db/schema.ts:~330–370`)

**Exists:** `slug`, `isActive`, `sortOrder`, `reverseEnabled`, `estimatedDurationMinutes`,
`freeCancelHours`, `pricingMode`, `minPayingPax`, `inclusionsText`, `exclusionsText`,
`showOnHomePage`, `homePageBadge`, `homePageOrder`, `homePageShortDescription` (varchar 120,
home card only), `createdAt`, `updatedAt`.

**Does NOT exist:** `intro_text`, `pickup_notes`, `seo_title`, `seo_description`, `route_faqs`,
`page_published`.

`pageTitle` / `reversePageTitle` on the public row are **computed** by `transferRouteTitle()`
(`server/src/seo/resolvers.ts:426`), not stored — so there is no existing forward/reverse pair
in storage to use as precedent. Latest migration on disk is `0030_overconfident_menace.sql`.

## 4. What `/transfers/:slug` renders now

`client/src/pages/public/TransferRoutePage.tsx`: H1 "Private transfer from X to Y" · duration
and free-cancellation line · photo gallery (or a gradient placeholder) · one price card per
vehicle type · inclusions/exclusions when set · hardcoded `pickupGuidance()` /
`dropoffGuidance()` branching on place type · 3–4 FAQs · Book / Get a fixed quote / WhatsApp ·
"Other transfers from {place}".

Resolver `resolveTransferRoute` (`resolvers.ts:1085`): title, description, canonical,
`Service` + `BreadcrumbList` + agency JSON-LD, `index,follow`.

## 5. Production data (public endpoint `trpc/transferRoutes.list`, 2026-12-10)

7 route rows → 13 pages, matching all 13 route URLs in the live sitemap exactly.

| slug                             | from → to                                        | types               | duration | reverse | cancel | Van               | SUV              | inclusions      |
| -------------------------------- | ------------------------------------------------ | ------------------- | -------- | ------- | ------ | ----------------- | ---------------- | --------------- |
| `mactan-airport-to-cebu-city`    | Mactan-Cebu International Airport → Cebu City    | airport→city        | 45 min   | yes     | 24 h   | ₱2,500 / 12 seats | ₱2,000 / 4 seats | —               |
| `mactan-airport-to-hagnaya-port` | Mactan-Cebu International Airport → Hagnaya Port | airport→pier        | 180 min  | yes     | 24 h   | ₱6,000            | ₱5,500           | —               |
| `mactan-airport-to-moalboal`     | Mactan-Cebu International Airport → Moalboal     | airport→destination | 180 min  | yes     | 24 h   | ₱6,000            | ₱5,500           | —               |
| `cebu-pier-1-to-moalboal`        | Cebu Pier 1 → Moalboal                           | pier→destination    | 180 min  | yes     | 24 h   | ₱6,000            | ₱5,500           | —               |
| `mactan-airport-to-oslob`        | Mactan-Cebu International Airport → Oslob        | airport→destination | 210 min  | yes     | 24 h   | ₱6,500            | ₱6,000           | —               |
| `badian`                         | Mactan-Cebu International Airport → Badian       | airport→destination | 210 min  | yes     | 24 h   | ₱6,500            | ₱6,000           | Fuel / Toll Fee |
| `balamban`                       | Mactan-Cebu International Airport → Balamban     | airport→destination | 210 min  | **no**  | 24 h   | ₱6,000            | ₱5,500           | Fuel / Toll Fee |

All `pricing_mode = per_vehicle`, `min_paying_pax = 1`, **zero uploaded photos**, and five of
seven have **no inclusions text**.
