/**
 * Footer "Popular routes" (2026-12-10, route-links batch). The footer is the
 * one site-wide surface that links every /transfers/:slug page, so every
 * route URL the sitemap lists is reachable from every public page.
 * Crawlable <a href> only — never onClick navigation.
 */
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import SiteFooter from '@/components/layout/SiteFooter';
import { ConsentProvider } from '@/lib/consent/ConsentContext';
import { TrpcProviders } from '@/lib/trpc';
import { SETTINGS_FIXTURE, TRANSFER_ROUTES_FIXTURE } from './helpers/fixtures';
import { mockTrpc, resetTrpcMock } from './helpers/mock-trpc';

afterEach(() => {
  resetTrpcMock();
});

function renderFooter() {
  return render(
    <TrpcProviders>
      <MemoryRouter>
        <ConsentProvider>
          <SiteFooter />
        </ConsentProvider>
      </MemoryRouter>
    </TrpcProviders>,
  );
}

describe('SiteFooter popular routes', () => {
  it('renders a crawlable anchor for every active route, forward direction only', async () => {
    mockTrpc({ 'transferRoutes.list': TRANSFER_ROUTES_FIXTURE });
    renderFooter();

    const nav = (await screen.findByRole('navigation', { name: /popular routes/i })) as HTMLElement;
    const links = within(nav).getAllByRole('link');
    const hrefs = links.map((a) => a.getAttribute('href'));

    for (const route of TRANSFER_ROUTES_FIXTURE) {
      expect(hrefs).toContain(`/transfers/${route.slug}`);
    }

    // Owner decision D3 (2026-12-10): forward routes only — never a reverse
    // link, even for TRANSFER_ROUTES_FIXTURE's own reverseEnabled:true row.
    // Every assertion above is `toContain`, which would still pass unchanged
    // if a reverse link were added back alongside the forward one; this
    // count is what actually pins "forward only". Exactly one link per
    // TRANSFER_ROUTES_FIXTURE row (regardless of reverseEnabled) plus
    // exactly one "All transfers" link — do not loosen this to
    // `toBeGreaterThanOrEqual` or similar, since the whole point is that it
    // must never go OVER this number.
    expect(links).toHaveLength(TRANSFER_ROUTES_FIXTURE.length + 1);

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
    mockTrpc({ 'transferRoutes.list': [], 'settings.get': SETTINGS_FIXTURE });
    renderFooter();

    // `settings.get` and `transferRoutes.list` ride the SAME httpBatchLink
    // batch (one request from this one mount), so waiting for text that
    // only exists once settings.get's data has landed is proof the whole
    // batch — and therefore this test's own transferRoutes.list call inside
    // it — actually settled. Static SITE copy ("Operated by …") is wrong
    // for this: it is present on first paint regardless of either query, so
    // it cannot tell "the routes query resolved to an empty list" apart
    // from "neither query has resolved yet" — exactly the vacuous case this
    // test needs to rule out. SETTINGS_FIXTURE.onlinePaymentEnabled is
    // `true`, so its own trust sentence only appears once settings.get's
    // payload is actually in.
    await screen.findByText(/payments processed securely by paymongo/i);
    expect(screen.queryByRole('navigation', { name: /popular routes/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/^Popular routes$/)).not.toBeInTheDocument();
  });
});
