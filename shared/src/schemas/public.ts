/**
 * Zod input schemas for the public tRPC read queries (Task 1.6). Shared
 * between client and server so the client's call sites get the same
 * validation shape as the server enforces.
 *
 * Task 1.7 adds the mutation inputs (`inquiries.create`,
 * `newsletter.subscribe`) to this same module.
 */
import { z } from 'zod';
import { INQUIRY_TYPES } from '../packages-admin';
import { QUOTE_POPUP_CHANNELS, QUOTE_POPUP_SOURCE } from '../quote-popup';

/** Shared with the superRefine below — kept as named schemas so their exact messages/paths survive the move out of top-level `.min()`/`.email()` calls. */
const requiredInquiryNameSchema = z.string().min(1).max(160);
const requiredInquiryEmailSchema = z.email('Enter a valid email address.').max(200);

export const toursListInput = z.object({
  /** Destination slug. Omit to list every active tour. */
  destination: z.string().min(1).optional(),
});

export const toursBySlugInput = z.object({
  slug: z.string().min(1),
});

export const packagesBySlugInput = z.object({
  slug: z.string().min(1),
});

export const reviewsPublishedInput = z.object({
  /** Default 6, max 50 — a review list is never an unbounded feed. */
  limit: z.number().int().min(1).max(50).default(6),
  tourId: z.number().int().positive().optional(),
});

export const inquiryInput = z
  .object({
    // Reads `INQUIRY_TYPES` rather than repeating the literal — a second,
    // hand-copied enum is exactly how this list drifts from the admin side's.
    type: z.enum(INQUIRY_TYPES),
    packageId: z.number().int().positive().optional(),
    /**
     * The `transfer_custom` fields (transfers-launch plan §6, task T17).
     * Optional here the same way `packageId` above is optional for every type
     * that isn't `package` — the form decides which boxes it shows for which
     * type; this schema just gives each one a validated place to land.
     */
    requestedDate: z.iso.date().optional(),
    pax: z.number().int().positive().max(50).optional(),
    routeDescription: z.string().trim().min(1).max(300).optional(),
    /**
     * `name`/`email`/`consent` are optional HERE and re-validated by the
     * `superRefine` below, which skips them entirely for exactly one case:
     * the "Get a fixed quote" popup's WhatsApp channel (owner decision
     * 2026-12-01) — see `isQuotePopupWhatsapp` there. Every other caller
     * (every existing form, and the popup's own Email channel) gets the
     * IDENTICAL rule this used to enforce as plain top-level validators —
     * same messages, same field paths.
     */
    name: z.string().max(160).optional(),
    email: z.string().max(200).optional(),
    phone: z.string().max(40).optional(),
    message: z.string().min(1).max(5000),
    consent: z.boolean().optional(),
    /**
     * Cloudflare Turnstile (Task 13; widened by owner decision 2026-11-11,
     * Task 1A to `contact`+`transfer_custom`; widened again by owner decision
     * 2026-11-11, follow-up, to EVERY inquiry type including `package`).
     * `package` now has its own widget on both of its forms (PackagesSection
     * and PackageInquiryForm), so the gate is checked server-side for every
     * `input.type` with no exclusion left. Optional here rather than
     * required at the schema level because the check itself is feature-
     * flagged (`verifyTurnstile()` is a no-op, returning `true`, whenever
     * `TURNSTILE_ENABLED !== '1'`) — a required field would break every
     * submission whenever the feature is switched off.
     */
    turnstileToken: z.string().optional(),
    /**
     * "Get a fixed quote" popup (owner decision 2026-12-01). `source` marks
     * the request as coming from the popup; `preferredChannel` is which of
     * WhatsApp/Email the guest picked. Both optional — every pre-existing
     * caller omits them and gets the pre-existing rule untouched.
     */
    source: z.literal(QUOTE_POPUP_SOURCE).optional(),
    preferredChannel: z.enum(QUOTE_POPUP_CHANNELS).optional(),
  })
  .superRefine((data, ctx) => {
    /**
     * The ONE exemption (owner decision 2026-12-01): a quote-popup request
     * sent on the WhatsApp channel collects no name, email, phone or
     * consent at all — the popup shows none of those boxes on that path,
     * and nothing here may fabricate a consent the guest never gave. Every
     * other request (including the popup's own Email channel) keeps the
     * original, unconditional rule below, byte-for-byte.
     */
    const isQuotePopupWhatsapp =
      data.source === QUOTE_POPUP_SOURCE && data.preferredChannel === 'whatsapp';
    if (isQuotePopupWhatsapp) return;

    const name = requiredInquiryNameSchema.safeParse(data.name);
    if (!name.success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['name'],
        message: name.error.issues[0]?.message ?? 'Name is required.',
      });
    }

    const email = requiredInquiryEmailSchema.safeParse(data.email);
    if (!email.success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: email.error.issues[0]?.message ?? 'Enter a valid email address.',
      });
    }

    /**
     * RA 10173 (Data Privacy Act) consent checkbox. A `false` or missing
     * value fails validation here, before the router ever runs, so a
     * non-consenting submission is never stored.
     */
    if (data.consent !== true) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['consent'],
        message: 'Consent is required',
      });
    }
  });

export const newsletterInput = z.object({
  // .max(200) matches the `varchar(200)` email column (round 1 review, I4).
  // Custom message for the same reason `inquiryInput` above carries one.
  email: z.email('Enter a valid email address.').max(200),
  /**
   * Cloudflare Turnstile (sign-up coupons plan, Task 1B-ii), matching
   * `inquiryInput`'s own field exactly — see its doc comment just above.
   * Optional here for the same reason: the check itself is feature-flagged
   * (`verifyTurnstile()` is a no-op, returning `true`, whenever
   * `TURNSTILE_ENABLED !== '1'`), so a required field would break every
   * submission whenever the feature is switched off.
   */
  turnstileToken: z.string().optional(),
});

export type ToursListInput = z.infer<typeof toursListInput>;
export type ToursBySlugInput = z.infer<typeof toursBySlugInput>;
export type PackagesBySlugInput = z.infer<typeof packagesBySlugInput>;
export type ReviewsPublishedInput = z.infer<typeof reviewsPublishedInput>;
export type InquiryInput = z.infer<typeof inquiryInput>;
export type NewsletterInput = z.infer<typeof newsletterInput>;
