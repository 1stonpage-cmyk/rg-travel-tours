import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { TransferRoutePublicRow } from '@rg/shared';
import { describe, expect, it } from 'vitest';
import HeroSection from '@/components/home/HeroSection';
import TrustBar from '@/components/home/TrustBar';
import { TrpcProviders } from '@/lib/trpc';
import type { Destination } from '../../../server/src/routers/public/destinations';
import { DESTINATIONS_FIXTURE, SETTINGS_FIXTURE } from './helpers/fixtures';
import { mockTrpc, mockTrpcError } from './helpers/mock-trpc';

// Radix's Select popover only mounts once genuinely open (Presence waits on
// `context.open`, not just a click), and opening it calls pointer-capture
// and scroll APIs jsdom doesn't implement. These two no-op stubs are the
// standard, narrowly-scoped workaround — needed only for the one test below
// that must inspect the real, rendered listbox (role="listbox") rather than
// the always-mounted hidden native <select> the other tests read from.
if (typeof Element.prototype.hasPointerCapture !== 'function') {
  Element.prototype.hasPointerCapture = () => false;
}
if (typeof Element.prototype.setPointerCapture !== 'function') {
  Element.prototype.setPointerCapture = () => {};
}
if (typeof Element.prototype.releasePointerCapture !== 'function') {
  Element.prototype.releasePointerCapture = () => {};
}
if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {};
}

function renderHero() {
  return render(
    <TrpcProviders>
      <MemoryRouter>
        <HeroSection />
      </MemoryRouter>
    </TrpcProviders>,
  );
}

function renderTrustBar() {
  return render(
    <TrpcProviders>
      <TrustBar />
    </TrpcProviders>,
  );
}

const MACTAN: TransferRoutePublicRow = {
  id: 1,
  fromPlace: { id: 10, name: 'Mactan-Cebu International Airport', placeType: 'airport' },
  toPlace: { id: 11, name: 'Moalboal', placeType: 'destination' },
  // Single-direction here on purpose — these tests exercise the HERO
  // TEASER's route dropdown, not direction picking (that is RoutePicker's
  // own test file's job), and a reversible route would put two options
  // with "mactan" in their accessible name on screen at once.
  reverseEnabled: false,
  slug: 'mactan-airport-moalboal',
  estimatedDurationMinutes: 45,
  freeCancelHours: 24,
  inclusionsText: null,
  exclusionsText: null,
  introText: null,
  reverseIntroText: null,
  pickupNotes: null,
  reversePickupNotes: null,
  pricingMode: 'per_vehicle',
  minPayingPax: 1,
  pageTitle: 'Mactan-Cebu International Airport to Moalboal Private Transfer',
  reversePageTitle: null,
  images: [],
  toPlaceFallbackImage: null,
  fromPlaceFallbackImage: null,
  vehiclePrices: [
    {
      vehicleTypeId: 1,
      vehicleTypeName: 'Van',
      slug: 'van',
      oneWayPriceCentavos: 150_000,
      dayUsePriceCentavos: 400_000,
      defaultSeats: null,
    },
    {
      vehicleTypeId: 2,
      vehicleTypeName: 'SUV',
      slug: 'suv',
      oneWayPriceCentavos: 200_000,
      dayUsePriceCentavos: 500_000,
      defaultSeats: null,
    },
  ],
};

/** Echoes the current location so a test can assert what a submit actually navigated to. */
function LocationEcho() {
  const location = useLocation();
  return <p data-testid="location">{location.pathname + location.search}</p>;
}

function renderHeroWithRoutes() {
  return render(
    <TrpcProviders>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<HeroSection />} />
          <Route path="/tours" element={<LocationEcho />} />
          <Route path="/transfer" element={<LocationEcho />} />
        </Routes>
      </MemoryRouter>
    </TrpcProviders>,
  );
}

/**
 * The hidden native `<select>` Radix always renders (mirrors every
 * SelectItem as an <option>, aria-hidden, regardless of open state) — lets
 * us assert on the options without opening the popover, which needs
 * pointer-capture APIs jsdom doesn't implement. Do NOT "simplify" this to a
 * `userEvent.click` on the trigger to open the real popover and read its
 * rendered items instead — jsdom's missing `hasPointerCapture`/
 * `scrollIntoView` make that a silent dead end (the click resolves, the
 * popover never actually opens, and the assertion below it stops proving
 * anything while still reporting green).
 *
 * Scoped to `form[aria-label="Search tours"]` (Task T14): the hero now
 * renders a SECOND form, with its own `Select`s and so its own hidden
 * native `<select>`s, ahead of the tour search in DOM order. An unscoped
 * `container.querySelector` would silently grab the transfer form's
 * destination-shaped stand-in instead of the one these tests mean to read.
 */
function nativeOptionTexts(container: HTMLElement): string[] {
  const native = container.querySelector(
    'form[aria-label="Search tours"] select[aria-hidden="true"]',
  );
  if (!native) return [];
  return Array.from(native.querySelectorAll('option')).map((o) => o.textContent ?? '');
}

describe('HeroSection — settings-driven', () => {
  it('renders the headline, subtitle and eyebrow from settings', async () => {
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE, 'destinations.list': DESTINATIONS_FIXTURE });
    renderHero();

    expect(
      await screen.findByRole('heading', { level: 1, name: SETTINGS_FIXTURE.hero.headline }),
    ).toBeInTheDocument();
    expect(screen.getByText(SETTINGS_FIXTURE.hero.eyebrow)).toBeInTheDocument();
    expect(screen.getByText(SETTINGS_FIXTURE.hero.subtitle)).toBeInTheDocument();
  });

  it('fills the destination select from the API, not a constant', async () => {
    const apiOnlyDestinations: Destination[] = [
      { ...DESTINATIONS_FIXTURE[0]!, name: 'Zzyzx Cove (API-only)' },
      { ...DESTINATIONS_FIXTURE[1]!, name: 'Wherewhichever Point (API-only)' },
    ];
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE, 'destinations.list': apiOnlyDestinations });
    const { container } = renderHero();

    // Wait for the destinations query to resolve before inspecting options.
    await screen.findByRole('heading', { level: 1 });
    const options = nativeOptionTexts(container);
    expect(options).toContain('Zzyzx Cove (API-only)');
    expect(options).toContain('Wherewhichever Point (API-only)');
    // The old hardcoded placeholder list never had either name.
    expect(options).not.toContain('Oslob');
  });

  it('omits the review-count clause when ratingCount is null, but keeps the rating figure', async () => {
    expect(SETTINGS_FIXTURE.trust.ratingCount).toBeNull();
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE, 'destinations.list': DESTINATIONS_FIXTURE });
    const { container } = renderHero();

    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByText('4.9★')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/from\s+\d+\s+guest reviews/i);
    expect(container.textContent).not.toMatch(/from\s+guest reviews/i);
    expect(container.textContent).not.toMatch(/\bnull\b/i);
  });

  it('omits the whole rating item when ratingAverage is null', async () => {
    const settings = {
      ...SETTINGS_FIXTURE,
      trust: { ...SETTINGS_FIXTURE.trust, ratingAverage: null },
    };
    mockTrpc({ 'settings.get': settings, 'destinations.list': DESTINATIONS_FIXTURE });
    const { container } = renderHero();

    await screen.findByRole('heading', { level: 1 });
    expect(container.textContent).not.toMatch(/★/);
    expect(container.textContent).not.toMatch(/\bnull\b/i);
    // The other trust-line items must still render.
    expect(screen.getByText(/guests served/i)).toBeInTheDocument();
  });

  it('omits the rating badge when hasRealReviews is false, even with ratingAverage set (no fake social proof)', async () => {
    const settings = {
      ...SETTINGS_FIXTURE,
      trust: { ...SETTINGS_FIXTURE.trust, ratingAverage: 4.9 },
      hasRealReviews: false,
    };
    mockTrpc({ 'settings.get': settings, 'destinations.list': DESTINATIONS_FIXTURE });
    const { container } = renderHero();

    await screen.findByRole('heading', { level: 1 });
    expect(container.textContent).not.toMatch(/★/);
    expect(container.textContent).not.toMatch(/\bnull\b/i);
    // The other trust-line items must still render.
    expect(screen.getByText(/guests served/i)).toBeInTheDocument();
  });

  it('shows the rating badge when hasRealReviews is true and ratingAverage is set (regression)', async () => {
    const settings = {
      ...SETTINGS_FIXTURE,
      trust: { ...SETTINGS_FIXTURE.trust, ratingAverage: 4.9 },
      hasRealReviews: true,
    };
    mockTrpc({ 'settings.get': settings, 'destinations.list': DESTINATIONS_FIXTURE });
    renderHero();

    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByText('4.9★')).toBeInTheDocument();
  });

  it('omits the guests-served item when guestsServed is null', async () => {
    const settings = {
      ...SETTINGS_FIXTURE,
      trust: { ...SETTINGS_FIXTURE.trust, guestsServed: null },
      // Decision 4: publish a real DOT permit so this test's unrelated "dot
      // accredited" assertion (proving the other items still render) keeps
      // working under the new gate.
      permits: [{ key: 'dot', label: 'DOT Accreditation No.', number: 'DOT-R-IATO-12345' }],
    };
    mockTrpc({ 'settings.get': settings, 'destinations.list': DESTINATIONS_FIXTURE });
    const { container } = renderHero();

    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByText(/guests served/i)).not.toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\bnull\b/i);
    // The other trust-line items must still render.
    expect(screen.getByText('4.9★')).toBeInTheDocument();
    expect(screen.getByText(/dot accredited/i)).toBeInTheDocument();
  });

  it('keeps the search form usable, with the destination trigger present, when destinations.list fails', async () => {
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE });
    mockTrpcError('destinations.list');
    const { container } = renderHero();

    await screen.findByRole('heading', { level: 1 });
    // destinations.list settles independently of settings.get — wait for it
    // to actually reach its (error) end state before asserting the trigger
    // is enabled, otherwise this would pass trivially while the query is
    // still pending. 3000ms, matching catalog.test.tsx's error-settling
    // waits: the query client retries once (query-client.ts) with a ~1s
    // backoff before settling into isError, past the default 1000ms timeout.
    await waitFor(
      () => {
        expect(nativeOptionTexts(container)).not.toContain('Loading destinations…');
      },
      { timeout: 3000 },
    );

    const form = screen.getByRole('form', { name: /search tours/i });
    const trigger = within(form).getByRole('combobox', { name: /destination/i });
    expect(trigger).toBeInTheDocument();
    expect(trigger).not.toBeDisabled();
    expect(within(form).getByRole('button', { name: /search tours/i })).toBeInTheDocument();
  });

  it('degrades the destination dropdown to no options (never a card with a button) when destinations.list fails', async () => {
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE });
    mockTrpcError('destinations.list');
    const user = userEvent.setup();
    renderHero();

    await screen.findByRole('heading', { level: 1 });
    await user.click(screen.getByRole('combobox', { name: /destination/i }));

    const listbox = await screen.findByRole('listbox');
    // The destinations query settles (to its error) independently of, and
    // not necessarily in step with, the settings query the heading above
    // already waited on — wait out the "Loading destinations…" item before
    // asserting the final, settled shape of the dropdown. 3000ms for the
    // same retry-backoff reason as the test above.
    await waitFor(
      () => {
        expect(within(listbox).queryByText(/loading destinations/i)).not.toBeInTheDocument();
      },
      { timeout: 3000 },
    );
    // The regression this guards against: QueryBoundary's error state is a
    // <p> plus a "Try again" <button> — a control that must never land
    // inside a Radix listbox. On failure the dropdown must offer zero
    // options instead, not an error card.
    expect(within(listbox).queryByRole('button')).not.toBeInTheDocument();
    expect(within(listbox).queryAllByRole('option')).toHaveLength(0);
  });

  it('keeps the hero readable while settings are still loading: photo and search form render immediately', () => {
    mockTrpc({
      'settings.get': () => new Promise(() => {}),
      'destinations.list': DESTINATIONS_FIXTURE,
    });
    renderHero();

    // The photo renders unconditionally — no query dependency.
    const img = screen.getByAltText(/fort san pedro/i);
    expect(img).toHaveAttribute('fetchPriority', 'high');
    expect(img).toHaveAttribute('src', '/hero/hero-cebu-1920.jpg');

    // The search form renders unconditionally, fully interactive.
    const form = screen.getByRole('form', { name: /search tours/i });
    expect(within(form).getByLabelText(/destination/i)).toBeInTheDocument();
    expect(within(form).getByLabelText(/^date$/i)).toBeInTheDocument();
    expect(within(form).getByLabelText(/guests/i)).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: /search tours/i })).toBeInTheDocument();

    // The copy, which DOES depend on the query, has not rendered yet — no
    // blocking skeleton for the whole section, but no fabricated text either.
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });
});

describe('HeroSection — date picker bounds come from the server (Task 8b)', () => {
  it('sets min/max from settings.get bookingWindow, never the browser clock', async () => {
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE, 'destinations.list': DESTINATIONS_FIXTURE });
    renderHero();

    const form = await screen.findByRole('form', { name: /search tours/i });
    const dateInput = within(form).getByLabelText(/^date$/i);

    await waitFor(() => {
      expect(dateInput).toHaveAttribute('min', SETTINGS_FIXTURE.bookingWindow.earliest);
    });
    expect(dateInput).toHaveAttribute('max', SETTINGS_FIXTURE.bookingWindow.latest);

    // Proof this isn't the browser clock: the fixture's earliest date is
    // nowhere near whatever "today" is when this test runs, so a client-side
    // `new Date().toISOString().slice(0, 10)` could never have produced it.
    const today = new Date().toISOString().slice(0, 10);
    expect(dateInput.getAttribute('min')).not.toBe(today);
  });

  it('omits min/max while settings.get is still pending, rather than falling back to the browser clock', () => {
    mockTrpc({
      'settings.get': () => new Promise(() => {}),
      'destinations.list': DESTINATIONS_FIXTURE,
    });
    renderHero();

    const form = screen.getByRole('form', { name: /search tours/i });
    const dateInput = within(form).getByLabelText(/^date$/i);
    expect(dateInput).not.toHaveAttribute('min');
    expect(dateInput).not.toHaveAttribute('max');
  });

  it('also omits min/max if settings.get errors, rather than falling back to the browser clock', async () => {
    mockTrpcError('settings.get');
    mockTrpc({ 'destinations.list': DESTINATIONS_FIXTURE });
    renderHero();

    // The search form renders unconditionally either way (see the component
    // comment). Wait for the copy's own error card — proof the query has
    // actually settled into `isError`, not just caught mid-pending (the
    // previous test already covers pending; this one is the distinct error
    // code path `data` takes the exact same `undefined` route through, but
    // by a different query state). 3000ms, matching this file's own
    // destinations.list error tests: the query client retries once
    // (query-client.ts) with a ~1s backoff before settling into isError,
    // past the default 1000ms `findByRole` timeout.
    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent(
      /content could not load/i,
    );

    const form = screen.getByRole('form', { name: /search tours/i });
    const dateInput = within(form).getByLabelText(/^date$/i);
    expect(dateInput).not.toHaveAttribute('min');
    expect(dateInput).not.toHaveAttribute('max');
  });
});

describe('HeroCopySkeleton / TrustBarSkeleton — loading announced to screen readers (BUG-071)', () => {
  it('HeroCopySkeleton exposes a status region while settings.get is pending, instead of aria-hidden', () => {
    mockTrpc({
      'settings.get': () => new Promise(() => {}),
      'destinations.list': DESTINATIONS_FIXTURE,
    });
    renderHero();

    expect(screen.getByRole('status', { name: /loading/i })).toBeInTheDocument();
  });

  it('TrustBarSkeleton exposes a status region while settings.get is pending, instead of only aria-hidden bars', () => {
    mockTrpc({ 'settings.get': () => new Promise(() => {}) });
    renderTrustBar();

    expect(screen.getByRole('status', { name: /loading/i })).toBeInTheDocument();
  });
});

describe('TrustBar — settings-driven', () => {
  it('renders all four trust items from settings', async () => {
    // Decision 4: the badge needs a published DOT permit too —
    // SETTINGS_FIXTURE's own `permits` is `[]` (today's seed reality, every
    // builtin hidden), so this test overrides it to keep asserting all four
    // items; the not-published case is covered by its own describe block
    // below.
    mockTrpc({
      'settings.get': {
        ...SETTINGS_FIXTURE,
        permits: [{ key: 'dot', label: 'DOT Accreditation No.', number: 'DOT-R-IATO-12345' }],
      },
    });
    renderTrustBar();

    expect(await screen.findByText(/dot accredited/i)).toBeInTheDocument();
    // Spec 2.9E: the number itself now lives inside a <CountUpStat> span
    // (count-up on scroll into view), so "15,000+" and "guests served" are
    // asserted separately rather than as one getByText match spanning both
    // — RTL's default text matching only joins an element's own direct text
    // node children, not a whole subtree.
    expect(screen.getByText('15,000+')).toBeInTheDocument();
    expect(screen.getByText(/guests served/i)).toBeInTheDocument();
    expect(screen.getByText(/30% deposit to reserve/)).toBeInTheDocument();
    expect(screen.getByText(/whatsapp/i)).toBeInTheDocument();
  });

  it('omits the guests-served item when guestsServed is null', async () => {
    const settings = {
      ...SETTINGS_FIXTURE,
      trust: { ...SETTINGS_FIXTURE.trust, guestsServed: null },
      // Decision 4: publish a real DOT permit so this test's unrelated "dot
      // accredited" assertion (proving the other items still render) keeps
      // working under the new gate.
      permits: [{ key: 'dot', label: 'DOT Accreditation No.', number: 'DOT-R-IATO-12345' }],
    };
    mockTrpc({ 'settings.get': settings });
    renderTrustBar();

    expect(await screen.findByText(/dot accredited/i)).toBeInTheDocument();
    expect(screen.queryByText(/guests served/i)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bnull\b/i);
  });
});

describe('DOT accredited badge requires a real, published permit number (Decision 4)', () => {
  it('TrustBar hides "DOT accredited" when dotAccredited is true but the dot permit is not switched on', async () => {
    mockTrpc({
      'settings.get': {
        ...SETTINGS_FIXTURE,
        trust: { ...SETTINGS_FIXTURE.trust, dotAccredited: true },
        permits: [],
      },
    });
    renderTrustBar();
    await screen.findByText(/deposit to reserve/i); // wait for the real content to resolve
    expect(screen.queryByText(/dot accredited/i)).not.toBeInTheDocument();
  });

  it('TrustBar shows "DOT accredited" when dotAccredited is true AND the dot permit is published', async () => {
    mockTrpc({
      'settings.get': {
        ...SETTINGS_FIXTURE,
        trust: { ...SETTINGS_FIXTURE.trust, dotAccredited: true },
        permits: [{ key: 'dot', label: 'DOT Accreditation No.', number: 'DOT-R-IATO-12345' }],
      },
    });
    renderTrustBar();
    expect(await screen.findByText(/dot accredited/i)).toBeInTheDocument();
  });

  it('TrustBar hides "DOT accredited" when other permits are published but the dot key is absent', async () => {
    mockTrpc({
      'settings.get': {
        ...SETTINGS_FIXTURE,
        trust: { ...SETTINGS_FIXTURE.trust, dotAccredited: true },
        permits: [{ key: 'dti', label: 'DTI Registration No.', number: 'DTI-99999' }],
      },
    });
    renderTrustBar();
    await screen.findByText(/deposit to reserve/i);
    expect(screen.queryByText(/dot accredited/i)).not.toBeInTheDocument();
  });

  it('HeroSection hides "DOT accredited" when the dot permit is not switched on, even with dotAccredited true', async () => {
    mockTrpc({
      'settings.get': {
        ...SETTINGS_FIXTURE,
        trust: { ...SETTINGS_FIXTURE.trust, dotAccredited: true },
        permits: [],
      },
      'destinations.list': DESTINATIONS_FIXTURE,
    });
    renderHero();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByText(/^dot accredited$/i)).not.toBeInTheDocument();
  });
});

/**
 * Task T14, owner decision 8 — transfers lead the hero. A new PRIMARY
 * "Find a transfer" form sits above the existing tour search, which stays
 * mounted, visible and fully functional (a tabbed toggle was ruled out —
 * see HeroSection.tsx's own note — so both forms are always on screen and
 * these tests assert real navigation, not just field presence).
 */
describe('HeroSection — transfers lead the hero (Task T14)', () => {
  it('still submits the EXISTING tour search to /tours with the typed date and guests — no regression', async () => {
    mockTrpc({
      'settings.get': SETTINGS_FIXTURE,
      'destinations.list': DESTINATIONS_FIXTURE,
      'transferRoutes.list': [MACTAN],
    });
    const user = userEvent.setup();
    renderHeroWithRoutes();

    const form = await screen.findByRole('form', { name: /^search tours$/i });
    fireEvent.change(within(form).getByLabelText(/^date$/i), { target: { value: '2026-12-01' } });
    fireEvent.change(within(form).getByLabelText(/guests/i), { target: { value: '4' } });
    await user.click(within(form).getByRole('button', { name: /search tours/i }));

    const location = await screen.findByTestId('location');
    expect(location.textContent).toMatch(/^\/tours\?/);
    expect(location.textContent).toContain('date=2026-12-01');
    expect(location.textContent).toContain('guests=4');
  });

  it('submits the NEW transfer mini-flow to /transfer with the chosen route and typed date/pax', async () => {
    mockTrpc({
      'settings.get': SETTINGS_FIXTURE,
      'destinations.list': DESTINATIONS_FIXTURE,
      'transferRoutes.list': [MACTAN],
    });
    const user = userEvent.setup();
    renderHeroWithRoutes();

    const form = await screen.findByRole('form', { name: /^find a transfer$/i });

    await user.click(within(form).getByRole('combobox', { name: /route/i }));
    const listbox = await screen.findByRole('listbox');
    await user.click(within(listbox).getByRole('option', { name: /mactan/i }));

    fireEvent.change(within(form).getByLabelText(/pickup date/i), {
      target: { value: '2026-12-10' },
    });
    fireEvent.change(within(form).getByLabelText(/^passengers$/i), { target: { value: '3' } });

    await user.click(within(form).getByRole('button', { name: /find my transfer/i }));

    const location = await screen.findByTestId('location');
    expect(location.textContent).toMatch(/^\/transfer\?/);
    expect(location.textContent).toContain('productType=transfer_one_way');
    expect(location.textContent).toContain('routeId=1');
    expect(location.textContent).toContain('date=2026-12-10');
    expect(location.textContent).toContain('pax=3');
  });

  it('keeps BOTH forms mounted and visible at once (demoted, never hidden/unmounted)', async () => {
    mockTrpc({
      'settings.get': SETTINGS_FIXTURE,
      'destinations.list': DESTINATIONS_FIXTURE,
      'transferRoutes.list': [MACTAN],
    });
    renderHero();

    expect(await screen.findByRole('form', { name: /^find a transfer$/i })).toBeInTheDocument();
    expect(screen.getByRole('form', { name: /^search tours$/i })).toBeInTheDocument();
  });
});
