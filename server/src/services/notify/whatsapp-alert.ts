/**
 * The CallMeBot seam (owner decision 2026-11-30) — staff WhatsApp alerts.
 *
 * Shaped on `services/notify/sms.ts`'s own interface/registry discipline, but
 * simpler: there is exactly one provider (CallMeBot's free personal-alert
 * API, `GET https://api.callmebot.com/whatsapp.php`), so there is no name to
 * select by. What is shared with that module is the two load-bearing rules:
 *
 *  - **It cannot throw.** `notify()`'s own rule (`services/notify/index.ts`):
 *    a notification failure must never surface as an error to whatever
 *    committed the thing being reported. `sendStaffWhatsApp()` catches
 *    everything and returns a boolean.
 *  - **The log may name that a send failed, and nothing else.** Never the
 *    phone number, never the message text, never the request URL (which, for
 *    this API, carries BOTH in cleartext query parameters) — only the
 *    error's TYPE, same discipline `notify()` applies to SMTP failures that
 *    quote credentials.
 *
 * ## No retry storm
 *
 * One retry, immediately, no backoff — `MAX_ATTEMPTS = 2`. This is a
 * low-volume personal alert, not a payment webhook; a second attempt covers
 * a single dropped packet, and anything that fails twice in a row is an
 * outage or a bad key, which a third attempt does not fix.
 *
 * ## Test seam
 *
 * `setStaffWhatsAppSenderForTests()` / `resetStaffWhatsAppSenderForTests()`
 * mirror `services/notify/transport.ts`'s own pair — a full module swap, not
 * a mocked `fetch`, so a test can drive "the provider fails" or "the
 * provider times out" without any network call at all. **No test, and no
 * manual QA, may call the real api.callmebot.com.**
 */
import { env } from '../../env';

const CALLMEBOT_DEFAULT_BASE_URL = 'https://api.callmebot.com/whatsapp.php';

/** 5 seconds, per the owner's spec. */
export const WHATSAPP_ALERT_TIMEOUT_MS = 5000;

/** One try, one retry — never more. */
export const WHATSAPP_ALERT_MAX_ATTEMPTS = 2;

/** What `sendStaffWhatsApp()` delegates to — the real provider, or a test's swap-in. */
export interface StaffWhatsAppSender {
  /** Resolves to whether the message was accepted. Never rejects. */
  send(text: string, to: string): Promise<boolean>;
}

function baseUrl(): string {
  return env.CALLMEBOT_BASE_URL?.trim() || CALLMEBOT_DEFAULT_BASE_URL;
}

async function requestOnce(text: string, to: string, apiKey: string): Promise<boolean> {
  const url =
    `${baseUrl()}?phone=${encodeURIComponent(to)}` +
    `&text=${encodeURIComponent(text)}&apikey=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(WHATSAPP_ALERT_TIMEOUT_MS) });
  return response.ok;
}

/**
 * The retry loop, taking the API key as a PARAMETER rather than reading
 * `env` itself — mirrors `services/notify/sms.ts`'s own
 * `selectSmsProvider(configured)`: `env.CALLMEBOT_API_KEY` is read once at
 * import time and cannot be flipped mid-suite, so a test that wants to drive
 * "one failure then a success" or "two failures" exercises THIS function
 * directly, with a fake key and a mocked `fetch`, rather than the module's
 * own env-coupled `realSender`.
 *
 * One retry, immediately, no backoff. Never throws — every `requestOnce`
 * failure (a non-OK response or a thrown error, including the timeout
 * above's `AbortSignal`) is caught and counted as one of
 * {@link WHATSAPP_ALERT_MAX_ATTEMPTS}.
 */
export async function sendWithRetry(text: string, to: string, apiKey: string): Promise<boolean> {
  let lastErrorName: string | null = null;
  for (let attempt = 1; attempt <= WHATSAPP_ALERT_MAX_ATTEMPTS; attempt += 1) {
    try {
      if (await requestOnce(text, to, apiKey)) return true;
      lastErrorName = 'non-OK response';
    } catch (error) {
      lastErrorName = error instanceof Error ? error.name : typeof error;
    }
  }
  console.warn(
    `[whatsapp-alert] send failed after ${WHATSAPP_ALERT_MAX_ATTEMPTS} attempt(s) (${lastErrorName})`,
  );
  return false;
}

/**
 * The real provider. Not exported — `sendStaffWhatsApp()` below is the one
 * entry point, so there is exactly one place the "never throws" contract has
 * to be kept.
 */
const realSender: StaffWhatsAppSender = {
  async send(text, to) {
    const apiKey = env.CALLMEBOT_API_KEY?.trim();
    if (!apiKey) {
      // Unconfigured is the default and the intent — see `env.ts`'s own note.
      console.warn('[whatsapp-alert] not sent — CALLMEBOT_API_KEY is not configured');
      return false;
    }
    return sendWithRetry(text, to, apiKey);
  },
};

let senderOverride: StaffWhatsAppSender | null = null;

/** Test-only: swap the whole sender, so no test ever reaches `fetch`. */
export function setStaffWhatsAppSenderForTests(sender: StaffWhatsAppSender): void {
  senderOverride = sender;
}

export function resetStaffWhatsAppSenderForTests(): void {
  senderOverride = null;
}

/**
 * Sends one staff WhatsApp alert. Never throws, never rejects — resolves
 * `false` for every failure (no key configured, timeout, non-OK response,
 * network error), `true` once CallMeBot has accepted the message.
 */
export async function sendStaffWhatsApp(text: string, to: string): Promise<boolean> {
  try {
    return await (senderOverride ?? realSender).send(text, to);
  } catch (error) {
    const kind = error instanceof Error ? error.name : typeof error;
    console.warn(`[whatsapp-alert] send failed (${kind})`);
    return false;
  }
}

/** Whether a `whatsapp`/`both` channel could actually send anything — the server key only, never the key itself. */
export function isCallMeBotConfigured(): boolean {
  return Boolean(env.CALLMEBOT_API_KEY?.trim());
}
