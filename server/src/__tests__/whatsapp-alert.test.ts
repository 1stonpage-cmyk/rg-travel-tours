/**
 * `services/notify/whatsapp-alert.ts` (owner decision 2026-11-30) — the
 * CallMeBot seam. No test here ever reaches `api.callmebot.com`:
 * `sendWithRetry` is driven directly with a mocked `global.fetch` (its own
 * API key is a parameter, not `env.CALLMEBOT_API_KEY`, so no env mutation is
 * needed — see that function's own note), and `sendStaffWhatsApp` is driven
 * through the test-seam sender swap.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resetStaffWhatsAppSenderForTests,
  sendStaffWhatsApp,
  sendWithRetry,
  setStaffWhatsAppSenderForTests,
  WHATSAPP_ALERT_MAX_ATTEMPTS,
  WHATSAPP_ALERT_TIMEOUT_MS,
} from '../services/notify/whatsapp-alert';

afterEach(() => {
  resetStaffWhatsAppSenderForTests();
  vi.unstubAllGlobals();
});

describe('sendWithRetry — never a retry storm, never throws', () => {
  it('spec pins the exact budget: 5s timeout, one retry (two attempts total)', () => {
    expect(WHATSAPP_ALERT_TIMEOUT_MS).toBe(5000);
    expect(WHATSAPP_ALERT_MAX_ATTEMPTS).toBe(2);
  });

  it('succeeds on the first attempt without retrying', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);

    const ok = await sendWithRetry('hello', '+639171234567', 'fake-key');

    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries exactly once after a failed first attempt, then succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true });
    vi.stubGlobal('fetch', fetchMock);

    const ok = await sendWithRetry('hello', '+639171234567', 'fake-key');

    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after the retry — never a third attempt', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal('fetch', fetchMock);

    const ok = await sendWithRetry('hello', '+639171234567', 'fake-key');

    expect(ok).toBe(false);
    // The budget this whole test is for: a third call would be a retry storm.
    expect(fetchMock).toHaveBeenCalledTimes(WHATSAPP_ALERT_MAX_ATTEMPTS);
  });

  it('a thrown network error (e.g. the 5s AbortSignal timing out) never throws out of this function', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new DOMException('aborted', 'TimeoutError'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendWithRetry('hello', '+639171234567', 'fake-key')).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(WHATSAPP_ALERT_MAX_ATTEMPTS);
  });
});

describe('sendStaffWhatsApp — the one entry point, never throws', () => {
  it('without CALLMEBOT_API_KEY configured (the test environment default), returns false and calls no sender', async () => {
    // No override installed: this exercises the REAL provider, which must
    // see no key in this suite's environment — see env.ts's own note that
    // unset is the default and the intent.
    const ok = await sendStaffWhatsApp('hello', '+639171234567');
    expect(ok).toBe(false);
  });

  it('delegates to the test-seam sender when one is installed', async () => {
    const send = vi.fn().mockResolvedValue(true);
    setStaffWhatsAppSenderForTests({ send });

    const ok = await sendStaffWhatsApp('hello', '+639171234567');

    expect(ok).toBe(true);
    expect(send).toHaveBeenCalledWith('hello', '+639171234567');
  });

  it('never throws, even when the installed sender itself throws', async () => {
    setStaffWhatsAppSenderForTests({
      send: async () => {
        throw new Error('boom');
      },
    });

    await expect(sendStaffWhatsApp('hello', '+639171234567')).resolves.toBe(false);
  });
});
