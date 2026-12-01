import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PublicLayout from '@/components/layout/PublicLayout';
import SiteHeader from '@/components/layout/SiteHeader';
import { CONSENT_STORAGE_KEY } from '@/lib/consent/types';
import { phoneViberLink, phoneWhatsappLink, SITE } from '@/lib/site';
import { TrpcProviders } from '@/lib/trpc';
import { SETTINGS_FIXTURE } from './helpers/fixtures';
import { mockTrpc } from './helpers/mock-trpc';

const cssPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'index.css');
const css = readFileSync(cssPath, 'utf8');

// PublicLayout now mounts AnnouncementBar (task 3.1), which calls
// trpc.settings.get.useQuery() — every render here needs the provider and a
// mock. SETTINGS_FIXTURE.announcement is null, so the bar renders nothing
// and every assertion below is unaffected; announcement.test.tsx covers the
// bar's own behaviour with a non-null announcement.
beforeEach(() => {
  mockTrpc({ 'settings.get': SETTINGS_FIXTURE });
});

function renderLayout() {
  return render(
    <TrpcProviders>
      <MemoryRouter>
        <PublicLayout />
      </MemoryRouter>
    </TrpcProviders>,
  );
}

describe('PublicLayout', () => {
  it('renders a banner, a contentinfo footer, and a main region', () => {
    renderLayout();
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
  });

  it('shows DOT, DTI, and BIR permit lines in the footer once an admin has published them', async () => {
    // Owner decision 2026-11-26 (Task 1A/1C): the footer no longer carries a
    // fixed three-slot permit block — `settings.permits` is an admin-managed
    // list, already resolved to shown items with a real number. The seed
    // default is every builtin hidden (SETTINGS_FIXTURE.permits is []), so
    // this test publishes all three to prove they render once they are.
    mockTrpc({
      'settings.get': {
        ...SETTINGS_FIXTURE,
        permits: [
          { key: 'dot', label: 'DOT Accreditation No.', number: 'DOT-2026-001' },
          { key: 'dti', label: 'DTI Registration No.', number: 'DTI-2026-002' },
          { key: 'bir', label: 'BIR TIN', number: 'BIR-2026-003' },
        ],
      },
    });
    renderLayout();
    const footer = screen.getByRole('contentinfo');
    await within(footer).findAllByText(/DOT/);
    expect(footer).toHaveTextContent(/DOT/);
    expect(footer).toHaveTextContent(/DTI/);
    expect(footer).toHaveTextContent(/BIR/);
  });

  it('lists accepted payment methods in the footer', async () => {
    renderLayout();
    const footer = screen.getByRole('contentinfo');
    // SiteFooter now reads these from settings.get (task 3.4) rather than
    // the static SITE.paymentMethods array, so the chips arrive a tick
    // after the initial render — findByText waits for that resolution.
    for (const method of ['GCash', 'Maya', 'GrabPay', 'QR Ph']) {
      expect(await within(footer).findByText(method)).toBeInTheDocument();
    }
  });

  it('renders a WhatsApp link with an accessible name (the desktop floating bubble and/or the mobile bottom bar — both are mounted at once; CSS, not conditional rendering, picks one per breakpoint)', () => {
    renderLayout();
    const links = screen.getAllByRole('link', { name: /whatsapp/i });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute('href', expect.stringContaining('wa.me'));
    }
  });

  it('exposes a skip link to the main content', () => {
    renderLayout();
    expect(screen.getByRole('link', { name: /skip to (main )?content/i })).toBeInTheDocument();
  });

  /**
   * Fix round 1, F2 / BUG-078: the mobile sticky bar in FloatingWhatsApp is
   * `position: fixed` and reserves no layout space of its own, so without
   * this padding nothing guarantees the last element of whatever page is
   * rendered inside <main> can ever be scrolled clear of it. jsdom has no
   * real layout engine, so this only proves the class is present — it is
   * not, and cannot be, a measurement of actual on-screen clearance (see
   * BUG-074's standing screenshot gap). Geometric non-overlap is reasoned
   * about in the task report, not measured here.
   *
   * BUG-079 (spec task 2.10B): the flat `pb-32` reservation above was
   * replaced by `.pb-mobile-bar-safe` (index.css), which adds
   * `env(safe-area-inset-bottom)` on top of the same 8rem so a notched
   * phone's home-indicator inset doesn't eat into the reserved space.
   * jsdom cannot compute `env()`, so — same caveat as above — this proves
   * the class is wired up and reads the real rule text out of index.css;
   * it is not a measurement of actual on-screen clearance on a real
   * device.
   */
  it("reserves mobile-only bottom padding on <main> for the sticky bar's height, with nothing added on desktop", () => {
    // Task 2D: this reservation is for FloatingWhatsApp's bar specifically, which only shows
    // once the cookie consent banner is no longer undecided (see PublicLayout.tsx's MainContent)
    // — seeded here so this test still exercises that original scenario, not the banner's own
    // (taller) reservation, which the next test covers.
    localStorage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify({ v: 1, analytics: false, marketing: false, at: new Date().toISOString() }),
    );
    renderLayout();
    const main = screen.getByRole('main');
    expect(main.className).toMatch(/\bpb-mobile-bar-safe\b/);
    expect(main.className).not.toMatch(/\bpb-32\b/);
    localStorage.clear();
  });

  it('reserves a taller bottom padding on <main> while the cookie consent banner is undecided, instead of the WhatsApp-bar one', () => {
    renderLayout();
    const main = screen.getByRole('main');
    expect(main.className).toMatch(/\bpb-48\b/);
    expect(main.className).not.toMatch(/\bpb-mobile-bar-safe\b/);
  });

  it('BUG-079: .pb-mobile-bar-safe adds the safe-area inset on top of the flat 8rem, and cancels both at md', () => {
    const rule = css.match(/\.pb-mobile-bar-safe\s*\{([^}]*)\}/);
    expect(rule, 'expected a .pb-mobile-bar-safe rule in index.css').toBeTruthy();
    expect(rule![1]).toMatch(
      /padding-bottom:\s*calc\(\s*8rem\s*\+\s*env\(safe-area-inset-bottom\)\s*\)/,
    );

    const mdBlock = css.match(
      /@media \(min-width: 768px\)\s*\{\s*\.pb-mobile-bar-safe\s*\{([^}]*)\}/,
    );
    expect(
      mdBlock,
      'expected .pb-mobile-bar-safe to be cancelled at the md breakpoint',
    ).toBeTruthy();
    expect(mdBlock![1]).toMatch(/padding-bottom:\s*0/);
  });

  /**
   * BUG-079 also requires `viewport-fit=cover` on the viewport meta tag —
   * without it, `env(safe-area-inset-*)` resolves to 0px and the rule above
   * is inert. jsdom doesn't load index.html, so this reads the file
   * directly rather than asserting on a rendered <head>.
   */
  it('BUG-079: client/index.html sets viewport-fit=cover so env(safe-area-inset-*) resolves', () => {
    const indexHtmlPath = resolve(
      dirname(fileURLToPath(import.meta.url)),
      '..',
      '..',
      'index.html',
    );
    const html = readFileSync(indexHtmlPath, 'utf8');
    const viewportMeta = html.match(/<meta\s+name="viewport"\s+content="([^"]*)"/)?.[1];
    expect(viewportMeta, 'expected a viewport meta tag').toBeTruthy();
    expect(viewportMeta).toMatch(/viewport-fit=cover/);
  });

  it('pins the mandated PlaceholderBadge copy and forbids the superseded "not real" wording', async () => {
    renderLayout();
    // PlaceholderBadge now reads settings.contentUnverified (task 3.7) via
    // its own trpc.settings.get.useQuery(), which resolves asynchronously —
    // findByRole waits for that instead of assuming an instant render.
    const badge = await screen.findByRole('status');
    expect(badge).toHaveTextContent(/client-supplied/i);
    expect(badge).toHaveTextContent(/pending verification/i);
    expect(badge).not.toHaveTextContent(
      /ratings, guest counts, prices, permits and photos are not real/i,
    );
  });
});

/**
 * `show_tours` gate (transfers-launch plan, Task T16). `SITE.nav`'s "Tours"
 * entry is rendered identically in three places — `SiteHeader.tsx`'s
 * desktop and mobile nav loops, and `SiteFooter.tsx`'s footer nav loop —
 * from the one shared `visibleNav()` helper in `lib/site.ts`. Proven here,
 * through `PublicLayout`, rather than against `SiteHeader`/`SiteFooter` in
 * isolation, because the three real render sites matter more than the
 * helper's own unit behaviour — a filter that is wired into only two of the
 * three loops is the bug this guards against.
 */
describe('nav hides "Tours" and "Packages" while show_tours is off, in all three places', () => {
  it('shows Tours in desktop nav, mobile nav, and the footer when showTours is true', async () => {
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE }); // SETTINGS_FIXTURE.showTours is true.
    renderLayout();
    const user = userEvent.setup();

    const desktopNav = screen.getByRole('navigation', { name: /^main$/i });
    expect(await within(desktopNav).findByRole('link', { name: /^tours$/i })).toBeInTheDocument();
    expect(within(desktopNav).getByRole('link', { name: /^packages$/i })).toBeInTheDocument();
    // A neighbouring entry stays present too — catches a filter that is too broad.
    expect(within(desktopNav).getByRole('link', { name: /^transfers$/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /open menu/i }));
    const mobileNav = screen.getByRole('navigation', { name: /^mobile$/i });
    expect(within(mobileNav).getByRole('link', { name: /^tours$/i })).toBeInTheDocument();
    expect(within(mobileNav).getByRole('link', { name: /^packages$/i })).toBeInTheDocument();
    expect(within(mobileNav).getByRole('link', { name: /^transfers$/i })).toBeInTheDocument();

    const footerNav = screen.getByRole('navigation', { name: /^footer$/i });
    expect(within(footerNav).getByRole('link', { name: /^tours$/i })).toBeInTheDocument();
    expect(within(footerNav).getByRole('link', { name: /^packages$/i })).toBeInTheDocument();
    expect(within(footerNav).getByRole('link', { name: /^transfers$/i })).toBeInTheDocument();
  });

  it('hides Tours from all three while leaving Transfers in all three, when showTours is false', async () => {
    mockTrpc({ 'settings.get': { ...SETTINGS_FIXTURE, showTours: false } });
    renderLayout();
    const user = userEvent.setup();

    const desktopNav = screen.getByRole('navigation', { name: /^main$/i });
    // Wait for the resolved (false) state rather than asserting on the
    // transient pre-resolution render, which also hides Tours by default.
    expect(
      await within(desktopNav).findByRole('link', { name: /^transfers$/i }),
    ).toBeInTheDocument();
    expect(within(desktopNav).queryByRole('link', { name: /^tours$/i })).toBeNull();
    expect(within(desktopNav).queryByRole('link', { name: /^packages$/i })).toBeNull();

    await user.click(screen.getByRole('button', { name: /open menu/i }));
    const mobileNav = screen.getByRole('navigation', { name: /^mobile$/i });
    expect(within(mobileNav).getByRole('link', { name: /^transfers$/i })).toBeInTheDocument();
    expect(within(mobileNav).queryByRole('link', { name: /^tours$/i })).toBeNull();
    expect(within(mobileNav).queryByRole('link', { name: /^packages$/i })).toBeNull();

    const footerNav = screen.getByRole('navigation', { name: /^footer$/i });
    expect(within(footerNav).getByRole('link', { name: /^transfers$/i })).toBeInTheDocument();
    expect(within(footerNav).queryByRole('link', { name: /^tours$/i })).toBeNull();
    expect(within(footerNav).queryByRole('link', { name: /^packages$/i })).toBeNull();
  });
});

/**
 * `hasRealReviews` gate (owner decision 2026-11-13, Task 1A — no fake social
 * proof). Same shape as the `show_tours` block just above: "Reviews" is
 * rendered identically in three places from the one shared `visibleNav()`
 * helper, so it is proven here through `PublicLayout` rather than against
 * `SiteHeader`/`SiteFooter` in isolation.
 */
describe('nav hides "Reviews" while hasRealReviews is false, in all three places', () => {
  it('shows Reviews in desktop nav, mobile nav, and the footer when hasRealReviews is true', async () => {
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE }); // SETTINGS_FIXTURE.hasRealReviews is true.
    renderLayout();
    const user = userEvent.setup();

    const desktopNav = screen.getByRole('navigation', { name: /^main$/i });
    expect(await within(desktopNav).findByRole('link', { name: /^reviews$/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /open menu/i }));
    const mobileNav = screen.getByRole('navigation', { name: /^mobile$/i });
    expect(within(mobileNav).getByRole('link', { name: /^reviews$/i })).toBeInTheDocument();

    const footerNav = screen.getByRole('navigation', { name: /^footer$/i });
    expect(within(footerNav).getByRole('link', { name: /^reviews$/i })).toBeInTheDocument();
  });

  it('hides Reviews from all three when hasRealReviews is false', async () => {
    mockTrpc({ 'settings.get': { ...SETTINGS_FIXTURE, hasRealReviews: false } });
    renderLayout();
    const user = userEvent.setup();

    const desktopNav = screen.getByRole('navigation', { name: /^main$/i });
    // Wait for the resolved (false) state rather than asserting on the
    // transient pre-resolution render, which also hides Reviews by default
    // — use a neighbouring link that stays present either way as the signal
    // that settings.get has resolved.
    expect(
      await within(desktopNav).findByRole('link', { name: /^transfers$/i }),
    ).toBeInTheDocument();
    expect(within(desktopNav).queryByRole('link', { name: /^reviews$/i })).toBeNull();

    await user.click(screen.getByRole('button', { name: /open menu/i }));
    const mobileNav = screen.getByRole('navigation', { name: /^mobile$/i });
    expect(within(mobileNav).queryByRole('link', { name: /^reviews$/i })).toBeNull();

    const footerNav = screen.getByRole('navigation', { name: /^footer$/i });
    expect(within(footerNav).queryByRole('link', { name: /^reviews$/i })).toBeNull();
  });
});

/**
 * DEMO POLISH task 1B (owner decision 1): FloatingWhatsApp's mobile sticky
 * bottom bar carries a CTA beside the WhatsApp control — "Book a tour" while
 * tours are visible — which must drop to "Book a transfer" → /transfer while
 * `show_tours` is off, exactly like the nav above. Note `SiteHeader`'s own
 * header CTA is a DIFFERENT, already-unconditional "Book a transfer" button
 * (Task T14, deliberately independent of `show_tours` — see that file's own
 * comment); these assertions count both links by name so a regression in
 * either one is caught rather than the two being confused for each other.
 *
 * Decided consent is seeded first (same as the "reserves mobile-only bottom
 * padding" test above) so the bottom bar is actually visible rather than
 * `aria-hidden` behind the still-undecided cookie banner.
 */
describe('FloatingWhatsApp mobile bottom bar CTA follows show_tours (DEMO POLISH task 1B)', () => {
  beforeEach(() => {
    localStorage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify({ v: 1, analytics: false, marketing: false, at: new Date().toISOString() }),
    );
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('shows "Book a tour" → /tours when show_tours is on, and does not also label it "Book a transfer"', async () => {
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE }); // SETTINGS_FIXTURE.showTours is true.
    renderLayout();

    const tourLinks = await screen.findAllByRole('link', { name: /^book a tour$/i });
    expect(tourLinks).toHaveLength(1);
    expect(tourLinks[0]).toHaveAttribute('href', '/tours');

    // Only the header's own, unrelated "Book a transfer" CTA — the bottom
    // bar must not also carry that label while tours are visible.
    expect(screen.getAllByRole('link', { name: /^book a transfer$/i })).toHaveLength(1);
  });

  it('shows "Book a transfer" → /transfer when show_tours is off, alongside (not instead of) the header\'s own unconditional one', async () => {
    mockTrpc({ 'settings.get': { ...SETTINGS_FIXTURE, showTours: false } });
    renderLayout();

    // Wait for the resolved (false) state rather than asserting on the
    // transient pre-resolution render, which also defaults to "off".
    await waitFor(() => {
      expect(screen.getAllByRole('link', { name: /^book a transfer$/i })).toHaveLength(2);
    });
    const transferLinks = screen.getAllByRole('link', { name: /^book a transfer$/i });
    for (const link of transferLinks) expect(link).toHaveAttribute('href', '/transfer');

    expect(screen.queryByRole('link', { name: /^book a tour$/i })).not.toBeInTheDocument();
  });
});

/**
 * The floating WhatsApp bubble (desktop) and the mobile bottom bar's own
 * WhatsApp control both hide while the hero's search form is on screen,
 * because a fixed bottom control otherwise covers the right edge of that
 * primary CTA (measured at 360px and 390px).
 *
 * jsdom implements no IntersectionObserver, so it is stubbed here. That covers
 * the wiring — selector, state, early return, cleanup — but NOT the browser's
 * own intersection computation, which is platform behaviour.
 *
 * jsdom also never computes real layout, so the `hidden md:block` /
 * `md:hidden` breakpoint classes that pick ONE of the bubble/bar per
 * viewport width have no effect here — both are present in the DOM
 * whenever `coversHeroSearch` is false. Assertions below use
 * queryAllByRole/getAllByRole rather than a single getByRole for that
 * reason.
 */
describe('FloatingWhatsApp hides behind the hero search form', () => {
  class MockIntersectionObserver {
    static instances: MockIntersectionObserver[] = [];
    callback: IntersectionObserverCallback;
    observed: Element[] = [];
    disconnected = false;

    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback;
      MockIntersectionObserver.instances.push(this);
    }
    observe(el: Element) {
      this.observed.push(el);
    }
    unobserve() {}
    disconnect() {
      this.disconnected = true;
    }
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
    emit(isIntersecting: boolean) {
      this.callback(
        [{ isIntersecting, target: this.observed[0] } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      );
    }
  }

  function addHeroSearchForm() {
    const form = document.createElement('form');
    form.setAttribute('aria-label', 'Search tours');
    document.body.appendChild(form);
    return form;
  }

  beforeEach(() => {
    MockIntersectionObserver.instances = [];
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    // Task 2D: FloatingWhatsApp also hides while the cookie consent banner is undecided (shares
    // ConsentProvider's bannerOpen). Seeded here so this describe block's assertions stay about
    // the hero-search-form behaviour they were written for, not tangled up with a fresh visitor's
    // cookie choice.
    localStorage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify({ v: 1, analytics: false, marketing: false, at: new Date().toISOString() }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.querySelectorAll('form[aria-label="Search tours"]').forEach((f) => f.remove());
    localStorage.clear();
  });

  /**
   * Both the desktop bubble and the mobile bottom bar's icon are present at
   * once in jsdom (no real CSS layout — see the describe block's own
   * comment), so this returns however many WhatsApp-named links currently
   * exist rather than assuming exactly one.
   *
   * Matched on FloatingWhatsApp's own accessible name ("Chat with us on
   * WhatsApp") rather than a bare /whatsapp/i, which would also match
   * SiteFooter's unrelated "Chat on WhatsApp" button (spec task 2.10A) —
   * that one is static chrome and never hides with the hero form, so a
   * loose match here would make this assertion fail for the wrong reason.
   */
  // "Get a fixed quote" popup (owner decision 2026-12-01): FloatingWhatsApp's
  // controls are now `<button>`s that open the popup, not `<a>`s.
  const whatsapp = () => screen.queryAllByRole('button', { name: /chat with us on whatsapp/i });

  /**
   * FloatingWhatsApp now also watches the footer (for the bottom bar's own
   * "hide near the footer" behaviour), so a second observer always exists
   * once SiteFooter is in the tree — independent of whether a hero form is
   * present. Found by what it observes rather than by array position, so
   * this doesn't depend on which effect happens to run first.
   */
  const heroObserver = (form: Element) =>
    MockIntersectionObserver.instances.find((o) => o.observed.includes(form));

  it('observes the hero search form when one is present', () => {
    const form = addHeroSearchForm();
    renderLayout();

    const observer = heroObserver(form);
    expect(observer).toBeDefined();
  });

  it('hides both WhatsApp controls while the search form is intersecting, and restores them after', () => {
    const form = addHeroSearchForm();
    renderLayout();
    const observer = heroObserver(form)!;

    // Visible to begin with — the observer has not reported yet.
    expect(whatsapp().length).toBeGreaterThan(0);

    act(() => observer.emit(true));
    expect(whatsapp()).toHaveLength(0);

    act(() => observer.emit(false));
    expect(whatsapp().length).toBeGreaterThan(0);
  });

  it('stays visible on pages with no hero search form, observing only the footer', () => {
    renderLayout();
    expect(whatsapp().length).toBeGreaterThan(0);
    // One observer — the bottom bar's footer-proximity watcher. None for the
    // hero form, since there isn't one on this page.
    expect(MockIntersectionObserver.instances).toHaveLength(1);
    expect(MockIntersectionObserver.instances[0]!.observed[0]?.tagName).toBe('FOOTER');
  });

  it('disconnects every observer (hero form and footer alike) on unmount', () => {
    addHeroSearchForm();
    const { unmount } = renderLayout();
    const observers = [...MockIntersectionObserver.instances];

    expect(observers.length).toBeGreaterThan(0);
    for (const observer of observers) expect(observer.disconnected).toBe(false);
    unmount();
    for (const observer of observers) expect(observer.disconnected).toBe(true);
  });
});

/**
 * TravelSugbo is the public trading brand; R&G Travel & Tours is the licensed
 * operator that holds the DOT/DTI/BIR registrations. These must not collapse
 * into one name — the copyright notice and the accreditation block are legal
 * attribution and belong to the operator.
 */
describe('brand vs legal operator', () => {
  it('shows the TravelSugbo brand in the footer and as the home link name', () => {
    renderLayout();
    const footer = screen.getByRole('contentinfo');
    expect(within(footer).getByRole('img', { name: SITE.name })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /TravelSugbo — home/i })).toBeInTheDocument();
  });

  it('credits the licensed operator beside the permits', () => {
    renderLayout();
    expect(screen.getByRole('contentinfo')).toHaveTextContent(/Operated by R&G Travel & Tours/);
  });

  it('attributes copyright to the operator, not the trading brand', () => {
    renderLayout();
    const copyright = screen.getByRole('contentinfo').textContent?.match(/©\s*\d{4}[^.]*\./)?.[0];
    expect(copyright).toMatch(/R&G Travel & Tours/);
    expect(copyright).not.toMatch(/TravelSugbo/);
  });

  it('never fabricates a permit number: with nothing published, no permit text or heading appears', async () => {
    // SETTINGS_FIXTURE.permits is [] (the seed default — every builtin
    // hidden). There is no fixed three-slot block to fall back to any more
    // (Task 1A/1C), so the un-fabrication guarantee is simply: nothing
    // renders under "Accreditation" when nothing has been published, and
    // the "— pending —" placeholder string this used to render no longer
    // exists anywhere.
    renderLayout();
    const footer = screen.getByRole('contentinfo');
    // Wait for the settings query to actually resolve before asserting an
    // absence, otherwise this would pass trivially pre-resolution.
    await within(footer).findByText(/Operated by R&G Travel & Tours/);
    expect(screen.queryByText('Accreditation')).not.toBeInTheDocument();
    expect(footer.textContent).not.toMatch(/— pending —/);
  });

  it('carries no stale randgtraveltours.com reference', () => {
    const { container } = renderLayout();
    expect(container.innerHTML).not.toMatch(/randgtraveltours/i);
  });
});

/**
 * Spec task 2.10A: the footer had the phone number but no WhatsApp/Viber
 * link next to it. Same assertion shape as ContactSection's own branding
 * coverage (motion.test.tsx, fix round 1 F1 / BUG-077): the coloured pill
 * carries no text node, the visible label is a sibling outside it (not
 * inside it), and the real phone number is still rendered alongside.
 */
describe('SiteFooter — WhatsApp/Viber icon buttons beside the phone number (spec task 2.10A)', () => {
  function pillFor(tone: 'whatsapp' | 'viber') {
    const pill = screen.getByRole('link', { name: new RegExp(`chat on ${tone}`, 'i') });
    return pill;
  }

  it('the WhatsApp pill carries no text node — the glyph is the only content inside it', () => {
    renderLayout();
    const pill = pillFor('whatsapp');
    expect(pill).toHaveClass('bg-whatsapp');
    expect(pill.textContent).toBe('');
  });

  it('the Viber pill carries no text node either', () => {
    renderLayout();
    const pill = pillFor('viber');
    expect(pill).toHaveClass('bg-viber');
    expect(pill.textContent).toBe('');
  });

  it('both pills expose an aria-label naming the app', () => {
    renderLayout();
    expect(pillFor('whatsapp')).toHaveAttribute('aria-label', 'Chat on WhatsApp');
    expect(pillFor('viber')).toHaveAttribute('aria-label', 'Chat on Viber');
  });

  it('the visible "WhatsApp" caption is a sibling outside the coloured pill, not inside it', () => {
    renderLayout();
    const pill = pillFor('whatsapp');
    const label = pill.nextElementSibling;
    expect(label, 'expected a sibling element after the pill').not.toBeNull();
    expect(label).toHaveTextContent('WhatsApp');
    expect(pill.contains(label)).toBe(false);
  });

  it('the visible "Viber" caption is a sibling outside the coloured pill, not inside it', () => {
    renderLayout();
    const pill = pillFor('viber');
    const label = pill.nextElementSibling;
    expect(label, 'expected a sibling element after the pill').not.toBeNull();
    expect(label).toHaveTextContent('Viber');
    expect(pill.contains(label)).toBe(false);
  });

  it('both pills use .press-brand, not the plain .press other rows here carry', () => {
    renderLayout();
    for (const pill of [pillFor('whatsapp'), pillFor('viber')]) {
      expect(pill).toHaveClass('press-brand');
      expect(pill).not.toHaveClass('press');
    }
  });

  it('reuses the shared phoneWhatsappLink()/phoneViberLink() helpers, fed by settings.contact — no new link target', async () => {
    renderLayout();
    // Both pills' numbers come from `settings.contact` now (owner spec,
    // 2026-11-28, Task 1A), so both hrefs depend on `settings.get`
    // resolving — unlike before this fix, when only the WhatsApp pill's
    // prefilled message did.
    await waitFor(() =>
      expect(pillFor('whatsapp')).toHaveAttribute(
        'href',
        phoneWhatsappLink(
          SETTINGS_FIXTURE.contact.whatsapp,
          SETTINGS_FIXTURE.whatsappMessage.general,
        ),
      ),
    );
    await waitFor(() =>
      expect(pillFor('viber')).toHaveAttribute(
        'href',
        phoneViberLink(SETTINGS_FIXTURE.contact.viber),
      ),
    );
  });

  it('keeps the visible phone number rendered — it is not replaced by the new buttons', async () => {
    renderLayout();
    await waitFor(() =>
      expect(screen.getByRole('contentinfo')).toHaveTextContent(
        SETTINGS_FIXTURE.contact.phoneDisplay!,
      ),
    );
  });
});

/**
 * Owner decision 2026-11-27 ("hide call numbers") — the owner works at sea
 * and cannot take calls/SMS. `SiteHeader`'s desktop phone link is the first
 * of several public surfaces gated on `settings.contact.showCallNumbers`.
 */
describe('SiteHeader — call number hidden (owner decision 2026-11-27)', () => {
  function renderHeader() {
    return render(
      <TrpcProviders>
        <MemoryRouter>
          <SiteHeader />
        </MemoryRouter>
      </TrpcProviders>,
    );
  }

  it('shows the tel link when showCallNumbers is true', async () => {
    mockTrpc({
      'settings.get': {
        ...SETTINGS_FIXTURE,
        contact: { ...SETTINGS_FIXTURE.contact, showCallNumbers: true },
      },
    });
    renderHeader();
    expect(
      await screen.findByRole('link', { name: SETTINGS_FIXTURE.contact.phoneDisplay! }),
    ).toHaveAttribute('href', `tel:${SETTINGS_FIXTURE.contact.phoneTel!}`);
  });

  it('replaces the tel link with a WhatsApp action when showCallNumbers is false', async () => {
    mockTrpc({
      'settings.get': {
        ...SETTINGS_FIXTURE,
        contact: { ...SETTINGS_FIXTURE.contact, showCallNumbers: false },
      },
    });
    renderHeader();
    const chat = await screen.findByRole('link', { name: 'Chat on WhatsApp' });
    expect(screen.queryByText(SETTINGS_FIXTURE.contact.phoneDisplay!)).not.toBeInTheDocument();
    expect(document.querySelector(`a[href^="tel:"]`)).toBeNull();
    expect(chat).toHaveAttribute('href', expect.stringContaining('wa.me'));
    expect(screen.getByText('WhatsApp')).toBeInTheDocument();
  });
});

/**
 * "Powered by First On Page" footer credit (public footer only).
 * Owner decision 2026-11-11: add a small, subtle credit link to the public
 * site footer only — never admin/driver/portal.
 */
describe('"Powered by First On Page" footer credit (public footer only)', () => {
  it('renders with the right href, opens in a new tab, and is not followed', async () => {
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE });
    renderLayout();
    const credit = await screen.findByRole('link', { name: /first on page/i });
    expect(credit).toHaveAttribute('href', 'https://firstonpage.com');
    expect(credit).toHaveAttribute('target', '_blank');
    expect(credit.getAttribute('rel')).toMatch(/nofollow/);
    expect(credit.getAttribute('rel')).toMatch(/noopener/);
    expect(credit.getAttribute('rel')).toMatch(/noreferrer/);
  });

  it('keeps the existing copyright and "Operated by" lines unchanged', async () => {
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE });
    renderLayout();
    expect(await screen.findByText(/operated by r&g travel & tours/i)).toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`${new Date().getFullYear()}.*r&g travel & tours`, 'i')),
    ).toBeInTheDocument();
  });
});
