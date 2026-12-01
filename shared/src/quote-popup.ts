/**
 * "Get a fixed quote" popup (owner decision 2026-12-01). The `inquiries`
 * table has no column for source/channel/trip-detail fields and this task
 * takes no migration, so everything beyond the table's existing
 * name/email/phone/requestedDate/pax/routeDescription columns is carried
 * inside the existing `message` text column, behind the ONE sentinel this
 * module owns — `withQuotePopupSentinel()` writes it, `parseQuotePopupMessage()`
 * reads it back. Nothing else in the codebase may hand-roll either half.
 */
import { z } from 'zod';

export const QUOTE_POPUP_SOURCE = 'quote_popup' as const;

export const QUOTE_POPUP_CHANNELS = ['whatsapp', 'email'] as const;
export type QuotePopupChannel = (typeof QUOTE_POPUP_CHANNELS)[number];

export const QUOTE_POPUP_TRIP_TYPES = ['one_way', 'return', 'day_use'] as const;
export type QuotePopupTripType = (typeof QUOTE_POPUP_TRIP_TYPES)[number];

/** Labels for the popup's own "Trip type" select — distinct from `TransferProductType`, which has no "Return". */
export const QUOTE_POPUP_TRIP_TYPE_LABELS: Record<QuotePopupTripType, string> = {
  one_way: 'One-way',
  return: 'Return',
  day_use: 'Day use',
};

/**
 * The WhatsApp channel collects no name, email, phone or consent (owner
 * decision 2026-12-01: "no consent was given and no personal data is
 * stored"). `inquiries.name`/`email` are still `NOT NULL`, so these two
 * fixed, non-personal placeholder strings satisfy the column — never a
 * guest's real or inferred identity. Exported (not just server-local) so
 * the admin inbox can recognise them and hide the "Reply by email" control
 * rather than linking to an address that cannot receive mail.
 */
export const QUOTE_POPUP_WHATSAPP_PLACEHOLDER_NAME =
  'WhatsApp quote request (no contact info collected)';
/** `.invalid` is the RFC 2606 reserved pseudo-TLD for exactly this — a syntactically-valid address that is deliberately undeliverable. */
export const QUOTE_POPUP_WHATSAPP_PLACEHOLDER_EMAIL = 'quote-popup-whatsapp@travelsugbo.invalid';

const SENTINEL_PATTERN = /^\[\[quote_popup:(whatsapp|email)\]\]\n?/;

/** Prefixes a composed message body with the source+channel sentinel. The one writer. */
export function withQuotePopupSentinel(channel: QuotePopupChannel, body: string): string {
  return `[[quote_popup:${channel}]]\n${body}`;
}

/**
 * Reads the sentinel back off a stored `inquiries.message`, if present, and
 * strips it from the message returned to the admin screen — a guest's own
 * text never carries this literal bracket syntax (it's written by the popup
 * alone), so a false match is not a realistic concern. The one reader.
 */
export function parseQuotePopupMessage(message: string): {
  source: typeof QUOTE_POPUP_SOURCE | null;
  preferredChannel: QuotePopupChannel | null;
  message: string;
} {
  const match = SENTINEL_PATTERN.exec(message);
  if (!match) return { source: null, preferredChannel: null, message };
  return {
    source: QUOTE_POPUP_SOURCE,
    preferredChannel: match[1] as QuotePopupChannel,
    message: message.slice(match[0].length),
  };
}

/**
 * The popup's own trip-detail lines — Trip/Pickup/Drop-off/Date/Vehicle/
 * Flight/Bags/Notes — composed into the SAME "drop a line whose value is
 * blank" convention `client/src/lib/tokens.ts` uses for `{{token}}`
 * templates, by hand rather than through that helper: these are plain
 * labelled lines, not `{{token}}` substitutions, so reusing it would mean
 * writing `{{trip}}`-shaped text just to immediately render it — this is
 * the simpler of the two shapes, not a second copy of the token helper's
 * job.
 */
export function composeQuotePopupBody(fields: {
  tripType?: string;
  pickup?: string;
  dropoff?: string;
  date?: string;
  vehicle?: string;
  flight?: string;
  bags?: string;
  notes?: string;
}): string {
  const lines: Array<[string, string | undefined]> = [
    ['Trip', fields.tripType],
    ['Pickup', fields.pickup],
    ['Drop-off', fields.dropoff],
    ['Date', fields.date],
    ['Vehicle', fields.vehicle],
    ['Flight', fields.flight],
    ['Bags', fields.bags],
    ['Notes', fields.notes],
  ];
  return lines
    .filter(([, value]) => value !== undefined && value.trim() !== '')
    .map(([label, value]) => `${label}: ${value!.trim()}`)
    .join('\n');
}

export const quotePopupChannelSchema = z.enum(QUOTE_POPUP_CHANNELS);
export const quotePopupTripTypeSchema = z.enum(QUOTE_POPUP_TRIP_TYPES);
