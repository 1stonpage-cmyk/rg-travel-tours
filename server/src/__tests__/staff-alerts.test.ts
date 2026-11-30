/**
 * `services/notify/staff-alerts.ts` (owner decision 2026-11-30) — the one
 * router for every staff-facing alert.
 *
 * `routeStaffAlert()` is driven directly with a hand-built block, never
 * `sendStaffAlert()` itself: `settings.staff_alerts.channel` can be
 * `'whatsapp'`/`'both'` only when `CALLMEBOT_API_KEY` is set
 * (`staffAlertsRefusalReason`), which this test environment never has — see
 * `routeStaffAlert`'s own note. No test here ever reaches the real
 * CallMeBot API: the WhatsApp half is driven through
 * `setStaffWhatsAppSenderForTests`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resetStaffWhatsAppSenderForTests,
  setStaffWhatsAppSenderForTests,
} from '../services/notify/whatsapp-alert';
import { routeStaffAlert } from '../services/notify/staff-alerts';

afterEach(() => {
  resetStaffWhatsAppSenderForTests();
});

function tripRequest(sendEmail: () => Promise<void>) {
  return {
    kind: 'trip_request' as const,
    firstName: 'Mika',
    route: 'custom',
    date: '2026-12-10',
    sendEmail,
  };
}

describe('routeStaffAlert', () => {
  it('channel "email": sends email only, never touches WhatsApp', async () => {
    const send = vi.fn().mockResolvedValue(true);
    setStaffWhatsAppSenderForTests({ send });
    const emailSent = vi.fn().mockResolvedValue(undefined);

    await routeStaffAlert({ channel: 'email', whatsappNumber: '' }, tripRequest(emailSent));

    expect(send).not.toHaveBeenCalled();
    expect(emailSent).toHaveBeenCalledTimes(1);
  });

  it('channel "whatsapp": sends WhatsApp only, when it succeeds', async () => {
    const send = vi.fn().mockResolvedValue(true);
    setStaffWhatsAppSenderForTests({ send });
    const emailSent = vi.fn().mockResolvedValue(undefined);

    await routeStaffAlert(
      { channel: 'whatsapp', whatsappNumber: '+639171234567' },
      tripRequest(emailSent),
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(emailSent).not.toHaveBeenCalled();
  });

  it('channel "both": sends both, regardless of whether WhatsApp succeeds', async () => {
    const send = vi.fn().mockResolvedValue(false);
    setStaffWhatsAppSenderForTests({ send });
    const emailSent = vi.fn().mockResolvedValue(undefined);

    await routeStaffAlert(
      { channel: 'both', whatsappNumber: '+639171234567' },
      tripRequest(emailSent),
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(emailSent).toHaveBeenCalledTimes(1);
  });

  it('channel "whatsapp" falls back to email when the WhatsApp send fails', async () => {
    const send = vi.fn().mockResolvedValue(false);
    setStaffWhatsAppSenderForTests({ send });
    const emailSent = vi.fn().mockResolvedValue(undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await routeStaffAlert(
      { channel: 'whatsapp', whatsappNumber: '+639171234567' },
      tripRequest(emailSent),
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(emailSent).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.some((args) => String(args[0]).includes('falling back to email'))).toBe(
      true,
    );
    warn.mockRestore();
  });

  it('a booking_held alert has no office email to fall back to — WhatsApp failure sends nothing else', async () => {
    const send = vi.fn().mockResolvedValue(false);
    setStaffWhatsAppSenderForTests({ send });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // No `sendEmail` field at all — booking_held carries none (see this
    // module's header: "WhatsApp-only, by design, not an oversight").
    await routeStaffAlert(
      { channel: 'whatsapp', whatsappNumber: '+639171234567' },
      {
        kind: 'booking_held',
        ref: 'RG-TEST01',
        route: 'Mactan Airport → Cebu City',
        date: '2026-12-10',
        vehicle: 'Van',
        totalCentavos: 150000,
      },
    );

    expect(send).toHaveBeenCalledTimes(1);
    // Falls back is logged, but `sendEmailFor` resolves instantly with
    // nothing sent — nothing here throws for the missing callback.
    warn.mockRestore();
  });

  it('the WhatsApp text matches the owner-specified wording for each kind', async () => {
    const texts: string[] = [];
    setStaffWhatsAppSenderForTests({
      send: async (text) => {
        texts.push(text);
        return true;
      },
    });

    await routeStaffAlert(
      { channel: 'whatsapp', whatsappNumber: '+639171234567' },
      {
        kind: 'trip_request',
        firstName: 'Mika',
        route: 'Mactan → Oslob',
        date: '2026-12-10',
        sendEmail: async () => {},
      },
    );
    await routeStaffAlert(
      { channel: 'whatsapp', whatsappNumber: '+639171234567' },
      {
        kind: 'booking_held',
        ref: 'RG-TEST01',
        route: 'Mactan Airport → Cebu City',
        date: '2026-12-10',
        vehicle: 'Van',
        totalCentavos: 150000,
      },
    );
    await routeStaffAlert(
      { channel: 'whatsapp', whatsappNumber: '+639171234567' },
      {
        kind: 'receipt_uploaded',
        ref: 'RG-TEST02',
        amountCentavos: 50000,
        sendEmail: async () => {},
      },
    );

    expect(texts[0]).toBe(
      'New trip request — Mika, Mactan → Oslob on 2026-12-10. Open: http://localhost:5180/admin/trip-requests',
    );
    expect(texts[1]).toBe(
      'Booking held — RG-TEST01, Mactan Airport → Cebu City, 2026-12-10, Van, total ₱1,500. Open: http://localhost:5180/admin/bookings/RG-TEST01',
    );
    expect(texts[2]).toBe(
      'Receipt uploaded — RG-TEST02, ₱500. Check: http://localhost:5180/admin/payments',
    );
  });

  it('never logs the phone number or the message text — only the alert kind', async () => {
    const send = vi.fn().mockResolvedValue(false);
    setStaffWhatsAppSenderForTests({ send });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const emailSent = vi.fn().mockResolvedValue(undefined);

    await routeStaffAlert(
      { channel: 'whatsapp', whatsappNumber: '+639171234567' },
      tripRequest(emailSent),
    );

    for (const call of warn.mock.calls) {
      expect(String(call[0])).not.toContain('639171234567');
    }
    warn.mockRestore();
  });
});
