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
import { reverseTransferRouteSlug } from '@rg/shared';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { getDb } from '../db/client';
import { transferPlaces, transferRoutes } from '../db/schema';
import { injectMeta } from '../seo/render';
import { absoluteUrl, resolvePage } from '../seo/resolvers';
import { collectSitemapUrls } from '../seo/sitemap';
import type { PageMeta } from '../seo/types';
import { describeWithDb } from './helpers/db';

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

  // NOTE: "gives a public route the route links" (the brief's fifth case)
  // moved below, into the fixture-backed `describeWithDb` block. `rg_travel_test`
  // ships ZERO `transfer_routes` rows by design (`db/seed.ts`'s "transfer
  // places/routes: skipped" note) — asserted here with no fixture, the
  // assertion is simply false against this project's own seeded test
  // database, not a flake. See that block's own comment.
});

// ---------------------------------------------------------------------------
// Owner decision D3: "a test that every sitemap route URL is linked from at
// least one crawlable page." Pinned here, server-side, since the footer
// (Task 1, commit 7faabea) now lists the forward routes only.
//
// `rg_travel_test` is deliberately kept at zero `transfer_routes` rows (same
// discipline as the fleet — see `db/seed.ts`'s own comment), so this block
// builds its OWN fixture route — reverseEnabled, so both a forward AND a
// derived reverse sitemap URL exist — rather than asserting over an empty
// set, which would pass vacuously and prove nothing about the real
// invariant (CLAUDE.md's "at most once ever" review-requests note is the
// same caution applied here).
// ---------------------------------------------------------------------------
describeWithDb('sitemap transfer URLs are all linked from the body (owner decision D3)', () => {
  const unique = () => `${Math.floor(Math.random() * 1e9)}_${Date.now()}`;
  const created = { placeIds: [] as number[], routeIds: [] as number[] };

  async function makePlace(name: string): Promise<number> {
    const [row] = await getDb()
      .insert(transferPlaces)
      .values({ name, nameKey: name.trim().toLowerCase() });
    created.placeIds.push(row.insertId);
    return row.insertId;
  }

  async function makeRoute(): Promise<string> {
    const slug = `body-links-fixture-${unique()}`;
    const fromPlaceId = await makePlace(`Body Links Fixture Origin ${unique()}`);
    const toPlaceId = await makePlace(`Body Links Fixture Destination ${unique()}`);
    const [row] = await getDb().insert(transferRoutes).values({
      fromPlaceId,
      toPlaceId,
      slug,
      reverseEnabled: true,
      estimatedDurationMinutes: 90,
      freeCancelHours: 24,
    });
    created.routeIds.push(row.insertId);
    return slug;
  }

  afterEach(async () => {
    const db = getDb();
    for (const id of created.routeIds.splice(0)) {
      await db.delete(transferRoutes).where(eq(transferRoutes.id, id));
    }
    for (const id of created.placeIds.splice(0)) {
      await db.delete(transferPlaces).where(eq(transferPlaces.id, id));
    }
  });

  it('gives a public route the route links (brief case 5, moved here — see file header note)', async () => {
    await makeRoute();
    const meta = await resolvePage('/');
    expect(meta.bodyLinks.some((l) => l.href.startsWith('/transfers/'))).toBe(true);
  });

  it('every /transfers/ sitemap URL (forward and reverse) is an href in the home page body links', async () => {
    const slug = await makeRoute();

    const sitemapEntries = await collectSitemapUrls();
    const sitemapTransferPaths = new Set(
      sitemapEntries
        .map((entry) => new URL(entry.loc).pathname)
        .filter((path) => path.startsWith('/transfers/')),
    );
    // Premise: the fixture really did produce both directions in the
    // sitemap, so this test cannot pass vacuously on an empty set.
    expect(sitemapTransferPaths.size).toBeGreaterThanOrEqual(2);
    expect(sitemapTransferPaths).toContain(`/transfers/${slug}`);
    expect(sitemapTransferPaths).toContain(`/transfers/${reverseTransferRouteSlug(slug)}`);

    const bodyLinks = (await resolvePage('/')).bodyLinks;
    const bodyTransferHrefs = new Set(
      bodyLinks.map((link) => link.href).filter((href) => href.startsWith('/transfers/')),
    );

    for (const path of sitemapTransferPaths) {
      expect(bodyTransferHrefs, path).toContain(path);
    }
  });

  // `absoluteUrl` is exercised above only indirectly (via collectSitemapUrls'
  // own `loc` values); this just confirms this file's own path-vs-absolute
  // comparison logic agrees with it, so a future PUBLIC_BASE_URL change
  // cannot make this test pass by accident.
  it('absoluteUrl and the sitemap agree on the transfer path shape', async () => {
    const slug = await makeRoute();
    const sitemapEntries = await collectSitemapUrls();
    const loc = sitemapEntries.find((entry) => entry.loc.includes(`/transfers/${slug}`))?.loc;
    expect(loc).toBe(absoluteUrl(`/transfers/${slug}`));
  });
});
