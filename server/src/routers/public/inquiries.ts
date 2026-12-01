import {
  inquiryInput,
  QUOTE_POPUP_SOURCE,
  QUOTE_POPUP_WHATSAPP_PLACEHOLDER_EMAIL,
  QUOTE_POPUP_WHATSAPP_PLACEHOLDER_NAME,
  withQuotePopupSentinel,
} from '@rg/shared';
import { TRPCError } from '@trpc/server';
import { readSettingBlock } from '../../content/settings';
import { getDb } from '../../db/client';
import { inquiries } from '../../db/schema';
import { sendInquiryAckMail, sendInquiryOfficeMail } from '../../services/notify';
import type { InquiryMailFields } from '../../services/notify/inquiry';
import { sendStaffAlert } from '../../services/notify/staff-alerts';
import { verifyTurnstile, turnstileRefusedError } from '../../services/turnstile';
import { publicProcedure, router } from '../../trpc';

/**
 * Office notification + guest acknowledgement (owner decision 2026-11-11,
 * Task 1C). Called AFTER the insert above has already committed, never
 * before and never if it threw — a mail failure must not retroactively
 * undo a row that is already written.
 *
 * Wrapped in its own try/catch even though both senders below cannot throw
 * — `readSettingBlock('contact')` can, and a settings read going bad must
 * not turn an already-stored inquiry into a 500 for the guest. Mirrors
 * `routers/receipts.ts`'s own `sendReceiptNotices` for the identical
 * reason.
 */
async function sendInquiryNotices(
  fields: InquiryMailFields,
  now: Date,
  options: { skipAck: boolean },
): Promise<void> {
  try {
    const contact = await readSettingBlock('contact');
    // Office notification: uncapped, sent on every inquiry — now routed
    // through `sendStaffAlert()` (owner decision 2026-11-30) so the office
    // gets it by email, WhatsApp, or both, per `settings.staff_alerts`. The
    // default channel is `'email'`, so a deployment with no `staff_alerts`
    // row sends exactly the email this always sent — nothing changes.
    await sendStaffAlert({
      kind: 'trip_request',
      firstName: fields.name.trim().split(/\s+/)[0] ?? fields.name,
      route: fields.routeDescription ?? 'custom',
      date: fields.requestedDate ?? 'flexible dates',
      sendEmail: async () => {
        // Defensive check on `contact.email`, same as `receipts.ts`'s own.
        if (!contact.email) return;
        await sendInquiryOfficeMail(contact.email, fields);
      },
    });
    /*
     * Guest acknowledgement: rate-capped inside `sendInquiryAckMail` itself
     * (one per email per hour) — a capped request still reaches here having
     * already sent the office notification above, and returns without
     * sending a second ack.
     *
     * Skipped outright for the quote popup's WhatsApp channel (owner
     * decision 2026-12-01): that request's `email` is the fixed, non-
     * deliverable placeholder (`QUOTE_POPUP_WHATSAPP_PLACEHOLDER_EMAIL`),
     * never a guest's own address — sending to it would just log a bounce.
     */
    if (!options.skipAck) {
      await sendInquiryAckMail(fields.email, fields.name, now);
    }
  } catch (error) {
    const kind = error instanceof Error ? error.name : typeof error;
    console.error(`[inquiries] could not send the inquiry notices (${kind})`);
  }
}

export const inquiriesRouter = router({
  /**
   * Contact / package inquiry form. `inquiryInput`'s `consent` field
   * (RA 10173) rejects anything but `true` before this ever runs — a
   * non-consenting submission fails validation and never reaches the
   * database. Never log `input` here: name/email/phone/message are
   * personal data under the Data Privacy Act and the spec restricts
   * personal data to admin-only access.
   */
  create: publicProcedure.input(inquiryInput).mutation(async ({ input, ctx }) => {
    // Cloudflare Turnstile (Task 13; widened by owner decision 2026-11-11,
    // Task 1A, to `contact`+`transfer_custom`; widened AGAIN by owner
    // decision 2026-11-11, follow-up, to EVERY inquiry type). 1A had
    // deliberately excluded `package` because neither of its two forms
    // (PackagesSection.tsx, PackageInquiryForm.tsx) rendered a
    // TurnstileWidget yet — gating it then would have refused every package
    // inquiry outright. The owner has since reviewed that exclusion and
    // overridden it directly: both package forms now carry their own
    // widget, so there is no longer a reason for `package` to be the one
    // type this check skips. The gate is unconditional again, exactly as it
    // was right after the first widening and before the `package`
    // exclusion existed — every `input.type` is checked, with no deny-list
    // left to maintain. A future 4th inquiry type is gated by default
    // (fail-closed) the same way; it needs its own widget before launch,
    // not an exclusion here.
    if (!(await verifyTurnstile({ token: input.turnstileToken, remoteIp: ctx.req.ip }))) {
      throw turnstileRefusedError();
    }
    const db = getDb();
    // One clock read at the request boundary, passed down to the ack mail's
    // rate cap — never read inside that layer. See `sendInquiryNotices`.
    const now = new Date();

    /*
     * "Get a fixed quote" popup (owner decision 2026-12-01). The WhatsApp
     * channel is the one case `inquiryInput`'s own `superRefine` exempts
     * from name/email/consent — resolved here, once, so the DB row, the
     * office mail and the ack-mail gate below all agree. `message` carries
     * the source+channel sentinel so the admin inbox can read it back
     * later; there is no column for either on this table (no migration —
     * see `shared/src/quote-popup.ts`).
     */
    const isQuotePopup = input.source === QUOTE_POPUP_SOURCE;
    const isWhatsappNoContact = isQuotePopup && input.preferredChannel === 'whatsapp';
    const name = isWhatsappNoContact ? QUOTE_POPUP_WHATSAPP_PLACEHOLDER_NAME : input.name!;
    const email = isWhatsappNoContact ? QUOTE_POPUP_WHATSAPP_PLACEHOLDER_EMAIL : input.email!;
    // The DB row carries the sentinel (so the admin inbox can read the
    // source+channel back later); the office/ack mail below renders the
    // CLEAN message — a guest-facing or staff-facing mail must never show
    // this internal bracket syntax.
    const storedMessage = isQuotePopup
      ? withQuotePopupSentinel(input.preferredChannel!, input.message)
      : input.message;

    try {
      await db.insert(inquiries).values({
        type: input.type,
        packageId: input.packageId,
        requestedDate: input.requestedDate,
        pax: input.pax,
        routeDescription: input.routeDescription,
        name,
        email,
        phone: input.phone,
        message: storedMessage,
        status: 'new',
      });
    } catch (err) {
      // Round 1 review (I3): an unrecognized insert failure must not
      // rethrow raw driver detail to a public caller. `cause` is attached
      // for server-side debugging only — tRPC's default error formatter
      // does not include it in the response.
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Could not complete the request.',
        cause: err,
      });
    }

    // Task 1C: office notification + guest acknowledgement, AFTER the
    // insert above has committed — never before, never on a thrown insert.
    await sendInquiryNotices(
      {
        type: input.type,
        name,
        email,
        phone: input.phone,
        requestedDate: input.requestedDate,
        pax: input.pax,
        routeDescription: input.routeDescription,
        message: input.message,
      },
      now,
      { skipAck: isWhatsappNoContact },
    );

    return { ok: true as const };
  }),
});
