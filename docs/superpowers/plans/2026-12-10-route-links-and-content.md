# Route Links & Route Content Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every `/transfers/:slug` page reachable by a crawler from the site's raw HTML, and give each of the 13 route pages its own admin-editable intro and pickup notes so they stop being 13 near-identical thin pages.

**Architecture:** Three independent halves. (1) **Links** — add the missing footer "Popular routes" list, and inject the same route links into the SPA shell's body server-side so they exist before JavaScript runs. (2) **Content** — four nullable text columns on `transfer_routes` (forward + reverse of intro and pickup notes), editable in Admin → Transfer routes, rendered on the route page only when set. (3) **Drafts** — markdown files only, no DB writes, every unverifiable fact marked `[CONFIRM]`.

**Tech Stack:** React + TypeScript + Vite + Tailwind v4 + shadcn/ui · Express + tRPC · Drizzle + MySQL 8 · Zod (shared) · Vitest + Testing Library. **No new dependencies.**

**Spec:** this file, plus the read-only investigation it argues from: `docs/superpowers/plans/2026-12-10-route-links-1A-findings.md`. Executors read both.

---

## Global Constraints

Copied from `CLAUDE.md`. Every task's requirements implicitly include this section.

- **Ports:** client `5180`, server `3100`. **NEVER 5173 or 3000** (Kong PMS runs on this machine). Local DB is `rg_travel`.
- **No red anywhere.** Warnings amber/orange; errors dark blue/grey (`#334155`). `client/src/__tests__/no-red.test.ts` fails the build if red reappears.
- **Admin buttons:** only the six `Button` variants (`primary-pill`, `secondary-pill`, `admin-ghost`, `amber-pill`, `row`, `row-amber`). Pass `variant` only, **never a paired `size`**. One primary pill per visible region.
- **Mobile-first, must work at 360px.** 44px minimum tap targets, visible focus states, alt text, AA contrast. `brand-gold-600` fails AA for normal-size text — small gold text uses `brand-gold-700` or darker.
- **Money:** integers in centavos; the **server** computes all money. Pages only display what the server returns. **This plan touches no money, pricing, deposit, coupon, auth, session, role or checkout logic.**
- **SEO:** `server/src/seo/resolvers.ts` (`resolvePage`) decides, `server/src/seo/render.ts` (`injectMeta`) renders. **Never build meta in a surface.** `injectMeta` is the single escaping boundary; **resolvers return plain text, never markup.**
- **Sitemap rule:** a sitemap must never list a URL whose own resolver says `noindex`. Do not "fix" the sitemap by filtering on `content_unverified`.
- **Two noindex gates, both fail closed:** `settings.content_unverified` and `SITE_ENV`. **Do not touch either.** `/transfer` already resolves `index,follow` — leave it exactly as it is.
- **Soft deletes only.** Never hard-delete. Schema changes are **additive only**: new nullable columns, never an ALTER or DROP of an existing column.
- **Zod on every input, schemas shared from `/shared`.** No form may show raw Zod JSON — use `client/src/lib/field-errors.ts`.
- **Every new test must be proven able to fail.** Break the code it covers, confirm red, restore. An unfailable test is a bug — log it in `docs/BUGS_LOG.md`.
- **Verify before pushing, all five in order:** `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm format:check` · `ALLOW_PLACEHOLDER_BUILD=1 pnpm build`.
- Formatting changes in their own commit. Build additively. Prefer simple solutions, no over-engineering.
- **Do NOT invent facts.** Pickup points, meeting spots, durations, prices, ferry times and vehicle details that are not in the database are `[CONFIRM]`. **No fabricated social proof. No competitor copy** (Klook, Booking.com, Suntransfers, Daytrip, KKday, arrivecebu.com).
- **No `ROLE_MATRIX` change.** This plan adds fields to the existing `admin.transferRoutes` mutation — no new area. `server/src/__tests__/role-isolation.test.ts` and the role table in `docs/BUILD_SPEC.md` **stay untouched**; nobody edits the 13 / 25 / 14 counts.
- Found a bug outside the current task? Do not fix it. Finish, then list it and wait.

---

## Production facts (authoritative, read 2026-12-10)

From the public endpoint `https://travelsugbo.com/trpc/transferRoutes.list` — the live database, not the seed. **7 route rows → 13 pages**, matching all 13 route URLs in the live sitemap.

| slug                             | from → to                                        | place types         | duration | reverse | free cancel | Van one-way       | SUV one-way      | inclusions      |
| -------------------------------- | ------------------------------------------------ | ------------------- | -------- | ------- | ----------- | ----------------- | ---------------- | --------------- |
| `mactan-airport-to-cebu-city`    | Mactan-Cebu International Airport → Cebu City    | airport→city        | 45 min   | yes     | 24 h        | ₱2,500 (12 seats) | ₱2,000 (4 seats) | —               |
| `mactan-airport-to-hagnaya-port` | Mactan-Cebu International Airport → Hagnaya Port | airport→pier        | 180 min  | yes     | 24 h        | ₱6,000 (12)       | ₱5,500 (4)       | —               |
| `mactan-airport-to-moalboal`     | Mactan-Cebu International Airport → Moalboal     | airport→destination | 180 min  | yes     | 24 h        | ₱6,000 (12)       | ₱5,500 (4)       | —               |
| `cebu-pier-1-to-moalboal`        | Cebu Pier 1 → Moalboal                           | pier→destination    | 180 min  | yes     | 24 h        | ₱6,000 (12)       | ₱5,500 (4)       | —               |
| `mactan-airport-to-oslob`        | Mactan-Cebu International Airport → Oslob        | airport→destination | 210 min  | yes     | 24 h        | ₱6,500 (12)       | ₱6,000 (4)       | —               |
| `badian`                         | Mactan-Cebu International Airport → Badian       | airport→destination | 210 min  | yes     | 24 h        | ₱6,500 (12)       | ₱6,000 (4)       | Fuel / Toll Fee |
| `balamban`                       | Mactan-Cebu International Airport → Balamban     | airport→destination | 210 min  | **no**  | 24 h        | ₱6,000 (12)       | ₱5,500 (4)       | Fuel / Toll Fee |

All seven are `pricing_mode = per_vehicle`, `min_paying_pax = 1`, carry **zero uploaded photos**, and five of seven have **no inclusions text**. Reverse slugs are derived by `reverseTransferRouteSlug()`.

**These are the ONLY facts a Task 6 draft may state.** Everything else — meeting points, name signs, waiting allowances, child seats, luggage limits, ferry schedules, toll specifics, Wi-Fi, bottled water — is `[CONFIRM]`.

---

## What 1A found, and what it changes

Full detail in `2026-12-10-route-links-1A-findings.md`. The short version:

**The brief's premise is a month stale.** Three of 2A's four bullets are already implemented — the home card title already links to `/transfers/{slug}` with a separate Book button (`PopularTransfers.tsx:125`), the route page already lists the reverse direction and related routes (`TransferRoutePage.tsx:366,427`), `/transfer` already carries a full "All transfer routes" hub (`TransferBookingPage.tsx:1409`), and all of them are React Router `<Link>`s, i.e. real `<a href>`. `/transfer` already resolves `index,follow`. **The one missing piece is the footer list.**

**The measured root cause is architectural.** The live raw HTML body is `<div id="root"></div>` and nothing else; `grep -o 'href="[^"]*"'` finds only a stylesheet and four favicons. `server/src/html.ts` injects into the **head only**. So every internal link on the entire site exists only after JavaScript executes — the deployed bundle does contain them, but Google's raw first crawl sees none.

**Honest calibration, which belongs in the owner's decision:** raw-HTML links are seen on first crawl; render-only links wait on the render queue, which is deprioritised for a new low-authority site. GSC's "Referring page: None detected" on a URL that has never been crawled is weak evidence either way. Body injection is a defensible, low-risk improvement — **not a guaranteed indexing fix**, and probably a smaller lever than the thin-content half (Tasks 3–6). Adding more React `<Link>`s alone changes nothing in the raw HTML.

---

## Decisions required before execution

### D1 — Server-inject a crawlable route-link block into the shell body? (recommended: yes)

Extend the existing `resolvePage` → `injectMeta` pipeline so the body carries the 13 route links before JS runs.

**Constraints if approved** — these are the ones easy to get wrong:

- **Inside `<div id="root">`, never after it.** `createRoot().render()` replaces the container's children on mount, so the block is crawler / no-JS fallback content that vanishes on hydration. That is the standard fallback pattern, **not cloaking** — _provided_ the rendered footer carries the same links, which is why Task 1 ships regardless of D1. A block placed outside `#root` would persist and show every visitor a duplicate list; hiding it with CSS would be the cloaking-adjacent version. Do neither.
- **Markup is built in `render.ts`, not in a resolver.** The resolver contributes `{ href, label }[]` plain data; `render.ts` assembles and escapes. `injectMeta` stays the single escaping boundary.
- **Public routes only.** `appSurfaceMeta` is called first in `resolvePage` and is deliberately pure and synchronous with no database read, so `/driver`, `/admin` and `/portal` answer when MySQL is down. The injection must sit **after** that early return and must never make those three paths read the database.
- **Fails soft.** The link read is wrapped so an unreachable database yields an empty list and the meta still ships. `html.ts` currently falls back to the _wholly un-injected_ shell on any throw, so an unguarded query here would cost the page its entire head in order to add nothing.
- **Minimal scope:** the ~13 route links plus the `/transfer` hub link. Once. Not a server-rendered footer, not a server-rendered page.

**Alternative:** skip D1, ship Task 1 only, rely on Google rendering the footer. Cheaper; slower and less certain.

### D2 — Four columns or two? (recommended: four)

The brief suggests `intro_text` + `pickup_notes`. **Two columns would publish an invented fact.** One `transfer_routes` row serves both directions — `matchRouteDirection` swaps pickup and drop-off, and the existing hardcoded `pickupGuidance()` / `dropoffGuidance()` already branch per direction **because the facts genuinely differ**. A single shared `pickup_notes` would put _"your driver meets you at the arrivals area with a name sign"_ on the **Moalboal → Mactan Airport** page, where the pickup is a hotel. That is a fabricated fact on a live page, and the DO-NOT list outranks "smallest change".

Writing the copy direction-neutral instead avoids the lie but makes both pages carry an **identical** 150-word block — measurably worsening the near-duplicate problem this task exists to fix.

**Recommendation:** four nullable columns — `intro_text`, `reverse_intro_text`, `pickup_notes`, `reverse_pickup_notes`. Purely additive, every one nullable, no existing column altered. Note that `pageTitle` / `reversePageTitle` are **computed**, not stored, so this introduces the forward/reverse **storage** pair for the first time — there is no existing precedent to point at. Cost: the owner writes 13 bodies instead of 7, and the admin form grows four textareas instead of two.

### D3 — Acknowledged scope change to 2A

2A shrinks to the footer list (Task 1) plus, if D1 is approved, the body injection (Task 2). The home card link, the separate Book button, the related-routes list and the real-`<a href>` requirement are **already built and will be verified by tests rather than re-implemented**.

Sub-point: the footer lists **all 13 pages** (each forward slug, plus each reverse slug where `reverse_enabled`), which makes _"every route URL in the sitemap is linked from every public page"_ a testable invariant. The alternative is forward-only — 7 links, tidier footer; reverse pages would still be linked from their forward page and from `/transfer`.

**A trap for Task 7:** a new test asserting the home page renders `<a href="/transfers/…">` **passes today, before any change**. Keep it as a regression guard, still prove it can fail (delete the link, watch red), and never report a green pre-existing test as evidence that this work fixed the indexing problem.

---

## File Structure

**Task 1 — footer links**

- Modify: `client/src/components/layout/SiteFooter.tsx` — a new "Popular routes" `<nav>` column. Reuses the existing `trpc.transferRoutes.list` query (already used by `/transfer` and the route page, so React Query shares one cache entry): no new endpoint, no new payload shape, no duplicate data.
- Create: `client/src/__tests__/footer-route-links.test.tsx`

**Task 2 — body injection (D1)**

- Modify: `server/src/seo/types.ts` — `bodyLinks` on `PageMeta`.
- Modify: `server/src/seo/resolvers.ts` — `crawlableRouteLinks()`, wired into `resolvePage` (~line 1233).
- Modify: `server/src/seo/render.ts` — `insertIntoRoot()` and the `#root` fallback markup.
- Modify: `server/src/seo/sitemap.ts` — export the route query so both surfaces list the same set.
- Create: `server/src/__tests__/seo-body-links.test.ts`
- Confirm only, no edit: `client/vite.config.ts`'s `rg-seo-dev` middleware already calls the same `injectMeta`.

**Task 3 — schema + shared validation (D2)**

- Modify: `server/src/db/schema.ts` — four nullable `text` columns on `transferRoutes` (after `exclusionsText`, ~line 352).
- Create: `server/src/db/migrations/0031_*.sql` (drizzle-generated, then read and verified additive).
- Modify: `shared/src/transfers-admin.ts` — four fields on the route input (~166) and on `TransferRouteAdminRow` (~498).
- Modify: `server/src/services/transfers/upsert-route.ts` — patch merge (~268) and create (~308).
- Modify: `server/src/routers/admin/transfer-routes.ts` — three sites (~122, ~203, ~303).
- Modify: `server/src/db/seed.ts` (~598) — explicit `null`s. **No seed content.**
- Create: `server/src/__tests__/transfer-route-content-fields.test.ts`

**Task 4 — admin form**

- Modify: `client/src/pages/admin/AdminTransferRoutesPage.tsx` — five edit points (~181, ~218, ~233, ~287, ~461).
- Modify: `client/src/__tests__/admin-transfer-routes-page.test.tsx`

**Task 5 — public payload + route page render**

- Modify: `server/src/routers/public/transfers.ts` — `list` select (~93) and row map (~230).
- Modify: `shared/src/transfers.ts` — `TransferRoutePublicRow` (~193).
- Modify: `client/src/pages/public/TransferRoutePage.tsx`
- Modify: `client/src/__tests__/transfer-route-page.test.tsx`

**Task 6 — drafts (files only)**

- Create: `docs/content/drafts/routes/<slug>.md` × 7 — one file per route **row**, both directions inside, so it maps 1:1 to the four admin textareas.
- Create: `docs/content/ADMIN_PASTE.md`

**Task 7 — tests, guards, 360px**

- Create: `client/src/__tests__/home-route-links.test.tsx`
- Run, change nothing: `server/src/__tests__/sitemap-robots.test.ts`, `client/src/__tests__/no-red.test.ts`, `client/src/__tests__/contrast.test.ts`

---

### Task 1: Footer "Popular routes" list

The one genuinely missing piece of 2A. Ships regardless of D1 — and D1 depends on it (see D1's cloaking note).

**Files:**

- Modify: `client/src/components/layout/SiteFooter.tsx` (the `<nav aria-label="Footer">` "Explore" column and the `lg:grid-cols-4` wrapper around it)
- Test: `client/src/__tests__/footer-route-links.test.tsx` (create)

**Interfaces:**

- Consumes: `trpc.transferRoutes.list` → `TransferRoutePublicRow[]` from `@rg/shared` (`shared/src/transfers.ts`); fields used are `id`, `slug`, `reverseEnabled`, `fromPlace.name`, `toPlace.name`. Plus `reverseTransferRouteSlug(slug: string): string` from `@rg/shared`.
- Produces: nothing other tasks consume. Task 7 asserts the footer's rendered links.

- [ ] **Step 1: Write the failing test**

Create `client/src/__tests__/footer-route-links.test.tsx`:

```tsx
/**
 * Footer "Popular routes" (2026-12-10, route-links batch). The footer is the
 * one site-wide surface that links every /transfers/:slug page, so every
 * route URL the sitemap lists is reachable from every public page.
 * Crawlable <a href> only — never onClick navigation.
 */
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import SiteFooter from '@/components/layout/SiteFooter';
import { TrpcProviders } from '@/lib/trpc';
import { TRANSFER_ROUTES_FIXTURE } from './helpers/fixtures';
import { mockTrpc } from './helpers/mock-trpc';

function renderFooter() {
  return render(
    <TrpcProviders>
      <MemoryRouter>
        <SiteFooter />
      </MemoryRouter>
    </TrpcProviders>,
  );
}

describe('SiteFooter popular routes', () => {
  it('renders a crawlable anchor for every active route, both directions', async () => {
    mockTrpc({ 'transferRoutes.list': TRANSFER_ROUTES_FIXTURE });
    renderFooter();

    const nav = (await screen.findByRole('navigation', { name: /popular routes/i })) as HTMLElement;
    const links = within(nav).getAllByRole('link');
    const hrefs = links.map((a) => a.getAttribute('href'));

    for (const route of TRANSFER_ROUTES_FIXTURE) {
      expect(hrefs).toContain(`/transfers/${route.slug}`);
    }

    // Every anchor is a real href, never a JS-only handler.
    for (const a of links) {
      expect(a.getAttribute('href')).toMatch(/^\/transfers?\/?[a-z0-9-]*$/);
    }

    // 44px tap-target floor (CLAUDE.md) — the same `min-h-11` the footer's
    // other link lists already use.
    for (const a of links) {
      expect(a.className).toContain('min-h-11');
    }
  });

  it('renders no Popular routes heading when there are no active routes', async () => {
    mockTrpc({ 'transferRoutes.list': [] });
    renderFooter();

    // The operator credit renders unconditionally, so waiting for it proves
    // the footer really mounted — this is not a vacuous "nothing yet" check.
    await screen.findByText(/operated by/i);
    expect(screen.queryByRole('navigation', { name: /popular routes/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/^Popular routes$/)).not.toBeInTheDocument();
  });
});
```

If `TRANSFER_ROUTES_FIXTURE` does not already exist in `client/src/__tests__/helpers/fixtures.ts`, reuse whatever fixture `client/src/__tests__/transfer-route-page.test.tsx` builds its `transferRoutes.list` mock from and export it from `fixtures.ts` under that name — do not write a second fixture. It must contain at least one `reverseEnabled: true` row and one `reverseEnabled: false` row.

- [ ] **Step 2: Run the test and verify it fails**

Run: `pnpm --filter @rg/client test -- footer-route-links`
Expected: FAIL — `Unable to find an accessible element with the role "navigation" and name /popular routes/i`.

- [ ] **Step 3: Implement the footer column**

In `SiteFooter.tsx`, beside the existing `settings.get` query:

```tsx
const { data: transferRoutes } = trpc.transferRoutes.list.useQuery();
```

Add `reverseTransferRouteSlug` to the `@rg/shared` import. Build the list once, above the `return`:

```tsx
/**
 * Every /transfers/:slug page, both directions — the SAME 13 URLs the
 * sitemap lists (server/src/seo/sitemap.ts), so "every route URL in the
 * sitemap is linked from every public page" is true and testable.
 *
 * Real <a href> via <Link>, never onClick navigation: a crawler follows the
 * href and nothing else. Empty until the query resolves, and the whole
 * column is omitted when there is nothing to list — a footer heading with
 * no items under it is the same mistake the Accreditation column above
 * already avoids.
 */
const routeLinks = (transferRoutes ?? []).flatMap((route) => [
  {
    href: `/transfers/${route.slug}`,
    label: `${route.fromPlace.name} to ${route.toPlace.name}`,
  },
  ...(route.reverseEnabled
    ? [
        {
          href: `/transfers/${reverseTransferRouteSlug(route.slug)}`,
          label: `${route.toPlace.name} to ${route.fromPlace.name}`,
        },
      ]
    : []),
]);
```

Change the grid wrapper from `lg:grid-cols-4` to `lg:grid-cols-5`, keep the contact block at `lg:col-span-2`, and insert this column after the existing "Explore" `<nav>`:

```tsx
{
  routeLinks.length > 0 && (
    <nav aria-label="Popular routes">
      <p className="text-brand-gold-300 text-sm font-semibold uppercase tracking-wider">
        Popular routes
      </p>
      <ul className="mt-4 space-y-1 text-sm">
        {routeLinks.map((link) => (
          <li key={link.href}>
            <Link to={link.href} className="flex min-h-11 items-center hover:underline">
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm">
        <Link to="/transfer" className="flex min-h-11 items-center hover:underline">
          All transfers
        </Link>
      </p>
    </nav>
  );
}
```

`text-brand-gold-300` on `bg-brand-blue-950` is the heading colour its three sibling columns already use — **not** `brand-gold-600`, which fails AA for small text.

- [ ] **Step 4: Run the test and verify it passes**

Run: `pnpm --filter @rg/client test -- footer-route-links`
Expected: PASS, both cases.

- [ ] **Step 5: Prove the test can fail**

Change `to={link.href}` to `to="/transfer"`. Re-run — the `toContain('/transfers/…')` assertion must go red. Restore. Then delete the `routeLinks.length > 0 &&` guard — the second test must go red. Restore and re-run green.

- [ ] **Step 6: Check 360px**

Run `pnpm dev`, open `http://localhost:5180/` at a 360px viewport. Confirm: no horizontal scroll (`document.body.scrollWidth <= window.innerWidth`), the five footer columns stack to one, every route link is its own ≥44px row, focus ring visible on tab.

- [ ] **Step 7: Commit**

```bash
git add client/src/components/layout/SiteFooter.tsx client/src/__tests__/footer-route-links.test.tsx client/src/__tests__/helpers/fixtures.ts
git commit -m "feat(client): footer Popular routes list links every transfer route page"
```

---

### Task 2: Crawlable route links in the shell body — only if D1 approved

**Files:**

- Modify: `server/src/seo/types.ts` (the `PageMeta` type)
- Modify: `server/src/seo/resolvers.ts` (`resolvePage`, ~line 1233)
- Modify: `server/src/seo/render.ts` (`injectMeta`, plus a new `insertIntoRoot`)
- Modify: `server/src/seo/sitemap.ts` (export the route query, ~lines 162–180)
- Test: `server/src/__tests__/seo-body-links.test.ts` (create)

**Interfaces:**

- Produces: `PageMeta.bodyLinks: { href: string; label: string }[]` — required, not optional; plain text only, never markup. And `crawlableRouteLinks(): Promise<PageMeta['bodyLinks']>` in `resolvers.ts`.
- Consumes: the route rows `server/src/seo/sitemap.ts` already queries for its `/transfers/:slug` URLs. If that query is inline there, extract it into an exported function in that file and import it — the sitemap and this block must list the **same** set, or the "every sitemap URL is linked" invariant is a lie. Each row needs `slug`, `reverseEnabled`, and the two place names.

- [ ] **Step 1: Write the failing test**

Create `server/src/__tests__/seo-body-links.test.ts`:

```ts
/**
 * Crawlable route links in the shell BODY (2026-12-10, route-links batch).
 *
 * Measured cause: the live shell's body is `<div id="root"></div>` and
 * nothing else, so every internal link on the site existed only after JS
 * ran. These links are fallback content INSIDE #root — React's
 * createRoot().render() replaces the container's children on mount, so a
 * visitor with JS never sees them and SiteFooter carries the same list in
 * the rendered DOM. Outside #root they would persist as a visible duplicate.
 */
import { describe, expect, it } from 'vitest';
import { injectMeta } from '../seo/render';
import { resolvePage } from '../seo/resolvers';
import type { PageMeta } from '../seo/types';

const SHELL =
  '<!doctype html><html><head><title>x</title></head><body><div id="root"></div></body></html>';

const BASE: PageMeta = {
  title: 'T',
  description: 'D',
  canonical: 'https://example.test/',
  ogImage: null,
  ogType: 'website',
  jsonLd: [],
  preload: null,
  status: 200,
  robots: 'index,follow',
  bodyLinks: [],
};

describe('body link injection', () => {
  it('puts the links INSIDE #root, not after it', () => {
    const html = injectMeta(SHELL, {
      ...BASE,
      bodyLinks: [{ href: '/transfers/a-to-b', label: 'A to B' }],
    });

    expect(html).toContain('<a href="/transfers/a-to-b">A to B</a>');

    const rootOpen = html.indexOf('<div id="root"');
    const anchor = html.indexOf('/transfers/a-to-b');
    const rootClose = html.indexOf('</div>', rootOpen);
    expect(anchor).toBeGreaterThan(rootOpen);
    expect(anchor).toBeLessThan(rootClose);
    expect(html).not.toContain('<div id="root"></div>');
  });

  it('escapes an admin-editable label and href', () => {
    const html = injectMeta(SHELL, {
      ...BASE,
      bodyLinks: [{ href: '/transfers/x"><script>alert(1)</script>', label: 'A & <b>B</b>' }],
    });

    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('A &amp; &lt;b&gt;B&lt;/b&gt;');
  });

  it('injects nothing when there are no links', () => {
    const html = injectMeta(SHELL, { ...BASE, bodyLinks: [] });
    expect(html).toContain('<div id="root"></div>');
  });

  it('gives the three app surfaces no body links', async () => {
    for (const path of ['/driver', '/admin', '/portal']) {
      const meta = await resolvePage(path);
      expect(meta.bodyLinks).toEqual([]);
      expect(meta.robots).toBe('noindex,nofollow');
    }
  });

  it('gives a public route the route links', async () => {
    const meta = await resolvePage('/');
    expect(meta.bodyLinks.some((l) => l.href.startsWith('/transfers/'))).toBe(true);
  });
});
```

The last two cases need a seeded database — put the file beside the other `server/src/__tests__` SEO tests that already call `resolvePage`, and reuse their setup rather than adding a new global hook.

- [ ] **Step 2: Run the test and verify it fails**

Run: `pnpm --filter @rg/server test -- seo-body-links`
Expected: FAIL — `bodyLinks` is not a property of `PageMeta` (TypeScript error), and the anchor is absent from the output.

- [ ] **Step 3: Add the type**

In `server/src/seo/types.ts`, inside `PageMeta`:

```ts
/**
 * Internal links to place in the shell's body as crawler/no-JS fallback
 * content INSIDE `<div id="root">` (2026-12-10). Plain text only — see
 * this module's header note: a resolver never returns markup, so
 * `render.ts` assembles and escapes these.
 *
 * Empty for the three app surfaces and for a 404: `appSurfaceMeta` must
 * stay pure and synchronous with no database read, so `/driver`,
 * `/admin` and `/portal` still answer when MySQL is down.
 */
bodyLinks: {
  href: string;
  label: string;
}
[];
```

Required rather than optional on purpose: TypeScript then names every construction site that needs it. Give `notFoundMeta`, `appSurfaceMeta` and each of the eleven resolvers `bodyLinks: []`, and let `resolvePage` fill it for matched public routes (Step 5).

- [ ] **Step 4: Render it**

In `server/src/seo/render.ts`, below `insertIntoHead`:

```ts
/** `<div id="root">`, with or without other attributes. */
const ROOT_OPEN_PATTERN = /<div\s[^>]*id=["']root["'][^>]*>/i;

/**
 * Fallback content for crawlers and no-JS visitors, placed INSIDE #root.
 *
 * React's `createRoot().render()` replaces the container's children on
 * mount, so a visitor with JS never sees this and `SiteFooter` carries the
 * same links in the rendered DOM. Placing it AFTER #root instead would
 * leave a visible duplicate list on the page for everyone.
 *
 * Escaped here, like every other value this module writes: a label is a
 * place name an admin can edit, which is content, not trusted markup.
 */
function buildBodyFallback(links: PageMeta['bodyLinks']): string {
  if (links.length === 0) return '';
  const items = links
    .map(
      (link) =>
        `<li><a href="${escapeHtmlAttribute(link.href)}">${escapeHtmlAttribute(link.label)}</a></li>`,
    )
    .join('');
  return `<nav aria-label="Transfer routes"><ul>${items}</ul></nav>`;
}

function insertIntoRoot(html: string, markup: string): string {
  if (!markup) return html;
  const match = ROOT_OPEN_PATTERN.exec(html);
  if (!match) return html;
  const end = match.index + match[0].length;
  return `${html.slice(0, end)}${markup}${html.slice(end)}`;
}
```

Then in `injectMeta`, after the head insertion, return `insertIntoRoot(withHead, buildBodyFallback(meta.bodyLinks))` instead of `withHead`.

- [ ] **Step 5: Resolve the links**

In `server/src/seo/resolvers.ts`, above `resolvePage`:

```ts
/**
 * The route links placed in the shell's body (2026-12-10). The SAME set the
 * sitemap lists, read through the same helper, so "every route URL in the
 * sitemap is linked" cannot quietly become false.
 *
 * Fails SOFT and returns `[]` on any error: `html.ts` falls back to the
 * wholly UN-injected shell when meta resolution throws, so a database
 * hiccup here would otherwise cost the page its entire head to add nothing.
 */
async function crawlableRouteLinks(): Promise<PageMeta['bodyLinks']> {
  try {
    const rows = await activeTransferRoutesForLinks();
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
```

`activeTransferRoutesForLinks()` is the sitemap's own route query, exported from `server/src/seo/sitemap.ts`. **Do not write a second query.** Adjust the field names above to whatever that query already selects.

Then in `resolvePage`, leaving the `appSurface` early return exactly where it is:

```ts
const match = matchRoute(pathname);
if (!match) return notFoundMeta(pathname);

const [meta, bodyLinks] = await Promise.all([match.resolve(match.params), crawlableRouteLinks()]);
const withLinks = { ...meta, bodyLinks: meta.status === 200 ? bodyLinks : [] };
return (await readContentUnverified()) ? { ...withLinks, robots: 'noindex,nofollow' } : withLinks;
```

- [ ] **Step 6: Run the test and verify it passes**

Run: `pnpm --filter @rg/server test -- seo-body-links`
Expected: PASS, all five cases.

- [ ] **Step 7: Prove the test can fail**

Change `insertIntoRoot` to append after the container — `${html.slice(0, match.index)}${markup}${html.slice(match.index)}`. The "INSIDE #root" test must go red. Restore. Drop `escapeHtmlAttribute` from the label — the escaping test must go red. Restore. Move `crawlableRouteLinks()` above the `appSurface` early return — the app-surface test must go red. Restore.

- [ ] **Step 8: Verify end to end through the dev middleware**

```bash
pnpm dev
curl -H "Accept: text/html" http://localhost:5180/ | grep -o 'href="/transfers/[^"]*"'
```

Expected: one line per route URL. A bare `curl` sends `Accept: */*`, falls through to the static shell and shows nothing — use the header, or you will be misled (CLAUDE.md).

Then load `http://localhost:5180/` in a browser with JS on and confirm the list does **not** appear above the header: React replaced it.

- [ ] **Step 9: Commit**

```bash
git add server/src/seo/types.ts server/src/seo/render.ts server/src/seo/resolvers.ts server/src/seo/sitemap.ts server/src/__tests__/seo-body-links.test.ts
git commit -m "feat(server): crawlable transfer-route links in the shell body"
```

---

### Task 3: Four nullable route-content columns — only if D2 approved

**Files:**

- Modify: `server/src/db/schema.ts` (the `transferRoutes` table, after `exclusionsText` at ~line 352)
- Create: `server/src/db/migrations/0031_*.sql` (drizzle-generated)
- Modify: `shared/src/transfers-admin.ts` (route input ~166, `TransferRouteAdminRow` ~498)
- Modify: `server/src/services/transfers/upsert-route.ts` (patch merge ~268, create ~308)
- Modify: `server/src/routers/admin/transfer-routes.ts` (~122, ~203, ~303)
- Modify: `server/src/db/seed.ts` (~598)
- Test: `server/src/__tests__/transfer-route-content-fields.test.ts` (create)

**Interfaces:**

- Produces, on the Drizzle table: `introText: text('intro_text')`, `reverseIntroText: text('reverse_intro_text')`, `pickupNotes: text('pickup_notes')`, `reversePickupNotes: text('reverse_pickup_notes')` — all nullable, no default.
- On `TransferRouteAdminRow`: `introText: string | null` and the other three, same shape as the existing `inclusionsText`.
- On the admin Zod input: `z.string().trim().max(5000).nullable()` for each, matching `inclusionsText` exactly.
- Consumes: nothing from earlier tasks.

- [ ] **Step 1: Write the failing test**

Create `server/src/__tests__/transfer-route-content-fields.test.ts`. Find the existing admin route test first and reuse its harness:

```bash
grep -rl "transferRoutes.update" server/src/__tests__
```

Use that file's app, session and role helpers — do **not** build a parallel harness. The three cases, with its helpers substituted for the pseudo-calls below:

```ts
/**
 * Route page content fields (2026-12-10, route-links batch): intro and
 * pickup notes, stored PER DIRECTION because the facts differ per
 * direction — a shared pickup note would put "your driver meets you at
 * arrivals with a name sign" on a hotel-pickup page, which is an invented
 * fact on a live page (CLAUDE.md: do not invent facts).
 */
import { describe, expect, it } from 'vitest';

describe('transfer route content fields', () => {
  it('saves and returns all four fields', async () => {
    const saved = await updateRoute(routeId, {
      introText: 'Forward intro.',
      reverseIntroText: 'Reverse intro.',
      pickupNotes: 'Forward pickup.',
      reversePickupNotes: 'Reverse pickup.',
    });
    expect(saved.introText).toBe('Forward intro.');
    expect(saved.reverseIntroText).toBe('Reverse intro.');
    expect(saved.pickupNotes).toBe('Forward pickup.');
    expect(saved.reversePickupNotes).toBe('Reverse pickup.');
  });

  it('keeps an unmentioned field untouched and clears it on explicit null', async () => {
    await updateRoute(routeId, { introText: 'Kept.' });
    const afterOtherEdit = await updateRoute(routeId, { pickupNotes: 'New.' });
    expect(afterOtherEdit.introText).toBe('Kept.');

    const cleared = await updateRoute(routeId, { introText: null });
    expect(cleared.introText).toBeNull();
  });

  it('refuses a dispatcher and a driver session, writing nothing', async () => {
    // Fails closed (CLAUDE.md): the refusal is asserted AND the stored row
    // is re-read, so a partial write cannot hide behind a thrown error.
    await expect(updateRouteAs('dispatcher', routeId, { introText: 'nope' })).rejects.toThrow();
    await expect(updateRouteAs('driver', routeId, { introText: 'nope' })).rejects.toThrow();

    const stored = await readRoute(routeId);
    expect(stored.introText).not.toBe('nope');
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `pnpm --filter @rg/server test -- transfer-route-content-fields`
Expected: FAIL — the input's `.strict()` rejects the unknown keys.

- [ ] **Step 3: Add the columns**

In `server/src/db/schema.ts`, immediately after `exclusionsText`:

```ts
    /**
     * Route-page body copy, PER DIRECTION (2026-12-10, route-links batch).
     * One `transfer_routes` row serves two pages — `matchRouteDirection`
     * swaps pickup and drop-off — and the facts genuinely differ: the
     * forward page's pickup is an airport arrivals hall, the reverse page's
     * is a hotel. A single shared column would publish the wrong one on the
     * reverse page, which is an invented fact, not a simplification.
     *
     * `pageTitle`/`reversePageTitle` are COMPUTED (`transferRouteTitle()`),
     * so this is the first forward/reverse pair in STORAGE — there was no
     * precedent to follow.
     *
     * All four nullable with no default: null means "nothing written yet",
     * and the route page renders nothing at all rather than placeholder
     * copy on a live page.
     */
    introText: text('intro_text'),
    reverseIntroText: text('reverse_intro_text'),
    pickupNotes: text('pickup_notes'),
    reversePickupNotes: text('reverse_pickup_notes'),
```

- [ ] **Step 4: Generate the migration and read every line of it**

Run: `pnpm --filter @rg/server db:generate`

Then open the generated `server/src/db/migrations/0031_*.sql`. It must contain **exactly four** statements of the form:

```sql
ALTER TABLE `transfer_routes` ADD `intro_text` text;
```

and nothing else — no `DROP`, no `MODIFY`, no change to any existing column, no other table. **If it contains anything else, stop and report rather than applying it.**

- [ ] **Step 5: Apply locally**

Run: `pnpm --filter @rg/server db:migrate`
Expected: the name preflight passes against `rg_travel` and four columns are added.

- [ ] **Step 6: Thread the fields through**

`shared/src/transfers-admin.ts`, beside `inclusionsText` in the route input object:

```ts
    introText: z.string().trim().max(5000).nullable(),
    reverseIntroText: z.string().trim().max(5000).nullable(),
    pickupNotes: z.string().trim().max(5000).nullable(),
    reversePickupNotes: z.string().trim().max(5000).nullable(),
```

and the same four as `string | null` on `TransferRouteAdminRow`.

`server/src/services/transfers/upsert-route.ts`, in the patch merge — following the existing `inclusionsText` line's `!== undefined` shape exactly, because `undefined` means "not mentioned, keep stored" and an explicit `null` means "clear":

```ts
    introText: patch.introText !== undefined ? patch.introText : stored.introText,
    reverseIntroText:
      patch.reverseIntroText !== undefined ? patch.reverseIntroText : stored.reverseIntroText,
    pickupNotes: patch.pickupNotes !== undefined ? patch.pickupNotes : stored.pickupNotes,
    reversePickupNotes:
      patch.reversePickupNotes !== undefined ? patch.reversePickupNotes : stored.reversePickupNotes,
```

and in the create path: `introText: params.introText,` plus the other three.

`server/src/routers/admin/transfer-routes.ts` — add all four to all three sites (the `list` select ~122, the row map ~203, the detail select ~303), copying the `inclusionsText` line in each.

`server/src/db/seed.ts` ~598 — add the four as explicit `null`. **No seed content:** CLAUDE.md forbids putting this content in seeds; the owner pastes it in the admin (Task 6).

- [ ] **Step 7: Run the test and verify it passes**

Run: `pnpm --filter @rg/server test -- transfer-route-content-fields`
Expected: PASS, all three cases.

- [ ] **Step 8: Prove the test can fail**

Change the patch merge's `patch.introText !== undefined ? … : stored.introText` to `patch.introText ?? null`. The "keeps an unmentioned field untouched" test must go red. Restore. Then widen the mutation's `adminProcedure` area to one a dispatcher holds — the role test must go red. Restore.

- [ ] **Step 9: Commit**

```bash
git add server/src/db/schema.ts server/src/db/migrations shared/src/transfers-admin.ts server/src/services/transfers/upsert-route.ts server/src/routers/admin/transfer-routes.ts server/src/db/seed.ts server/src/__tests__/transfer-route-content-fields.test.ts
git commit -m "feat(server,shared): per-direction intro and pickup notes on transfer routes"
```

---

### Task 4: Admin → Transfer routes form fields

**Files:**

- Modify: `client/src/pages/admin/AdminTransferRoutesPage.tsx` (~181–194, ~218–227, ~233–248, ~287–292, ~461–462)
- Test: `client/src/__tests__/admin-transfer-routes-page.test.tsx`

**Interfaces:**

- Consumes: `TransferRouteAdminRow.introText | reverseIntroText | pickupNotes | reversePickupNotes` from Task 3.
- Produces: nothing other tasks consume.

- [ ] **Step 1: Write the failing test**

Append to `client/src/__tests__/admin-transfer-routes-page.test.tsx`, using that file's existing render helper, route fixture and submitted-payload reader (find them by reading the top of the file; do not invent new ones):

```tsx
it('shows the four content textareas, prefilled, and submits them', async () => {
  const user = userEvent.setup();
  renderPage({ route: { ...ROUTE_FIXTURE, introText: 'Stored intro.', pickupNotes: null } });

  const intro = await screen.findByLabelText(/^Intro \(forward direction\)$/i);
  expect(intro).toHaveValue('Stored intro.');
  expect(await screen.findByLabelText(/^Pickup notes \(forward direction\)$/i)).toHaveValue('');
  await screen.findByLabelText(/^Intro \(reverse direction\)$/i);
  await screen.findByLabelText(/^Pickup notes \(reverse direction\)$/i);

  await user.clear(intro);
  await user.type(intro, 'Edited intro.');
  await user.click(screen.getByRole('button', { name: /save/i }));

  // An empty textarea submits null, not '' — the column means "nothing
  // written", and the route page renders nothing for it.
  expect(lastUpdatePatch()).toMatchObject({ introText: 'Edited intro.', pickupNotes: null });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `pnpm --filter @rg/client test -- admin-transfer-routes-page`
Expected: FAIL — no element labelled "Intro (forward direction)".

- [ ] **Step 3: Add the fields — five edit points**

1. `TRANSFER_ROUTE_FIELD_NAMES`: add `'introText'`, `'reverseIntroText'`, `'pickupNotes'`, `'reversePickupNotes'`.

2. `scalarFields()`, after the `exclusionsText` entry:

```ts
    {
      name: 'introText',
      label: 'Intro (forward direction)',
      type: 'textarea',
      hint: 'One or two paragraphs at the top of this route page. Leave blank to show nothing.',
    },
    {
      name: 'pickupNotes',
      label: 'Pickup notes (forward direction)',
      type: 'textarea',
      hint: 'Where and how the pickup happens in this direction. Leave blank to show nothing.',
    },
    {
      name: 'reverseIntroText',
      label: 'Intro (reverse direction)',
      type: 'textarea',
      hint: 'Shown on the return page. That is a different page — do not repeat the forward copy.',
    },
    {
      name: 'reversePickupNotes',
      label: 'Pickup notes (reverse direction)',
      type: 'textarea',
      hint: 'The return trip picks up somewhere else — describe that, not the forward pickup.',
    },
```

3. `scalarValuesFromRoute()`: `''` for all four in the new-route branch; `route.introText ?? ''` (and the other three) in the stored branch.

4. `formFieldFor`'s `SCALAR` set: add the four names, so a Zod issue lands beside its own field instead of in a banner.

5. The submit payload (~461), following the existing `inclusionsText` line exactly:

```ts
      introText: value('introText') === '' ? null : value('introText'),
      reverseIntroText: value('reverseIntroText') === '' ? null : value('reverseIntroText'),
      pickupNotes: value('pickupNotes') === '' ? null : value('pickupNotes'),
      reversePickupNotes:
        value('reversePickupNotes') === '' ? null : value('reversePickupNotes'),
```

**No new buttons.** The form's existing `FormActions` Save is already this region's one primary; a second primary pill would break the one-primary-per-region rule.

- [ ] **Step 4: Run the test and verify it passes**

Run: `pnpm --filter @rg/client test -- admin-transfer-routes-page`
Expected: PASS, including every pre-existing case in the file.

- [ ] **Step 5: Prove the test can fail**

Drop `'introText'` from `formFieldFor`'s SCALAR set **and** remove `introText` from the submit mapping. The `toMatchObject` assertion must go red. Restore and re-run green.

- [ ] **Step 6: Check 360px**

`pnpm dev`, sign in as owner, open `/admin/transfer-routes` and edit a route at a 360px viewport. Confirm each textarea is full width with no horizontal scroll, labels are associated (clicking a label focuses its textarea), and the Save pill is 44px.

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/admin/AdminTransferRoutesPage.tsx client/src/__tests__/admin-transfer-routes-page.test.tsx
git commit -m "feat(client): admin fields for route intro and pickup notes"
```

---

### Task 5: Public payload and route page rendering

**Files:**

- Modify: `server/src/routers/public/transfers.ts` (`list` select ~93, row map ~230)
- Modify: `shared/src/transfers.ts` (`TransferRoutePublicRow` ~193)
- Modify: `client/src/pages/public/TransferRoutePage.tsx`
- Test: `client/src/__tests__/transfer-route-page.test.tsx`

**Interfaces:**

- Produces, on `TransferRoutePublicRow`, all four fields — the same both-directions-on-the-wire convention `pageTitle` / `reversePageTitle` already uses:

```ts
introText: string | null;
reverseIntroText: string | null;
pickupNotes: string | null;
reversePickupNotes: string | null;
```

The page selects per direction in `matchRouteDirection`. **Do not resolve direction server-side:** `transferRoutes.list` returns each route **once**, forward-shaped, and both directions' pages read the same row.

- Produces, on the page's own `RouteDirectionView`: `introText: string | null` and `pickupNotesText: string | null` — deliberately renamed **after** direction resolution, so a direction-specific value can never be read from the wrong field further down the component.

- [ ] **Step 1: Write the failing test**

Add to `client/src/__tests__/transfer-route-page.test.tsx`, using its existing render helper and fixture:

```tsx
it('renders intro and pickup notes for the FORWARD direction when set', async () => {
  mockTrpc({
    'transferRoutes.list': [
      {
        ...ROUTE_FIXTURE,
        introText: 'Forward intro copy.',
        pickupNotes: 'Forward pickup copy.',
        reverseIntroText: 'Reverse intro copy.',
        reversePickupNotes: 'Reverse pickup copy.',
      },
    ],
  });
  renderRoutePage(ROUTE_FIXTURE.slug);

  expect(await screen.findByText('Forward intro copy.')).toBeInTheDocument();
  expect(screen.getByText('Forward pickup copy.')).toBeInTheDocument();
  // The other direction's copy must never appear on this page.
  expect(screen.queryByText('Reverse intro copy.')).not.toBeInTheDocument();
  expect(screen.queryByText('Reverse pickup copy.')).not.toBeInTheDocument();
});

it('renders the REVERSE copy on the reverse slug', async () => {
  mockTrpc({
    'transferRoutes.list': [
      {
        ...ROUTE_FIXTURE,
        reverseEnabled: true,
        introText: 'Forward intro copy.',
        reverseIntroText: 'Reverse intro copy.',
        reversePickupNotes: 'Reverse pickup copy.',
      },
    ],
  });
  renderRoutePage(reverseTransferRouteSlug(ROUTE_FIXTURE.slug));

  expect(await screen.findByText('Reverse intro copy.')).toBeInTheDocument();
  expect(screen.getByText('Reverse pickup copy.')).toBeInTheDocument();
  expect(screen.queryByText('Forward intro copy.')).not.toBeInTheDocument();
});

it('renders no intro or pickup-notes section at all when both are null', async () => {
  mockTrpc({
    'transferRoutes.list': [
      {
        ...ROUTE_FIXTURE,
        introText: null,
        pickupNotes: null,
        reverseIntroText: null,
        reversePickupNotes: null,
      },
    ],
  });
  renderRoutePage(ROUTE_FIXTURE.slug);

  // The H1 proves the page really rendered, so this is not vacuous.
  await screen.findByRole('heading', { level: 1 });
  expect(screen.queryByTestId('route-intro')).not.toBeInTheDocument();
  expect(screen.queryByTestId('route-pickup-notes')).not.toBeInTheDocument();
  // And no placeholder copy leaked onto a live page.
  expect(screen.queryByText(/coming soon|to be confirmed|lorem/i)).not.toBeInTheDocument();
});
```

Add the four new keys to `ROUTE_FIXTURE` (wherever it lives — this file or `helpers/fixtures.ts`) so every pre-existing test in the file still type-checks.

- [ ] **Step 2: Run the test and verify it fails**

Run: `pnpm --filter @rg/client test -- transfer-route-page`
Expected: FAIL — "Forward intro copy." is not in the document.

- [ ] **Step 3: Thread the server side**

`server/src/routers/public/transfers.ts`: add the four columns to the `list` select beside `inclusionsText`, and to the row map. `shared/src/transfers.ts`: add the four to `TransferRoutePublicRow` with a comment saying the page picks per direction, the same way `reversePageTitle` is documented.

- [ ] **Step 4: Render it**

In `TransferRoutePage.tsx`, extend `RouteDirectionView`:

```ts
/** THIS direction's own body copy — never the other direction's. */
introText: string | null;
pickupNotesText: string | null;
```

In `matchRouteDirection`, forward branch: `introText: forward.introText, pickupNotesText: forward.pickupNotes`. Reverse branch: `introText: reverse.reverseIntroText, pickupNotesText: reverse.reversePickupNotes`. Destructure both out beside `otherSlug`.

Render the intro immediately after the duration / free-cancellation `<p>`:

```tsx
{
  introText && (
    <section
      data-testid="route-intro"
      className="text-brand-ink mt-6 whitespace-pre-line text-base leading-relaxed"
    >
      {introText}
    </section>
  );
}
```

And put the admin's pickup notes above the existing place-type guidance, replacing that block's opening so admin copy comes first:

```tsx
{
  (pickupNotesText || pickupNote || dropoffNote) && (
    <section className="mt-4 space-y-2 text-sm">
      {pickupNotesText && (
        <div data-testid="route-pickup-notes" className="text-brand-ink whitespace-pre-line">
          {pickupNotesText}
        </div>
      )}
      {pickupNote && <p className="text-muted-foreground">{pickupNote}</p>}
      {dropoffNote && <p className="text-muted-foreground">{dropoffNote}</p>}
    </section>
  );
}
```

`whitespace-pre-line` is how `inclusionsText` already renders, so the owner's paragraph breaks survive a paste. No placeholder copy in either branch: null renders nothing.

- [ ] **Step 5: Run the test and verify it passes**

Run: `pnpm --filter @rg/client test -- transfer-route-page`
Expected: PASS, the three new cases plus every pre-existing one.

- [ ] **Step 6: Prove the test can fail**

Change the reverse branch to `introText: reverse.introText`. The "renders the REVERSE copy" test must go red on its `queryByText('Forward intro copy.')` line. Restore. Then change `{introText && (` to `{(` — the "renders no intro at all" test must go red. Restore.

- [ ] **Step 7: Check 360px**

`pnpm dev`, paste intro text via the admin, open that route page at 360px. Confirm readable line length, no horizontal scroll, and that the intro sits above the gallery without pushing the price cards off screen.

- [ ] **Step 8: Commit**

```bash
git add server/src/routers/public/transfers.ts shared/src/transfers.ts client/src/pages/public/TransferRoutePage.tsx client/src/__tests__
git commit -m "feat(client,server): route pages render admin intro and pickup notes"
```

---

### Task 6: Content drafts — files only, no DB writes

**Files to create:**

- `docs/content/drafts/routes/mactan-airport-to-cebu-city.md`
- `docs/content/drafts/routes/mactan-airport-to-hagnaya-port.md`
- `docs/content/drafts/routes/mactan-airport-to-moalboal.md`
- `docs/content/drafts/routes/cebu-pier-1-to-moalboal.md`
- `docs/content/drafts/routes/mactan-airport-to-oslob.md`
- `docs/content/drafts/routes/badian.md`
- `docs/content/drafts/routes/balamban.md`
- `docs/content/ADMIN_PASTE.md`

One file per route **row** (7 files), each holding **both** directions' copy — so it maps 1:1 to the four admin textareas. Uniqueness is judged **per page**, so write **13 distinct bodies**: 6 reversible rows × 2, plus `balamban` × 1.

- [ ] **Step 1: Write the seven draft files**

Each one in this shape:

```markdown
# Mactan-Cebu International Airport ⇄ Cebu City

Route row: `mactan-airport-to-cebu-city` · reverse enabled: yes
Facts used: 45 minutes · Van ₱2,500 (12 seats) · SUV ₱2,000 (4 seats) · priced per vehicle ·
free cancellation up to 24 hours before pickup.

## Forward — /transfers/mactan-airport-to-cebu-city

### Intro (forward direction) — 120–200 words

…

### Pickup notes (forward direction)

…

## Reverse — /transfers/cebu-city-to-mactan-airport

### Intro (reverse direction) — 120–200 words

…

### Pickup notes (reverse direction)

…
```

**Rules for every word written:**

- Facts come **only** from this plan's "Production facts" table: duration, the two vehicle prices, seat counts, per-vehicle pricing, the 24-hour free-cancellation window, and the two routes whose inclusions read "Fuel / Toll Fee". That is the complete list.
- Anything else carries an inline `[CONFIRM]`, e.g. "Your driver waits in the arrivals hall [CONFIRM: exact meeting point]". No meeting points, name signs, waiting allowances, child seats, luggage limits, ferry times, Wi-Fi, bottled water or toll specifics without one.
- **No competitor copy.** Klook, Booking.com, Suntransfers, Daytrip, KKday and arrivecebu.com are off limits as sources and as phrasing.
- **No fabricated social proof.** No ratings, no "booked X times", no guest counts.
- Each of the 13 bodies is **substantively different** — different opening, different structure, different emphasis. Two bodies that differ only by swapped place names defeat the entire purpose of the task.
- Brand is **TravelSugbo** in customer copy; **R&G Travel & Tours** only where something is regulatory, legal or financial.
- 120–200 words per intro. Pickup notes are shorter — two to four sentences.

- [ ] **Step 2: Check the word counts**

Count each intro and confirm it lands in the 120–200 band. A 90-word intro is thin content with extra steps; a 400-word one will not get pasted.

- [ ] **Step 3: Write `docs/content/ADMIN_PASTE.md`**

A table the owner works down in order, one row per paste — **26 rows** (7 routes × 4 fields, minus the two reverse fields for `balamban`, which has `reverse_enabled = false`):

```markdown
# Admin paste sheet — route intros and pickup notes

Every row below is one textarea in **Admin → Transfer routes → [route] → Edit**.
Nothing here is in the database yet: this file is the source, the admin screen is the destination.

`[CONFIRM]` means **do not publish that sentence until the fact is checked** — delete it, or
replace it with what is actually true.

| #   | Admin screen            | Route                      | Field label                      | Draft file and section                                           |
| --- | ----------------------- | -------------------------- | -------------------------------- | ---------------------------------------------------------------- |
| 1   | Admin → Transfer routes | Mactan Airport → Cebu City | Intro (forward direction)        | `drafts/routes/mactan-airport-to-cebu-city.md` § Forward / Intro |
| 2   | Admin → Transfer routes | Mactan Airport → Cebu City | Pickup notes (forward direction) | same file § Forward / Pickup notes                               |
| 3   | Admin → Transfer routes | Mactan Airport → Cebu City | Intro (reverse direction)        | same file § Reverse / Intro                                      |
| 4   | Admin → Transfer routes | Mactan Airport → Cebu City | Pickup notes (reverse direction) | same file § Reverse / Pickup notes                               |
```

…continuing through all 26.

- [ ] **Step 4: Verify no fabricated fact slipped in**

```bash
grep -rniE "klook|booking\.com|suntransfers|daytrip|kkday|arrivecebu" docs/content/
grep -rniE "[0-9]+ (star|review|guest|traveller|traveler)s?|rated|most popular|best in cebu" docs/content/
```

Expected: no output from either. Then re-read each file against the production facts table and confirm every number that appears is in it.

- [ ] **Step 5: Commit**

```bash
git add docs/content
git commit -m "docs: route intro and pickup-note drafts plus admin paste sheet"
```

---

### Task 7: Crawlable-link tests and the standing guards

**Files:**

- Create: `client/src/__tests__/home-route-links.test.tsx`
- Run, change nothing: `server/src/__tests__/sitemap-robots.test.ts`, `client/src/__tests__/no-red.test.ts`, `client/src/__tests__/contrast.test.ts`

- [ ] **Step 1: Write the home-page crawlable-link test**

```tsx
/**
 * The home page's "Popular transfers" cards must link to the ROUTE PAGE,
 * with Book as a separate control (Task 9, SEO fixes, 2026-11-24).
 *
 * REGRESSION GUARD, not new behaviour: this passed the day it was written.
 * It exists because the card title's href is the only home-page entry into
 * /transfers/:slug, and a future "make the whole card tap to Book" change
 * would silently remove it.
 */
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import PopularTransfers from '@/components/home/PopularTransfers';
import { TrpcProviders } from '@/lib/trpc';
import { TRANSFER_HOME_CARDS_FIXTURE } from './helpers/fixtures';
import { mockTrpc } from './helpers/mock-trpc';

describe('home page route links', () => {
  it('gives every featured route a crawlable route-page anchor and a separate Book link', async () => {
    mockTrpc({ 'transferRoutes.featured': TRANSFER_HOME_CARDS_FIXTURE });
    render(
      <TrpcProviders>
        <MemoryRouter>
          <PopularTransfers />
        </MemoryRouter>
      </TrpcProviders>,
    );

    const heading = await screen.findByRole('heading', { name: /private transfers across cebu/i });
    const section = heading.closest('section') as HTMLElement;
    const cards = within(section).getAllByRole('listitem');
    expect(cards).toHaveLength(TRANSFER_HOME_CARDS_FIXTURE.length);

    for (const [i, card] of cards.entries()) {
      const route = TRANSFER_HOME_CARDS_FIXTURE[i]!;
      const hrefs = within(card as HTMLElement)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href'));

      // The route page, as a real href.
      expect(hrefs).toContain(`/transfers/${route.slug}`);
      // And booking is still one tap, on its own control.
      expect(hrefs.some((h) => h?.startsWith('/transfer?'))).toBe(true);
    }
  });
});
```

- [ ] **Step 2: Run it and expect PASS — it guards existing behaviour**

Run: `pnpm --filter @rg/client test -- home-route-links`
Expected: PASS immediately. **This is not evidence that this batch fixed anything** — say so in the final report.

- [ ] **Step 3: Prove it can fail**

In `PopularTransfers.tsx`, change the card title's `to={`/transfers/${route.slug}`}` to the booking URL. Re-run — the `toContain` assertion must go red. Restore and re-run green.

- [ ] **Step 4: Run the standing SEO guards unchanged**

Run: `pnpm --filter @rg/server test -- sitemap-robots`
Expected: PASS, including "lists no URL that says noindex". **Change nothing in that file.** If it goes red, Task 2 touched a resolver's `robots` or `status` and that is a bug in Task 2, not a stale test. Never "fix" the sitemap by filtering on `content_unverified` — that would empty it and prove nothing.

- [ ] **Step 5: Run the red and contrast guards**

Run: `pnpm --filter @rg/client test -- no-red` then `pnpm --filter @rg/client test -- contrast`
Expected: PASS. The new footer column uses `text-brand-gold-300` on `bg-brand-blue-950`, matching its three siblings.

- [ ] **Step 6: Check 360px across all three touched surfaces**

`pnpm dev`, then at a 360px viewport check `/` (footer columns stack, every route link ≥44px), a `/transfers/:slug` page (intro readable, no horizontal scroll), and `/admin/transfer-routes`'s edit form (four textareas full width). Confirm `document.body.scrollWidth <= window.innerWidth` on each.

- [ ] **Step 7: Commit**

```bash
git add client/src/__tests__/home-route-links.test.tsx
git commit -m "test(client): guard the home page's crawlable route-page links"
```

---

### Task 8: Reviewer subagent, then the five checks

- [ ] **Step 1: Dispatch a fresh reviewer that has seen none of the implementation reasoning**

It checks: CLAUDE.md compliance (ports, no red, admin button variants, one primary per region, money untouched, the SEO resolver/renderer split, the sitemap rule, both noindex gates, role matrix untouched); the DO NOT list; that every route link is a real crawlable `<a href>`; that the Book button still reaches the booking flow with the right query params; that no draft states an unverifiable fact without `[CONFIRM]`; that migration `0031` is additive only (four `ADD COLUMN`, nothing else); 360px; and that each new test was proven able to fail.

- [ ] **Step 2: Fix what it finds, then re-review once**

- [ ] **Step 3: Run all five checks, in this order**

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm format:check
ALLOW_PLACEHOLDER_BUILD=1 pnpm build
```

Never report done on an unrun command. If `format:check` fails, run `pnpm format` and commit the sweep **on its own**.

- [ ] **Step 4: Merge to main locally, fast-forward. Do not push.**

- [ ] **Step 5: Report**

- Commits as `hash - short label`
- **REMINDER: migration `0031` must be applied on the server database before deploy** — `pnpm --filter @rg/server db:migrate`
- The 26-row admin paste sheet, in order
- Unrelated bugs found — list them, do not fix them, wait

---

## Self-review

**Spec coverage.** 1A → `2026-12-10-route-links-1A-findings.md`. 1B → this document. 2A → Task 1 (the footer, the only missing piece) + Task 2 (the measured root cause) + Task 7 (verifies the three already-built pieces). 2B → Tasks 3, 4 and 5, each with its own save / render / hidden-when-empty / role-fails-closed tests. 2C → Task 6. 2D → Task 7. Reviewer → Task 8 Steps 1–2. Finish and report → Task 8 Steps 3–5.

**Placeholder scan.** None. Every code step carries real code. The three places that say "reuse the existing helper" name the file to read and the `grep` that finds it, because inventing a parallel test harness is the larger error.

**Type consistency.** `introText` / `reverseIntroText` / `pickupNotes` / `reversePickupNotes` are spelled identically in the schema, the shared admin input, `TransferRouteAdminRow`, `TransferRoutePublicRow`, `upsert-route.ts`, both routers, the admin form and the seed. The route page deliberately renames to `introText` / `pickupNotesText` **after** direction resolution — declared in Task 5's Interfaces block — so a direction-specific value cannot be read from the wrong field downstream. `PageMeta.bodyLinks` is `{ href: string; label: string }[]`, required, in `types.ts`, `resolvers.ts`, `render.ts` and the test.

**Known residues, deliberately not closed here.**

- Nothing sets `document.title` on client-side navigation inside the app surfaces — a pre-existing gap, untouched.
- The route page keeps the hardcoded `pickupGuidance()` / `dropoffGuidance()` copy **below** the admin notes rather than deleting it, so a route with no notes written yet is not left blank.
- Five of the seven production routes have no inclusions text and none has an uploaded photo. That is admin work, not code.
