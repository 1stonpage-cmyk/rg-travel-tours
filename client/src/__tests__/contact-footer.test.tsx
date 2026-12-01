import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import ContactSection from '@/components/home/ContactSection';
import FaqSection from '@/components/home/FaqSection';
import FloatingWhatsApp from '@/components/layout/FloatingWhatsApp';
import SiteFooter from '@/components/layout/SiteFooter';
import { ConsentProvider } from '@/lib/consent/ConsentContext';
import { CONSENT_STORAGE_KEY } from '@/lib/consent/types';
import { SITE } from '@/lib/site';
import { TrpcProviders } from '@/lib/trpc';
import { SETTINGS_FIXTURE } from './helpers/fixtures';
import { mockTrpc, resetTrpcMock } from './helpers/mock-trpc';

const PAYMENT_METHODS_QUESTION = 'Which payment methods do you accept?';

const here = dirname(fileURLToPath(import.meta.url));
const readComponentSource = (relativePath: string) =>
  readFileSync(resolve(here, '..', relativePath), 'utf8');

function settingsWith(overrides: Partial<typeof SETTINGS_FIXTURE>) {
  return { ...SETTINGS_FIXTURE, ...overrides };
}

function renderWithTrpc(node: ReactNode) {
  return render(
    <TrpcProviders>
      <MemoryRouter>
        <ConsentProvider>{node}</ConsentProvider>
      </MemoryRouter>
    </TrpcProviders>,
  );
}

const OPEN_MESSAGE = 'Open now — we reply within minutes';
const CLOSED_MESSAGE = "Closed — we'll reply by 7:00 AM";

/**
 * `settings.openState.message` is computed server-side (Task 1.5) in
 * Asia/Manila and must be rendered verbatim — a client clock would show a
 * Manila-correct message only to guests already in that timezone. Both
 * assertions below pin the exact strings so a future edit that "simplifies"
 * this back into a local `new Date()` check actually fails.
 */
describe('open/closed state', () => {
  it('shows the open-now message from the server, not a client clock', async () => {
    mockTrpc({
      'settings.get': settingsWith({ openState: { isOpen: true, message: OPEN_MESSAGE } }),
    });
    renderWithTrpc(<ContactSection />);

    expect(await screen.findByText(OPEN_MESSAGE)).toBeInTheDocument();
  });

  it('shows the closed message when the server says closed', async () => {
    mockTrpc({
      'settings.get': settingsWith({ openState: { isOpen: false, message: CLOSED_MESSAGE } }),
    });
    renderWithTrpc(<ContactSection />);

    expect(await screen.findByText(CLOSED_MESSAGE)).toBeInTheDocument();
  });

  it('renders the same open state on the WhatsApp button and the contact section', async () => {
    mockTrpc({
      'settings.get': settingsWith({ openState: { isOpen: true, message: OPEN_MESSAGE } }),
    });
    // Task 2D: FloatingWhatsApp hides itself while the cookie consent banner is undecided (it
    // shares bannerOpen with ConsentProvider, same as the real app). Seed an already-decided
    // choice so this WhatsApp-specific assertion isn't tangled up with consent-banner behaviour.
    localStorage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify({ v: 1, analytics: false, marketing: false, at: new Date().toISOString() }),
    );
    const { container } = renderWithTrpc(
      <>
        <ContactSection />
        <FloatingWhatsApp />
      </>,
    );

    await screen.findAllByText(OPEN_MESSAGE);

    /*
     * Asserted PER SURFACE, not as a global count. A global
     * `length >= 2` proved nothing: FloatingWhatsApp alone mounts BOTH the
     * desktop bubble and the mobile bar in jsdom (CSS, not conditional
     * rendering, picks one per breakpoint — layout.test.tsx documents
     * that), so it supplies two occurrences by itself and deleting
     * ContactSection's status line left the old assertion green.
     *
     * Both surfaces read the same cached settings.get result, not
     * independent clocks, so they can never disagree — but each one has to
     * actually render it.
     */
    const contactSection = container.querySelector('#contact');
    expect(contactSection, 'ContactSection did not render its #contact section').toBeTruthy();
    expect(within(contactSection as HTMLElement).getAllByText(OPEN_MESSAGE)).toHaveLength(1);

    // "Get a fixed quote" popup (owner decision 2026-12-01): FloatingWhatsApp's
    // controls are now `<button>`s that open the popup, not `<a>`s.
    const whatsappControls = screen.getAllByRole('button', { name: 'Chat with us on WhatsApp' });
    expect(whatsappControls.length).toBeGreaterThan(0);
    for (const control of whatsappControls) {
      // The status chip is a sibling of the link inside the control's own
      // wrapper (see OpenStatusChip in FloatingWhatsApp.tsx).
      const wrapper = control.parentElement as HTMLElement;
      expect(within(wrapper).getAllByText(OPEN_MESSAGE)).toHaveLength(1);
    }
    localStorage.removeItem(CONSENT_STORAGE_KEY);
  });

  /**
   * A runtime spy on `Date` would only catch a call made during THIS test's
   * render, with THIS test's fixture — it would prove nothing about the
   * component's own source. Reading the source text directly instead.
   */
  it('ContactSection and FloatingWhatsApp contain no Date()/Date.now() call of their own', () => {
    const contactSource = readComponentSource('components/home/ContactSection.tsx');
    const whatsappSource = readComponentSource('components/layout/FloatingWhatsApp.tsx');
    for (const source of [contactSource, whatsappSource]) {
      expect(source).not.toMatch(/new Date\(|Date\.now\(/);
    }
  });

  /**
   * Fix round 1, F1: spec 6E says the contact section and the WhatsApp
   * button *show* this message — an earlier version rendered it `sr-only`,
   * which is invisible to every sighted visitor (the whole audience it
   * exists for). `toBeVisible()` doesn't catch Tailwind's `sr-only` utility
   * (jsdom never computes its real clip-path rule from index.css), so this
   * checks directly that neither the message node nor an ancestor carries
   * the `sr-only` class.
   */
  it('shows the status visibly — not only to screen readers', async () => {
    mockTrpc({
      'settings.get': settingsWith({ openState: { isOpen: true, message: OPEN_MESSAGE } }),
    });
    renderWithTrpc(
      <>
        <ContactSection />
        <FloatingWhatsApp />
      </>,
    );

    const occurrences = await screen.findAllByText(OPEN_MESSAGE);
    expect(occurrences.length).toBeGreaterThan(0);
    for (const node of occurrences) {
      expect(node.classList.contains('sr-only')).toBe(false);
      expect(node.closest('.sr-only')).toBeNull();
    }
  });
});

/**
 * The hours shown on the contact card and the server-computed open/closed
 * message have to come from the same place. They did not: the hours came
 * from `SITE.contact.hours` plus a hardcoded "7:00 AM and 9:00 PM"
 * subtitle, while `settings.contact.hoursNote` had no consumer at all — so
 * changing the hours in settings put two contradictory statements on one
 * card. This feeds settings hours that differ from site.ts on purpose.
 */
describe('contact hours come from settings, not a hardcoded string', () => {
  it('renders settings.contact.hoursNote and nothing from the old static copy', async () => {
    const hoursNote = 'Mon–Fri, 9:00 AM – 5:00 PM (PHT)';
    mockTrpc({
      'settings.get': settingsWith({
        contact: { ...SETTINGS_FIXTURE.contact, hoursNote },
        openState: { isOpen: false, message: "Closed — we'll reply by 9:00 AM" },
      }),
    });
    const { container } = renderWithTrpc(<ContactSection />);

    const section = (await screen.findByText(hoursNote)).closest('section') as HTMLElement;
    expect(section).toBeTruthy();
    // The subtitle reads from the same value, so the whole card agrees.
    expect(
      within(section).getAllByText(new RegExp(hoursNote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
        .length,
    ).toBeGreaterThanOrEqual(2);
    // Nothing on the card still says the seeded 7 AM–9 PM window.
    expect(container.textContent).not.toMatch(/7:00 AM/);
    expect(container.textContent).not.toMatch(/9:00 PM/);
  });
});

/**
 * BUG-100 — the footer was the last place the business hours were hardcoded.
 * BUG-093 moved the contact card onto `settings.contact.hoursNote`; the
 * footer kept printing `SITE.contact.hours`, so an admin editing the hours
 * in settings left the footer stating the old window.
 *
 * `SETTINGS_FIXTURE.contact.hoursNote` happens to equal the string that used
 * to be hardcoded, so every test below feeds a DIFFERENT value on purpose —
 * otherwise the old implementation would satisfy them unchanged.
 */
describe('footer hours come from settings, not a second hardcoded copy', () => {
  const HOURS = 'Daily, 6:30 AM – 10:00 PM (PHT), holidays included';
  const STATIC_HOURS = /7:00 AM|9:00 PM/;

  function settingsWithHours(hoursNote: string) {
    return settingsWith({ contact: { ...SETTINGS_FIXTURE.contact, hoursNote } });
  }

  /** The contact list in the footer's first column, found via a stable row. */
  function contactList(footer: HTMLElement): HTMLElement {
    const emailLink = within(footer).getByRole('link', { name: SITE.contact.email });
    return emailLink.closest('ul') as HTMLElement;
  }

  it('renders settings.contact.hoursNote and nothing from the old static string', async () => {
    mockTrpc({ 'settings.get': settingsWithHours(HOURS) });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    expect(await within(footer).findByText(HOURS)).toBeInTheDocument();
    expect(footer.textContent).not.toMatch(STATIC_HOURS);
  });

  /**
   * The loading state, exercised for real: `mockTrpc` answers over `fetch`,
   * so the first paint genuinely has no settings. The row must already be
   * there — if it only appeared once the query resolved, Facebook and
   * everything below it would jerk upward mid-paint — and it must not be
   * showing a stale fallback while it waits.
   */
  it('keeps the hours row in place before the settings query resolves', async () => {
    mockTrpc({ 'settings.get': settingsWithHours(HOURS) });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    const rowsWhileLoading = contactList(footer).querySelectorAll(':scope > li').length;
    expect(footer.textContent).not.toMatch(STATIC_HOURS);
    expect(screen.queryByText(HOURS)).toBeNull();

    await within(footer).findByText(HOURS);
    expect(contactList(footer).querySelectorAll(':scope > li')).toHaveLength(rowsWhileLoading);
  });

  it('degrades to a reserved blank line when settings carry no hours at all', async () => {
    mockTrpc({ 'settings.get': settingsWithHours(HOURS) });
    const populated = renderWithTrpc(<SiteFooter />);
    const withHours = screen.getByRole('contentinfo');
    await within(withHours).findByText(HOURS);
    const expectedRows = contactList(withHours).querySelectorAll(':scope > li').length;
    populated.unmount();

    resetTrpcMock();
    mockTrpc({ 'settings.get': settingsWithHours('') });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    await within(footer).findByText('GCash'); // the settings query has landed
    // The row survives, so nothing below it moves...
    expect(contactList(footer).querySelectorAll(':scope > li')).toHaveLength(expectedRows);
    // ...and it invents nothing to fill the gap.
    expect(footer.textContent).not.toMatch(STATIC_HOURS);
    expect(footer.textContent).not.toMatch(/\bhours?\b/i);
  });

  /**
   * A rendering test cannot see a static string that is merely still
   * present — the footer would pass the tests above while keeping a dead
   * `SITE.contact.hours` ready for the next edit to reach for. Read the
   * source, the way this file already does for the `new Date()` check.
   */
  it('neither the footer nor site.ts still carries a static hours string', () => {
    expect(readComponentSource('components/layout/SiteFooter.tsx')).not.toMatch(
      /SITE\.contact\.hours\b/,
    );
    expect(readComponentSource('lib/site.ts')).not.toMatch(/^\s*hours:/m);
  });
});

/**
 * Owner decision 2026-11-11, 1C: the footer tagline is product-neutral while
 * `show_tours` is off, via `siteTagline(showTours)` — SiteFooter already
 * reads `settings?.showTours` for `visibleNav` (the T16 nav gate just above
 * this in the test file list), so this needed no new query.
 *
 * Task 2B extends this: `settings.contact.tagline` — a short free-text admin
 * field that already existed in the settings schema and the admin Settings
 * form, but that nothing on the public site read — now wins over the
 * `siteTagline(showTours)` fallback whenever the admin has entered real
 * (non-whitespace) text. `SETTINGS_FIXTURE.contact.tagline` equals
 * `FALLBACK_TAGLINE` byte for byte, so every case below that wants to
 * exercise the FALLBACK must explicitly override `contact.tagline` to
 * `''`/whitespace — relying on the fixture's own value would pass for the
 * wrong reason.
 *
 * Task 6 (3C): `SITE.tagline` was generalised from tour-only wording to
 * transfers wording, so `siteTagline(true)` and `siteTagline(false)` now
 * return the SAME string (see the comment above `TRANSFERS_TAGLINE` in
 * lib/site.ts). `TOUR_TAGLINE` and `TRANSFERS_TAGLINE` collapsed into one
 * `FALLBACK_TAGLINE` constant below for that reason, and the cross-checks
 * that used to assert "the OTHER branch's wording is absent" were deleted
 * rather than updated — with one fallback string, asserting it is present
 * AND that it (itself) is absent is not a stale expectation, it is a
 * contradiction that cannot ever pass.
 */
describe('footer tagline (owner decision 2026-11-11, 1C; wired to settings.contact.tagline, task 2B)', () => {
  // Fixed literal strings, not calls to `siteTagline()` itself — a test that
  // re-derived its expectation from the function under test would pass no
  // matter which branch the implementation returned for which input.
  const FALLBACK_TAGLINE = 'Private airport and island transfers across Cebu, booked direct.';
  const ADMIN_TAGLINE = 'Door-to-door transfers, Mactan to anywhere in Cebu.';

  function settingsWithTagline(tagline: string, showTours: boolean) {
    return settingsWith({
      showTours,
      contact: { ...SETTINGS_FIXTURE.contact, tagline },
    });
  }

  it('falls back to SITE.tagline when contact.tagline is empty and show_tours is on', async () => {
    mockTrpc({ 'settings.get': settingsWithTagline('', true) });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    // Wait for the resolved settings query before asserting, the same marker
    // the hours tests above use — the pre-resolution default (showTours
    // false) must not be what either assertion below is actually seeing.
    await within(footer).findByText('GCash');
    expect(within(footer).getByText(FALLBACK_TAGLINE)).toBeInTheDocument();
    expect(within(footer).queryByText(ADMIN_TAGLINE)).not.toBeInTheDocument();
  });

  it('falls back to the same tagline when contact.tagline is empty and show_tours is off', async () => {
    mockTrpc({ 'settings.get': settingsWithTagline('', false) });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    await within(footer).findByText('GCash');
    expect(within(footer).getByText(FALLBACK_TAGLINE)).toBeInTheDocument();
    expect(within(footer).queryByText(ADMIN_TAGLINE)).not.toBeInTheDocument();
  });

  it('falls back the same way when contact.tagline is whitespace-only, not a visible blank line', async () => {
    mockTrpc({ 'settings.get': settingsWithTagline('   ', false) });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    await within(footer).findByText('GCash');
    expect(within(footer).getByText(FALLBACK_TAGLINE)).toBeInTheDocument();
  });

  it('shows the admin-entered tagline instead of the fallback when show_tours is on', async () => {
    mockTrpc({ 'settings.get': settingsWithTagline(ADMIN_TAGLINE, true) });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    await within(footer).findByText('GCash');
    expect(within(footer).getByText(ADMIN_TAGLINE)).toBeInTheDocument();
    expect(within(footer).queryByText(FALLBACK_TAGLINE)).not.toBeInTheDocument();
  });

  it('shows the admin-entered tagline instead of the fallback when show_tours is off', async () => {
    mockTrpc({ 'settings.get': settingsWithTagline(ADMIN_TAGLINE, false) });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    await within(footer).findByText('GCash');
    expect(within(footer).getByText(ADMIN_TAGLINE)).toBeInTheDocument();
    expect(within(footer).queryByText(FALLBACK_TAGLINE)).not.toBeInTheDocument();
  });
});

describe('payment methods — footer and FAQ composed from the same settings.paymentMethods, not two static lists', () => {
  it('lists only enabled payment methods in the footer', async () => {
    const methods = SETTINGS_FIXTURE.paymentMethods.filter((m) => m.key !== 'grabpay');
    mockTrpc({ 'settings.get': settingsWith({ paymentMethods: methods }) });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    expect(await within(footer).findByText('GCash')).toBeInTheDocument();
    expect(within(footer).queryByText('GrabPay')).not.toBeInTheDocument();
  });

  it('omits a disabled method from the payment FAQ answer too', async () => {
    const methods = SETTINGS_FIXTURE.paymentMethods.filter((m) => m.key !== 'grabpay');
    mockTrpc({ 'settings.get': settingsWith({ paymentMethods: methods }) });
    renderWithTrpc(<FaqSection />);

    const user = userEvent.setup();
    const question = await screen.findByRole('button', { name: PAYMENT_METHODS_QUESTION });
    await user.click(question);

    const answer = await screen.findByText(/through PayMongo/);
    expect(answer.textContent).not.toMatch(/GrabPay/);
    expect(answer.textContent).toMatch(/GCash/);
  });

  it('a disabled method disappears from BOTH the footer and the FAQ at once — the drift task 3.3 left open', async () => {
    const methods = SETTINGS_FIXTURE.paymentMethods.filter((m) => m.key !== 'grabpay');
    mockTrpc({ 'settings.get': settingsWith({ paymentMethods: methods }) });
    renderWithTrpc(
      <>
        <SiteFooter />
        <FaqSection />
      </>,
    );

    const footer = screen.getByRole('contentinfo');
    expect(await within(footer).findByText('GCash')).toBeInTheDocument();
    expect(within(footer).queryByText('GrabPay')).not.toBeInTheDocument();

    const user = userEvent.setup();
    const question = await screen.findByRole('button', { name: PAYMENT_METHODS_QUESTION });
    await user.click(question);

    const answer = await screen.findByText(/through PayMongo/);
    expect(answer.textContent).not.toMatch(/GrabPay/);
  });

  it('still lists every enabled method when nothing is disabled', async () => {
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    for (const method of SETTINGS_FIXTURE.paymentMethods) {
      expect(await within(footer).findByText(method.label)).toBeInTheDocument();
    }
  });

  /**
   * Fix round 1, F2: an earlier version of `paymentMethodsAnswer` folded
   * 'visa'/'mastercard' into the literal phrase "major cards" so the
   * composed sentence would byte-match the original hand-written FAQ copy.
   * Every other test above disables GrabPay — a method that was never
   * folded — so none of them actually exercised that mapping. This one
   * disables Visa while leaving Mastercard enabled: under the old fold,
   * `hasCards` stayed true (Mastercard still present) and the sentence
   * kept saying "major cards" regardless, overstating what's accepted and
   * disagreeing with the footer (which correctly drops only the Visa
   * chip). The fix lists every enabled method by its own label — no
   * grouping — so Mastercard appears by name and Visa does not, and
   * "major cards" never appears at all.
   */
  it('drops a disabled card network from the FAQ answer by name, not folded into "major cards"', async () => {
    const methods = SETTINGS_FIXTURE.paymentMethods.filter((m) => m.key !== 'visa');
    mockTrpc({ 'settings.get': settingsWith({ paymentMethods: methods }) });
    renderWithTrpc(
      <>
        <SiteFooter />
        <FaqSection />
      </>,
    );

    const footer = screen.getByRole('contentinfo');
    expect(await within(footer).findByText('Mastercard')).toBeInTheDocument();
    expect(within(footer).queryByText('Visa')).not.toBeInTheDocument();

    const user = userEvent.setup();
    const question = await screen.findByRole('button', { name: PAYMENT_METHODS_QUESTION });
    await user.click(question);

    const answer = await screen.findByText(/through PayMongo/);
    expect(answer.textContent).toMatch(/Mastercard/);
    expect(answer.textContent).not.toMatch(/Visa/);
    expect(answer.textContent).not.toMatch(/major cards/i);
  });

  /**
   * The drift case the question-string match could not survive: an admin
   * rewords the payment question. Under the old implementation the exact
   * string stopped matching, the composition silently switched off and the
   * answer reverted to the seeded prose — which still advertised the
   * disabled method. The coupling now lives in the stored answer's
   * `{{paymentMethods}}` token, so the question's wording is irrelevant.
   */
  it('still composes the answer from paymentMethods after the question is reworded', async () => {
    const methods = SETTINGS_FIXTURE.paymentMethods.filter((m) => m.key !== 'grabpay');
    const rewordedQuestion = 'What can I pay with?';
    const faqs = SETTINGS_FIXTURE.faqs.map((faq) =>
      faq.q === PAYMENT_METHODS_QUESTION ? { ...faq, q: rewordedQuestion } : faq,
    );
    mockTrpc({ 'settings.get': settingsWith({ paymentMethods: methods, faqs }) });
    renderWithTrpc(<FaqSection />);

    const user = userEvent.setup();
    const question = await screen.findByRole('button', { name: rewordedQuestion });
    await user.click(question);

    const answer = await screen.findByText(/through PayMongo/);
    expect(answer.textContent).toMatch(/GCash/);
    expect(answer.textContent).not.toMatch(/GrabPay/);
    // The token itself is never shown to a visitor.
    expect(answer.textContent).not.toMatch(/\{\{/);
  });

  /** A new, never-seeded card brand must appear in the FAQ answer too — nothing here may silently drop an unrecognised method. */
  it('lists a newly added payment method in the FAQ answer', async () => {
    const methods = [...SETTINGS_FIXTURE.paymentMethods, { key: 'jcb', label: 'JCB' }];
    mockTrpc({ 'settings.get': settingsWith({ paymentMethods: methods }) });
    renderWithTrpc(<FaqSection />);

    const user = userEvent.setup();
    const question = await screen.findByRole('button', { name: PAYMENT_METHODS_QUESTION });
    await user.click(question);

    const answer = await screen.findByText(/through PayMongo/);
    expect(answer.textContent).toMatch(/JCB/);
  });
});

/**
 * Bug 1C: the footer's payment-trust line used to say "Payments processed
 * securely by PayMongo. Card details never touch our servers." unconditionally
 * — even on a box where PayMongo isn't configured and only manual QR transfer
 * is enabled, which is a false claim about how the guest's payment is handled.
 * Gated the same way `PaymentOptions.tsx` gates its own three payment states,
 * on the server-computed `onlinePaymentEnabled`/`manualTransferEnabled`
 * booleans — never re-derived client-side.
 *
 * Each test waits for the settled settings query via the "We accept" chip
 * list (`GCash`), which neither flag under test touches — an assertion made
 * before that lands would pass for the loading state, not the branch under
 * test, since the implementation renders neither sentence while loading too.
 */
describe('footer payment trust line is gated by onlinePaymentEnabled/manualTransferEnabled (bug 1C)', () => {
  const PAYMONGO_SENTENCE =
    'Payments processed securely by PayMongo. Card details never touch our servers.';
  const MANUAL_SENTENCE =
    'Pay by GCash, Maya or bank transfer (QR Ph). Your receipt is verified by our team.';

  it('shows the unchanged PayMongo/card-safety sentence when online payment is enabled', async () => {
    mockTrpc({
      'settings.get': settingsWith({ onlinePaymentEnabled: true, manualTransferEnabled: false }),
    });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    expect(await within(footer).findByText(PAYMONGO_SENTENCE)).toBeInTheDocument();
  });

  it('shows the manual-transfer sentence, never a PayMongo or card-processing claim, when only manual transfer is enabled', async () => {
    mockTrpc({
      'settings.get': settingsWith({ onlinePaymentEnabled: false, manualTransferEnabled: true }),
    });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    await within(footer).findByText('GCash');
    expect(within(footer).getByText(MANUAL_SENTENCE)).toBeInTheDocument();
    expect(footer.textContent).not.toMatch(/PayMongo/);
    expect(footer.textContent).not.toMatch(/card details/i);
  });

  it('claims neither specific payment capability when online payment and manual transfer are both unavailable', async () => {
    mockTrpc({
      'settings.get': settingsWith({ onlinePaymentEnabled: false, manualTransferEnabled: false }),
    });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    await within(footer).findByText('GCash');
    expect(within(footer).queryByText(PAYMONGO_SENTENCE)).not.toBeInTheDocument();
    expect(within(footer).queryByText(MANUAL_SENTENCE)).not.toBeInTheDocument();
  });
});

describe('permits', () => {
  // Owner decision 2026-11-26 (Task 1A/1C): the fixed three-permit footer
  // block became an admin-managed list. `settings.permits` is already
  // resolved server-side to only the items an admin switched to show AND
  // gave a real number — there is no hidden-but-present data on the wire,
  // so the footer renders exactly what it is given and nothing it isn't.

  it('shows no "Accreditation" heading, and never the string "— pending —", when nothing is published', async () => {
    mockTrpc({ 'settings.get': settingsWith({ permits: [] }) });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    // Wait for the footer's async content to settle before asserting an
    // absence, otherwise this would pass trivially pre-resolution.
    await within(footer).findByText('GCash');
    expect(screen.queryByText('Accreditation')).not.toBeInTheDocument();
    expect(footer.textContent).not.toMatch(/— pending —/);
  });

  it('renders exactly the published items, in the given order, with their own label and number', async () => {
    mockTrpc({
      'settings.get': settingsWith({
        permits: [
          { key: 'dot', label: 'DOT Accreditation No.', number: 'DOT-2026-001234' },
          { key: 'custom-1', label: "Mayor's Permit No.", number: 'MP-99' },
        ],
      }),
    });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    await within(footer).findByText('DOT-2026-001234');

    expect(within(footer).getByText('DOT Accreditation No.')).toBeInTheDocument();
    expect(within(footer).getByText('MP-99')).toBeInTheDocument();
    expect(within(footer).getByText("Mayor's Permit No.")).toBeInTheDocument();

    // Order check, not just presence: the two <dt> terms must appear in the
    // same order the settings payload gave them.
    const terms = within(footer)
      .getAllByText(/Accreditation No\.|Mayor's Permit No\./)
      .map((el) => el.textContent);
    expect(terms).toEqual(['DOT Accreditation No.', "Mayor's Permit No."]);
  });

  it('renders only what it is given — a permit number absent from the payload never appears', async () => {
    mockTrpc({
      'settings.get': settingsWith({
        permits: [{ key: 'dti', label: 'DTI Registration No.', number: 'DTI-SHOWN-1' }],
      }),
    });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    await within(footer).findByText('DTI-SHOWN-1');

    // A hidden item's number is never even present in the resolved payload
    // (that filtering is the server's job) — so the client-side guarantee to
    // pin is simply that a value NOT in `permits` never renders.
    expect(footer.textContent).not.toMatch(/DOT-NOT-SHOWN/);
  });

  it('credits R&G Travel & Tours, not TravelSugbo, beside the permits — and still does with nothing published', async () => {
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE });
    renderWithTrpc(<SiteFooter />);

    const footer = screen.getByRole('contentinfo');
    expect(await within(footer).findByText(/Operated by R&G Travel & Tours/)).toBeInTheDocument();
    expect(footer.textContent).not.toMatch(/Operated by TravelSugbo/);
    // SETTINGS_FIXTURE.permits is [] — proves the operator credit renders
    // even when there is nothing to show under "Accreditation" at all.
    expect(screen.queryByText('Accreditation')).not.toBeInTheDocument();
  });
});

describe('contact details come from settings, not a hardcoded site.ts copy', () => {
  it('keeps the real phone number in ContactSection', async () => {
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE });
    renderWithTrpc(<ContactSection />);

    const occurrences = await screen.findAllByText(SETTINGS_FIXTURE.contact.phoneDisplay!);
    expect(occurrences.length).toBeGreaterThan(0);
  });
});

describe('ContactSection — call numbers hidden (owner decision 2026-11-27)', () => {
  it('keeps both Call or text rows, and shows the real number on the WhatsApp/Viber rows, when showCallNumbers is true', async () => {
    mockTrpc({
      'settings.get': settingsWith({
        contact: { ...SETTINGS_FIXTURE.contact, showCallNumbers: true },
      }),
    });
    renderWithTrpc(<ContactSection />);
    // "Call or text (Smart)" is a static label (SITE.contact.phone.network)
    // and renders on the very first paint, before `settings.get` resolves —
    // waiting on it would prove nothing about the settings-driven numbers
    // below. Wait on the number itself instead.
    expect(await screen.findAllByText(SETTINGS_FIXTURE.contact.altPhoneDisplay!)).toHaveLength(3);
    expect(screen.getByText(/Call or text \(Smart\)/)).toBeInTheDocument();
    expect(screen.getByText(/Call or text \(Globe\)/)).toBeInTheDocument();
    // Task 1A: ON means exactly as before — the WhatsApp/Viber rows still
    // show the real number under their heading, alongside the existing
    // "Call or text (Globe)" row that already shared this same number.
  });

  /**
   * Task 1A: the WhatsApp/Viber rows used to print the number as visible
   * text (`SITE.contact.altPhone.display`) unconditionally, so switching
   * showCallNumbers off hid the "Call or text" rows but left "0927 737
   * 8431" sitting directly under "WhatsApp" and "Viber" anyway. This pins
   * the fix: no digits anywhere on the rendered section, and each row's
   * number line becomes "Chat with us on WhatsApp"/"Chat with us on
   * Viber" instead — proven able to fail by reverting the two ternaries in
   * ContactSection.tsx back to a bare `SITE.contact.altPhone.display`.
   */
  it('removes both Call or text rows and all visible digits, replacing the WhatsApp/Viber number line, when false', async () => {
    mockTrpc({
      'settings.get': settingsWith({
        contact: { ...SETTINGS_FIXTURE.contact, showCallNumbers: false },
      }),
    });
    const { container } = renderWithTrpc(<ContactSection />);
    await screen.findByText('Message us on WhatsApp or Viber.');

    expect(screen.queryByText(/Call or text/)).not.toBeInTheDocument();
    expect(document.querySelector('a[href^="tel:"]')).toBeNull();
    expect(screen.getByText('WhatsApp')).toBeInTheDocument();
    expect(screen.getByText('Viber')).toBeInTheDocument();
    expect(screen.getByText('Chat with us on WhatsApp')).toBeInTheDocument();
    expect(screen.getByText('Chat with us on Viber')).toBeInTheDocument();
    // No visible phone digits anywhere in the rendered section — neither
    // the primary (0908) nor the alt/WhatsApp-Viber (0927) number.
    expect(container.textContent).not.toMatch(/0927/);
    expect(container.textContent).not.toMatch(/0908/);
    // The links themselves are untouched — same wa.me / viber:// targets.
    expect(screen.getByText('WhatsApp').closest('a')).toHaveAttribute(
      'href',
      expect.stringContaining('wa.me'),
    );
    expect(screen.getByText('Viber').closest('a')).toHaveAttribute(
      'href',
      expect.stringContaining('viber://'),
    );
    // "Email" alone is ambiguous here — the contact form below has its own
    // <Label>Email</Label> field — so assert the mailto link directly.
    expect(document.querySelector('a[href^="mailto:"]')).not.toBeNull();
    expect(screen.getByText('Facebook')).toBeInTheDocument();
  });
});

describe('SiteFooter — call numbers hidden (owner decision 2026-11-27)', () => {
  it('keeps the Smart/Globe numbers when showCallNumbers is true', async () => {
    mockTrpc({
      'settings.get': settingsWith({
        contact: { ...SETTINGS_FIXTURE.contact, showCallNumbers: true },
      }),
    });
    renderWithTrpc(<SiteFooter />);
    expect(await screen.findByText(SETTINGS_FIXTURE.contact.phoneDisplay!)).toBeInTheDocument();
    expect(screen.getByText(SETTINGS_FIXTURE.contact.altPhoneDisplay!)).toBeInTheDocument();
    expect(screen.getByText('Smart')).toBeInTheDocument();
    expect(screen.getByText('Globe')).toBeInTheDocument();
  });

  it('removes both numbers and the network labels, keeps WhatsApp/Viber/email/Facebook, when false', async () => {
    mockTrpc({
      'settings.get': settingsWith({
        contact: { ...SETTINGS_FIXTURE.contact, showCallNumbers: false },
      }),
    });
    renderWithTrpc(<SiteFooter />);
    // ChatButton renders unconditionally in both states, so finding it would
    // prove nothing about whether settings has actually resolved to `false`
    // yet — wait for the caption text that ONLY renders once it has.
    await screen.findByText('Message us on WhatsApp or Viber');

    expect(screen.queryByText(SETTINGS_FIXTURE.contact.phoneDisplay!)).not.toBeInTheDocument();
    expect(screen.queryByText(SETTINGS_FIXTURE.contact.altPhoneDisplay!)).not.toBeInTheDocument();
    expect(screen.queryByText('Smart')).not.toBeInTheDocument();
    expect(screen.queryByText('Globe')).not.toBeInTheDocument();
    expect(document.querySelector('a[href^="tel:"]')).toBeNull();

    expect(screen.getByRole('link', { name: 'Chat on WhatsApp' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Chat on Viber' })).toBeInTheDocument();
    expect(screen.getByText(SITE.contact.email)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Facebook' })).toBeInTheDocument();
    expect(screen.getByText('Message us on WhatsApp or Viber')).toBeInTheDocument();
  });
});
