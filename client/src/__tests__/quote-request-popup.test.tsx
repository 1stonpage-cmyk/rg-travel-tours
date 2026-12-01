/**
 * "Get a fixed quote" popup (owner decision 2026-12-01). Covers: validation
 * per channel, the WhatsApp message it builds (empty lines dropped,
 * encoded), the email path saving + showing its thanks line, and that both
 * channels create a trip request via the existing `inquiries.create`.
 *
 * Radix `Select` is left untouched in these tests (no jsdom pointer-capture
 * shim is installed here) — every scenario below exercises the plain text
 * inputs/radios/checkboxes only, which is enough to cover the required
 * behaviour without fighting jsdom's missing layout APIs.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import QuoteRequestPopup from '@/components/common/QuoteRequestPopup';
import { TrpcProviders } from '@/lib/trpc';
import { SETTINGS_FIXTURE } from './helpers/fixtures';
import { mockTrpc, resetTrpcMock } from './helpers/mock-trpc';

/**
 * `SETTINGS_FIXTURE`'s own `whatsappMessage.withDetails` is deliberately
 * left on the OLD `{{route}}`/`{{bags}}` template (that fixture is shared
 * by every other test file, and touching it is out of this task's scope) —
 * so the WhatsApp-message-building tests below override just this one
 * field with the real, current `WHATSAPP_MESSAGE_DEFAULTS.withDetails`
 * text (`server/src/content/settings-schema.ts`), to prove this task's own
 * `{{pickup}}`/`{{dropoff}}`/`{{flight}}` tokens actually substitute.
 */
const SETTINGS_WITH_NEW_TEMPLATE = {
  ...SETTINGS_FIXTURE,
  whatsappMessage: {
    ...SETTINGS_FIXTURE.whatsappMessage,
    withDetails:
      "Hi TravelSugbo! I'd like a fixed quote for a private transfer.\n\n" +
      'Passengers: {{passengers}}\nTrip: {{trip}}\nPickup: {{pickup}}\nDrop-off: {{dropoff}}\n' +
      'Date: {{date}}\nVehicle: {{vehicle}}\nFlight: {{flight}}\n\n' +
      'Please send the price and pickup details.',
  },
};

async function fillTrip(user: ReturnType<typeof userEvent.setup>, form: HTMLElement) {
  await user.type(within(form).getByLabelText(/pickup/i), 'Mactan Airport');
  await user.type(within(form).getByLabelText(/drop-off/i), 'Moalboal');
}

afterEach(() => {
  resetTrpcMock();
  vi.restoreAllMocks();
});

describe('QuoteRequestPopup — renders as a full-screen sheet below the sm breakpoint (360px)', () => {
  it('the dialog panel is full width/height by default and only caps to a card at sm and up', () => {
    mockTrpc({ 'settings.get': SETTINGS_FIXTURE, 'transferRoutes.activeVehicleTypes': [] });
    render(
      <TrpcProviders>
        <QuoteRequestPopup open onClose={vi.fn()} />
      </TrpcProviders>,
    );
    const dialog = screen.getByRole('dialog', { name: /get a fixed quote/i });
    // No `sm:` prefix applies below 640px (jsdom renders unconditionally,
    // Tailwind's media query is what gates it in a real browser) — `h-full
    // w-full` is what makes this a true full-screen sheet at 360px, not a
    // bottom sheet or a centered card. Verified visually in Chrome at 360px
    // per the task's own self-QA step.
    expect(dialog.className).toContain('h-full');
    expect(dialog.className).toContain('w-full');
    expect(dialog.className).toContain('sm:max-w-lg');
  });
});

describe('QuoteRequestPopup — WhatsApp channel (default)', () => {
  it('opens wa.me with the composed message and creates a trip request, without blocking on the save', async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    let submitted: Record<string, unknown> | undefined;
    mockTrpc({
      'settings.get': SETTINGS_WITH_NEW_TEMPLATE,
      'transferRoutes.activeVehicleTypes': [],
      'inquiries.create': (input: unknown) => {
        submitted = input as Record<string, unknown>;
        return { ok: true };
      },
    });
    const onClose = vi.fn();
    render(
      <TrpcProviders>
        <QuoteRequestPopup open onClose={onClose} />
      </TrpcProviders>,
    );
    const form = screen.getByRole('form', { name: /get a fixed quote/i });
    await fillTrip(user, form);
    await user.click(within(form).getByRole('button', { name: /send via whatsapp/i }));

    // Opened synchronously — never gated on the mutation's own round trip.
    expect(openSpy).toHaveBeenCalledTimes(1);
    const [href] = openSpy.mock.calls[0]!;
    const url = new URL(String(href));
    expect(url.hostname).toBe('wa.me');
    const text = decodeURIComponent(url.searchParams.get('text') ?? '');
    expect(text).toContain('Passengers: 2');
    expect(text).toContain('Trip: One-way');
    expect(text).toContain('Pickup: Mactan Airport');
    expect(text).toContain('Drop-off: Moalboal');
    // "Not sure yet" is checked by default, so `date` resolves empty and the
    // whole "Date:" line is dropped — not rendered as "Date: ".
    expect(text).not.toContain('Date:');
    // Flight was never filled in — its line drops too.
    expect(text).not.toContain('Flight:');

    // The mutate call is fire-and-forget relative to the wa.me hand-off
    // above (never blocks it), so it resolves on its own tick.
    await waitFor(() => expect(submitted).toBeDefined());
    expect(submitted).toMatchObject({
      type: 'transfer_custom',
      source: 'quote_popup',
      preferredChannel: 'whatsapp',
      routeDescription: 'Mactan Airport to Moalboal',
    });
    expect(submitted?.name).toBeUndefined();
    expect(submitted?.email).toBeUndefined();
    expect(submitted?.consent).toBeUndefined();
    expect(String(submitted?.message)).toContain('Pickup: Mactan Airport');

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  /**
   * [can-fail check] proves the "Flight:" assertion above is not vacuous —
   * filling the field makes the line appear, so a composer that dropped
   * every line unconditionally would fail THIS test while still passing the
   * one above.
   */
  it('[can-fail check] includes the Flight line once a flight number is actually typed', async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    mockTrpc({
      'settings.get': SETTINGS_WITH_NEW_TEMPLATE,
      'transferRoutes.activeVehicleTypes': [],
      'inquiries.create': () => ({ ok: true }),
    });
    render(
      <TrpcProviders>
        <QuoteRequestPopup open onClose={vi.fn()} />
      </TrpcProviders>,
    );
    const form = screen.getByRole('form', { name: /get a fixed quote/i });
    await fillTrip(user, form);
    await user.type(within(form).getByLabelText(/flight no\./i), 'PR 1234');
    await user.click(within(form).getByRole('button', { name: /send via whatsapp/i }));

    const [href] = openSpy.mock.calls[0]!;
    const text = decodeURIComponent(new URL(String(href)).searchParams.get('text') ?? '');
    expect(text).toContain('Flight: PR 1234');
  });
});

describe('QuoteRequestPopup — Email channel', () => {
  async function switchToEmail(user: ReturnType<typeof userEvent.setup>, form: HTMLElement) {
    await user.click(within(form).getByLabelText(/^email$/i, { selector: 'input[type="radio"]' }));
  }

  it('refuses to submit without consent, and never calls the mutation', async () => {
    const user = userEvent.setup();
    const createSpy = vi.fn(() => ({ ok: true }));
    mockTrpc({
      'settings.get': SETTINGS_FIXTURE,
      'transferRoutes.activeVehicleTypes': [],
      'inquiries.create': createSpy,
    });
    render(
      <TrpcProviders>
        <QuoteRequestPopup open onClose={vi.fn()} />
      </TrpcProviders>,
    );
    const form = screen.getByRole('form', { name: /get a fixed quote/i });
    await switchToEmail(user, form);
    await fillTrip(user, form);
    await user.type(within(form).getByLabelText(/your name/i), 'Maria Santos');
    await user.type(
      within(form).getByLabelText(/^email$/i, { selector: 'input[type="email"]' }),
      'maria@example.test',
    );
    // Consent left unchecked.
    await user.click(within(form).getByRole('button', { name: /get my quote by email/i }));

    await within(form).findByRole('alert');
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('saves the request, normalises the optional mobile number, and shows the thanks line', async () => {
    const user = userEvent.setup();
    let submitted: Record<string, unknown> | undefined;
    mockTrpc({
      'settings.get': SETTINGS_FIXTURE,
      'transferRoutes.activeVehicleTypes': [],
      'inquiries.create': (input: unknown) => {
        submitted = input as Record<string, unknown>;
        return { ok: true };
      },
    });
    render(
      <TrpcProviders>
        <QuoteRequestPopup open onClose={vi.fn()} />
      </TrpcProviders>,
    );
    const form = screen.getByRole('form', { name: /get a fixed quote/i });
    await switchToEmail(user, form);
    await fillTrip(user, form);
    await user.type(within(form).getByLabelText(/your name/i), 'Maria Santos');
    await user.type(
      within(form).getByLabelText(/^email$/i, { selector: 'input[type="email"]' }),
      'maria@example.test',
    );
    await user.type(within(form).getByLabelText(/whatsapp\/mobile/i), '0917 123 4567');
    await user.click(within(form).getByLabelText(/data privacy act/i));
    await user.click(within(form).getByRole('button', { name: /get my quote by email/i }));

    await screen.findByText(/thanks maria santos, we.ll email your quote soon\./i);

    expect(submitted).toMatchObject({
      type: 'transfer_custom',
      source: 'quote_popup',
      preferredChannel: 'email',
      name: 'Maria Santos',
      email: 'maria@example.test',
      phone: '+639171234567',
      consent: true,
      routeDescription: 'Mactan Airport to Moalboal',
    });
  });
});
