/**
 * `sendStaffAlert()` — the one router for every staff-facing alert (owner
 * decision 2026-11-30): a new trip request, a booking held, a receipt
 * uploaded. Reads `settings.staff_alerts` (never throwing — see
 * `content/settings.ts`'s `readStaffAlertsSettings()`) and sends email,
 * WhatsApp, or both, per the admin's own choice.
 *
 * **Guest-facing email is untouched.** This module only ever wraps a STAFF
 * notification — the existing office mails
 * (`sendInquiryOfficeMail`/`admin_receipt_to_verify`) — never a guest's
 * `booking_confirmed`/`receipt_received`/etc. Its callers pass the office
 * send as a callback so this module never has to know which `NotifyEvent` or
 * bespoke sender a given alert happens to use.
 *
 * **"Booking held" has no office EMAIL today** — `checkout.createHold` /
 * `createHoldTransfer` never sent one before this task, and 1B's own rule is
 * "wire EXISTING staff notifications". Adding a ninth `NotifyEvent` here
 * would be a brand-new office email that appears the moment anyone deploys
 * this, which is the opposite of "nothing changes on deploy" for the
 * email-default channel. So this alert is WhatsApp-only: its caller passes
 * `sendEmail = async () => {}`, a documented no-op, and the `email`/`both`
 * email half of the routing below is therefore a no-op for this one kind by
 * design, not an oversight.
 *
 * **Never throws.** Every call site fires this AFTER its own transaction has
 * committed, exactly like `notify()` — a failed alert must never retroactively
 * fail the booking, the inquiry or the receipt it is reporting.
 *
 * **Never logs the number, the text, or any URL.** Only the alert's kind and
 * an error's TYPE — the same discipline `notify()` and `whatsapp-alert.ts`
 * both already follow.
 */
import { eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import { formatPeso, manilaCivilDate } from '@rg/shared';
import { readStaffAlertsSettings } from '../../content/settings';
import { getDb } from '../../db/client';
import {
  bookings,
  bookingTransferDetails,
  transferPlaces,
  transferRoutes,
  tours,
  vehicleTypes,
} from '../../db/schema';
import { env } from '../../env';
import { transferTitle } from '../transfers/display';
import { sendStaffWhatsApp } from './whatsapp-alert';

export type StaffAlertKind = 'trip_request' | 'booking_held' | 'receipt_uploaded';

interface TripRequestAlertData {
  kind: 'trip_request';
  firstName: string;
  route: string;
  date: string;
  /** The office mail this alert may fall back to or send alongside WhatsApp — `sendInquiryOfficeMail`, already called. */
  sendEmail: () => Promise<void>;
}

interface BookingHeldAlertData {
  kind: 'booking_held';
  ref: string;
  route: string;
  date: string;
  vehicle: string | null;
  totalCentavos: number;
}

interface ReceiptUploadedAlertData {
  kind: 'receipt_uploaded';
  ref: string;
  amountCentavos: number;
  /** The office mail this alert may fall back to or send alongside WhatsApp — `notify('admin_receipt_to_verify', …)`. */
  sendEmail: () => Promise<void>;
}

type StaffAlertData = TripRequestAlertData | BookingHeldAlertData | ReceiptUploadedAlertData;

function baseUrl(): string {
  return env.PUBLIC_BASE_URL.replace(/\/+$/, '');
}

/** The exact three sentences the owner specified — short, no guest email/phone, no amounts beyond the total. */
function buildText(data: StaffAlertData): string {
  switch (data.kind) {
    case 'trip_request':
      return (
        `New trip request — ${data.firstName}, ${data.route} on ${data.date}. ` +
        `Open: ${baseUrl()}/admin/trip-requests`
      );
    case 'booking_held': {
      const vehiclePart = data.vehicle === null ? '' : `, ${data.vehicle}`;
      return (
        `Booking held — ${data.ref}, ${data.route}, ${data.date}${vehiclePart}, ` +
        `total ${formatPeso(data.totalCentavos)}. Open: ${baseUrl()}/admin/bookings/${data.ref}`
      );
    }
    case 'receipt_uploaded':
      return (
        `Receipt uploaded — ${data.ref}, ${formatPeso(data.amountCentavos)}. ` +
        `Check: ${baseUrl()}/admin/payments`
      );
  }
}

/**
 * The routing logic, taking the resolved `staff_alerts` block as a
 * PARAMETER — mirrors `whatsapp-alert.ts`'s own `sendWithRetry(…, apiKey)`:
 * `settings.staff_alerts.channel` can be 'whatsapp'/'both' only when
 * `CALLMEBOT_API_KEY` is set (`staffAlertsRefusalReason`), which this test
 * environment never has, so a test that wants to drive the WhatsApp or
 * "fall back to email" branches calls THIS function directly with a
 * hand-built block, rather than `sendStaffAlert()`, which always resolves a
 * real (necessarily `'email'`-only, here) settings row.
 *
 * `sendEmail` is the caller's own, already-existing office send (a no-op for
 * `booking_held` — see this file's header).
 *
 * **WhatsApp-failure fallback** (1B's own rule): when the channel is
 * `'whatsapp'` alone and the send fails, this falls back to `sendEmail()` and
 * logs that it did — so an office that chose WhatsApp-only is never left
 * silent because of one dropped request. `'both'` already sent the email, so
 * there is nothing to fall back to; `'email'` never attempted WhatsApp at all.
 */
export async function routeStaffAlert(
  block: { channel: 'email' | 'whatsapp' | 'both'; whatsappNumber: string },
  data: StaffAlertData,
): Promise<void> {
  const wantsWhatsApp = block.channel === 'whatsapp' || block.channel === 'both';
  const wantsEmail = block.channel === 'email' || block.channel === 'both';

  let whatsappOk = false;
  if (wantsWhatsApp) {
    whatsappOk = await sendStaffWhatsApp(buildText(data), block.whatsappNumber);
    if (!whatsappOk) {
      console.warn(`[staff-alerts] WhatsApp send failed for ${data.kind}`);
    }
  }

  if (wantsEmail) {
    await sendEmailFor(data);
  } else if (block.channel === 'whatsapp' && !whatsappOk) {
    console.warn(`[staff-alerts] falling back to email for ${data.kind} after WhatsApp failure`);
    await sendEmailFor(data);
  }
}

/**
 * Sends one staff alert through whichever channel(s) `settings.staff_alerts`
 * names. Never throws — see `routeStaffAlert()` above for the actual
 * routing/fallback logic this wraps.
 */
export async function sendStaffAlert(data: StaffAlertData): Promise<void> {
  try {
    const block = await readStaffAlertsSettings();
    await routeStaffAlert(block, data);
  } catch (error) {
    const kind = error instanceof Error ? error.name : typeof error;
    console.error(`[staff-alerts] could not process the ${data.kind} alert (${kind})`);
  }
}

/**
 * Dispatches to the caller's own office-email callback. Each caller already
 * knows how to send its own office mail (`sendInquiryOfficeMail`,
 * `notify('admin_receipt_to_verify', …)`) — this module only decides WHETHER
 * to call it, never HOW, so it never has to import `routers/public/inquiries.ts`
 * or `routers/receipts.ts` (a `services/` module importing a `routers/` one
 * would be the dependency pointing the wrong way). `booking_held` has no
 * callback at all (see header) — nothing to call.
 */
async function sendEmailFor(data: StaffAlertData): Promise<void> {
  switch (data.kind) {
    case 'trip_request':
      return data.sendEmail();
    case 'receipt_uploaded':
      return data.sendEmail();
    case 'booking_held':
      return; // No office email exists for this alert — see this file's header.
  }
}

/**
 * The booking-held alert's own data read, called by `routers/public/checkout.ts`
 * AFTER `createHold()`/`createHoldTransfer()`'s transaction has committed —
 * a fresh, plain read, never through the hold's own transaction handle.
 *
 * Mirrors `admin.bookings.list`'s own route-label join
 * (`routers/admin/bookings.ts`): LEFT on `tours`, `transferRoutes`, the two
 * aliased `transferPlaces` and `bookingTransferDetails`, because a transfer
 * booking's `tourId` is NULL and an inner join would drop it (CLAUDE.md,
 * BUG-class). `transferTitle()` cannot tell a tour from a routeless transfer
 * on its own, so this reads `tourId` first and only calls it for a transfer.
 */
const fromPlace = alias(transferPlaces, 'staffAlertFromPlace');
const toPlace = alias(transferPlaces, 'staffAlertToPlace');

export async function sendBookingHeldAlert(bookingId: number): Promise<void> {
  try {
    const [row] = await getDb()
      .select({
        ref: bookings.ref,
        tourId: bookings.tourId,
        tourTitle: tours.title,
        tourDate: bookings.tourDate,
        totalCentavos: bookings.totalCentavos,
        vehicleName: vehicleTypes.name,
        fromPlaceName: fromPlace.name,
        toPlaceName: toPlace.name,
        direction: bookingTransferDetails.direction,
        customRouteDescription: bookingTransferDetails.customRouteDescription,
      })
      .from(bookings)
      .leftJoin(tours, eq(tours.id, bookings.tourId))
      .leftJoin(vehicleTypes, eq(vehicleTypes.id, bookings.vehicleTypeId))
      .leftJoin(transferRoutes, eq(transferRoutes.id, bookings.routeId))
      .leftJoin(fromPlace, eq(fromPlace.id, transferRoutes.fromPlaceId))
      .leftJoin(toPlace, eq(toPlace.id, transferRoutes.toPlaceId))
      .leftJoin(bookingTransferDetails, eq(bookingTransferDetails.bookingId, bookings.id))
      .where(eq(bookings.id, bookingId))
      .limit(1);
    if (!row) return;

    const route =
      row.tourId !== null
        ? (row.tourTitle ?? 'Tour')
        : transferTitle({
            fromName: row.fromPlaceName,
            toName: row.toPlaceName,
            direction: row.direction,
            customRouteDescription: row.customRouteDescription,
          });

    await sendStaffAlert({
      kind: 'booking_held',
      ref: row.ref,
      route,
      date: manilaCivilDate(row.tourDate),
      vehicle: row.vehicleName,
      totalCentavos: row.totalCentavos,
    });
  } catch (error) {
    const kind = error instanceof Error ? error.name : typeof error;
    console.error(`[staff-alerts] could not load booking-held alert data (${kind})`);
  }
}
