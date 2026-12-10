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
import { ConsentProvider } from '@/lib/consent/ConsentContext';
import { TrpcProviders } from '@/lib/trpc';
import { TRANSFER_ROUTES_FIXTURE } from './helpers/fixtures';
import { mockTrpc } from './helpers/mock-trpc';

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
