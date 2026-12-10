import { Clock, Facebook, Mail, MapPin, Phone } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ViberGlyph, WhatsAppGlyph } from '@/components/common/BrandGlyphs';
import { useConsent } from '@/lib/consent/useConsent';
import { useShowCallNumbers } from '@/lib/contact-visibility';
import {
  BUILT_BY,
  footerTagline,
  phoneViberLink,
  phoneWhatsappLink,
  SITE,
  telLink,
  visibleNav,
} from '@/lib/site';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';

/**
 * One line of reserved height for the hours row while `settings.get` is in
 * flight (BUG-100). A non-breaking space, built from its code point rather
 * than written as a string: Prettier rewrites a U+00A0 escape sequence into
 * the raw character, which is then invisible in the source and
 * indistinguishable from an ordinary space to the next person editing this
 * file.
 */
const RESERVED_LINE = String.fromCharCode(160);

/**
 * Icon-only WhatsApp/Viber buttons beside the primary phone number (spec
 * task 2.10A). Same shape as ContactSection's ChatIcon: the brand colour
 * lives only on this circle, behind the glyph, never behind visible text.
 * The caption below is the "visible wording outside the pill" the brand
 * rule requires — it is `aria-hidden` because the link's own `aria-label`
 * is already the accessible name; without that, a screen reader would
 * announce the button twice. 44px (`size-11`) meets the project's tap
 * target floor; `.press-brand` matches the other brand-colour pills' press
 * feedback (FloatingWhatsApp, ContactSection).
 */
function ChatButton({
  tone,
  href,
  label,
  external,
  children,
}: {
  tone: 'whatsapp' | 'viber';
  href: string;
  label: string;
  external?: boolean;
  children: ReactNode;
}) {
  return (
    <span className="inline-flex flex-col items-center gap-1">
      <a
        href={href}
        {...(external ? { target: '_blank', rel: 'noreferrer noopener' } : {})}
        aria-label={label}
        className={cn(
          'press-brand focus-visible:ring-brand-gold-400 flex size-11 shrink-0 items-center justify-center rounded-full text-white transition-[transform,box-shadow,background-color] duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2',
          tone === 'whatsapp' ? 'bg-whatsapp hover:bg-whatsapp-pressed' : 'bg-viber',
        )}
      >
        {children}
      </a>
      <span aria-hidden="true" className="text-brand-blue-300 text-[10px] font-medium">
        {tone === 'whatsapp' ? 'WhatsApp' : 'Viber'}
      </span>
    </span>
  );
}

export default function SiteFooter() {
  /**
   * Permits (spec task 6G, now the admin-managed list of Task 1A/1C) and
   * payment methods (6F) both come from `settings.get` now, rather than the
   * static `SITE.permits`/`SITE.paymentMethods` arrays this used to render —
   * `settings.paymentMethods` is already enabled-only and sorted
   * (`resolvePaymentMethods`, server/src/content/settings.ts), so these
   * chips and FaqSection's payment-methods answer can never show a different
   * set of methods; see PAYMENT_METHODS_QUESTION in FaqSection.tsx.
   * `settings.permits` is likewise already resolved server-side
   * (`resolvePermits`) to only the items an admin has switched to show AND
   * given a real number — there is no hidden-but-present data on the wire,
   * so nothing here re-filters it. Defaults below cover only the brief gap
   * before the query resolves — not a real "no settings" state, since
   * `readSettings()` throws rather than omitting a key.
   */
  const { reopen: reopenCookieSettings } = useConsent();
  const { data: settings } = trpc.settings.get.useQuery();
  const { data: transferRoutes } = trpc.transferRoutes.list.useQuery();
  // Owner decision 2026-11-27 ("hide call numbers"): the owner works at sea
  // and cannot take calls/SMS. See @/lib/contact-visibility for the default.
  const showCallNumbers = useShowCallNumbers();
  const permits = settings?.permits ?? [];
  // `show_tours` gate (transfers-launch plan, Task T16) — see `visibleNav`'s
  // own comment. Hidden by default before this resolves, same as SiteHeader.
  const showTours = settings?.showTours ?? false;
  const nav = visibleNav(showTours, settings?.hasRealReviews ?? false);
  const paymentMethods = settings?.paymentMethods ?? [];
  /**
   * Bug 1C: the footer used to claim "Payments processed securely by
   * PayMongo" unconditionally, even on a box where PayMongo isn't
   * configured and only manual QR transfer is enabled. Gated the same way
   * `PaymentOptions.tsx` gates its own three payment states — on the
   * server-computed `onlinePaymentEnabled`/`manualTransferEnabled` booleans,
   * `=== true` so the brief pre-resolution gap (`settings` still
   * undefined) reads as neither enabled rather than guessing "yes".
   */
  const onlineEnabled = settings?.onlinePaymentEnabled === true;
  const manualEnabled = settings?.manualTransferEnabled === true;
  /** BUG-100 — same source as ContactSection's hours. See the Clock row below. */
  const hoursNote = settings?.contact.hoursNote ?? null;
  // Settings-driven, never a hardcoded copy from @/lib/site (owner spec,
  // 2026-11-28, Task 1A).
  const phoneTel = settings?.contact.phoneTel ?? '';
  const phoneDisplay = settings?.contact.phoneDisplay ?? '';
  const altPhoneTel = settings?.contact.altPhoneTel ?? '';
  const altPhoneDisplay = settings?.contact.altPhoneDisplay ?? '';
  const whatsapp = settings?.contact.whatsapp ?? '';
  const viber = settings?.contact.viber ?? '';

  /**
   * Every /transfers/:slug page — the FORWARD half of the sitemap's URLs
   * only (owner decision D3, 2026-12-10, route-links batch — overriding
   * this task's original brief, which also listed each reverseEnabled
   * route's reverse page here). A reverse route page stays reachable from
   * its own forward page's cross-link and from /transfer's hub, so nothing
   * here is actually unreachable; the footer just doesn't double every row.
   *
   * Real <a href> via <Link>, never onClick navigation: a crawler follows
   * the href and nothing else. Empty until the query resolves, and the
   * whole column is omitted when there is nothing to list — a footer
   * heading with no items under it is the same mistake the Accreditation
   * column above already avoids.
   */
  const routeLinks = (transferRoutes ?? []).map((route) => ({
    href: `/transfers/${route.slug}`,
    label: `${route.fromPlace.name} to ${route.toPlace.name}`,
  }));

  return (
    <footer className="bg-brand-blue-950 text-brand-blue-100 mt-16">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-5 lg:px-8">
        <div className="lg:col-span-2">
          <img
            src="/brand/travelsugbo-logo-horizontal-white.png"
            srcSet="/brand/travelsugbo-logo-horizontal-white.png 1x, /brand/travelsugbo-logo-horizontal-white@2x.png 2x"
            width={225}
            height={64}
            alt={SITE.name}
            className="h-8 w-auto"
          />
          <p className="text-brand-blue-100 mt-3 text-base font-medium sm:text-sm">{SITE.motto}</p>
          <p className="text-brand-blue-200 mt-2 max-w-sm text-base sm:text-sm">
            {footerTagline(settings?.contact.tagline, showTours)}
          </p>

          <ul className="mt-6 space-y-2 text-base sm:text-sm">
            {/* Primary line (owner decision 2026-11-11, 1B — WhatsApp/Viber
                moved to the alternate line below; owner decision 2026-11-11,
                follow-up — no "Calls only" caption here, this line's own
                label elsewhere on the page ("Call or text (Smart)",
                ContactSection.tsx) is untouched and is not repeated here). */}
            {showCallNumbers && (
              <li className="flex items-center gap-2">
                <Phone className="size-4 shrink-0" aria-hidden="true" />
                <a
                  href={telLink(phoneTel)}
                  className="flex min-h-11 items-center gap-2 hover:underline"
                >
                  {phoneDisplay}
                  <span className="text-brand-blue-300 text-xs">{SITE.contact.phone.network}</span>
                </a>
              </li>
            )}
            {/* Alternate line: WhatsApp, Viber, calls and SMS all land here now.
                The apps are named as text rather than as extra links so the
                footer keeps one unambiguous "call this number" target. */}
            <li className="flex items-start gap-2">
              <Phone className="mt-3.5 size-4 shrink-0" aria-hidden="true" />
              <div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  {showCallNumbers && (
                    <a
                      href={telLink(altPhoneTel)}
                      className="flex min-h-11 items-center gap-2 hover:underline"
                    >
                      {altPhoneDisplay}
                      <span className="text-brand-blue-300 text-xs">
                        {SITE.contact.altPhone.network}
                      </span>
                    </a>
                  )}
                  <span className="flex items-center gap-2">
                    <ChatButton
                      tone="whatsapp"
                      href={phoneWhatsappLink(whatsapp, settings?.whatsappMessage.general)}
                      label="Chat on WhatsApp"
                      external
                    >
                      <WhatsAppGlyph className="size-5" />
                    </ChatButton>
                    <ChatButton tone="viber" href={phoneViberLink(viber)} label="Chat on Viber">
                      <ViberGlyph className="size-5" />
                    </ChatButton>
                  </span>
                </div>
                <p className="text-brand-blue-300 mt-1 text-xs">
                  {showCallNumbers
                    ? 'WhatsApp, Viber, calls and SMS'
                    : 'Message us on WhatsApp or Viber'}
                </p>
              </div>
            </li>
            <li className="flex items-center gap-2">
              <Mail className="size-4 shrink-0" aria-hidden="true" />
              <a
                href={`mailto:${SITE.contact.email}`}
                className="flex min-h-11 items-center hover:underline"
              >
                {SITE.contact.email}
              </a>
            </li>
            <li className="flex items-start gap-2">
              <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{SITE.contact.address}</span>
            </li>
            {/*
             * BUG-100: the hours come from `settings.contact.hoursNote`, the
             * same value ContactSection renders (task 4.5 / BUG-093) — not
             * from a second static string. This was the last place the hours
             * were hardcoded, so an admin editing them in settings used to
             * leave the footer stating the old window.
             *
             * The row stays MOUNTED while the query resolves and even if the
             * setting is empty, with its single line reserved by a
             * non-breaking space. Dropping the `<li>` instead would collapse
             * the row and jerk Facebook (and everything below it) upward as
             * the cached settings query lands — content jumping, and the one
             * thing the loading state here has to avoid. There is no
             * fallback string on purpose: a stale "7 AM – 9 PM" shown for a
             * frame is exactly the wrong text this fix exists to delete.
             *
             * `min-w-0` + `wrap-anywhere`: a settings-driven string can be
             * much longer than the seeded one, and without them the flex row
             * would hold its intrinsic minimum width and push the footer into
             * a horizontal scroll at 360px.
             */}
            <li className="flex items-center gap-2">
              <Clock className="size-4 shrink-0" aria-hidden="true" />
              <span className="wrap-anywhere min-w-0">{hoursNote || RESERVED_LINE}</span>
            </li>
            <li className="flex items-center gap-2">
              <Facebook className="size-4 shrink-0" aria-hidden="true" />
              <a
                href={SITE.contact.facebook}
                target="_blank"
                rel="noreferrer noopener"
                className="flex min-h-11 items-center hover:underline"
              >
                Facebook
              </a>
            </li>
          </ul>
        </div>

        <nav aria-label="Footer">
          <p className="text-brand-gold-300 text-sm font-semibold uppercase tracking-wider">
            Explore
          </p>
          <ul className="mt-4 space-y-1 text-sm">
            {nav.map((item) => (
              <li key={item.href}>
                <Link to={item.href} className="flex min-h-11 items-center hover:underline">
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {routeLinks.length > 0 && (
          <nav aria-label="Popular routes">
            <p className="text-brand-gold-300 text-sm font-semibold uppercase tracking-wider">
              Popular routes
            </p>
            <ul className="mt-4 space-y-1 text-sm">
              {routeLinks.map((link) => (
                <li key={link.href}>
                  <Link to={link.href} className="flex min-h-11 items-center hover:underline">
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-sm">
              <Link to="/transfer" className="flex min-h-11 items-center hover:underline">
                All transfers
              </Link>
            </p>
          </nav>
        )}

        <div>
          {/*
           * Admin-managed list (owner decision 2026-11-26, Task 1A/1C):
           * `settings.permits` already carries only the items an admin has
           * switched to show AND given a real number, in stored order — an
           * empty array is "nothing published right now", not "three
           * pending slots" (there is no more fixed DOT/DTI/BIR trio to
           * render as pending). The heading only renders when there is at
           * least one item to put it above; a page with nothing to show
           * under "Accreditation" should not show the word "Accreditation".
           */}
          {permits.length > 0 && (
            <p className="text-brand-gold-300 text-sm font-semibold uppercase tracking-wider">
              Accreditation
            </p>
          )}
          {/* The permits below (when there are any) belong to the licensed
              operator, not to the TravelSugbo trading brand — so the credit
              sits directly above them. This line is the legal-operator
              credit CLAUDE.md requires and renders unconditionally,
              regardless of whether any permit is currently published.
              `mt-3` only applies when the "Accreditation" heading above it
              is actually rendered — it was sized to sit below that heading,
              and without it this line becomes the column's first visible
              element (permits.length === 0) and would otherwise sit out of
              alignment with its sibling columns' own headings. */}
          <p
            className={cn('text-brand-blue-100 text-sm font-medium', permits.length > 0 && 'mt-3')}
          >
            Operated by {SITE.legalOperator}
          </p>
          {permits.length > 0 && (
            <dl className="mt-4 space-y-2 text-sm">
              {permits.map((permit) => (
                <div key={permit.key}>
                  <dt className="text-brand-blue-300">{permit.label}</dt>
                  <dd className="font-mono">{permit.number}</dd>
                </div>
              ))}
            </dl>
          )}

          <p className="text-brand-gold-300 mt-6 text-sm font-semibold uppercase tracking-wider">
            We accept
          </p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {paymentMethods.map((method) => (
              <li
                key={method.key}
                className="border-brand-blue-800 bg-brand-blue-900 text-brand-blue-100 rounded-md border px-2.5 py-1 text-xs font-semibold"
              >
                {method.label}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="border-brand-blue-900 border-t">
        <div className="text-brand-blue-300 mx-auto flex max-w-7xl flex-col gap-2 px-4 pb-20 pt-6 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:pb-24 lg:px-8">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
            <p>
              {/* Legal entity, not the trading brand — see SITE.legalOperator. */}©{' '}
              {new Date().getFullYear()} {SITE.legalOperator}. All rights reserved.
            </p>
            {/* The four static legal pages (task 2B, 2026-10-27 — /privacy and /terms no
                longer read settings.legal, see docs/superpowers/plans/2026-10-27-legal-pages.md)
                plus "Cookie settings" (task 2C), which reopens the Customize panel via the same
                ConsentProvider PublicLayout mounts above this component. Plain text/button links
                beside the copyright — not a new contact target, so the contact-parity guard
                (scripts/check-contact-parity.mjs) has nothing new to track here. */}
            <nav aria-label="Legal" className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Link to="/privacy" className="flex min-h-11 items-center hover:underline">
                Privacy Policy
              </Link>
              <Link to="/terms" className="flex min-h-11 items-center hover:underline">
                Terms of Service
              </Link>
              <Link to="/refund-policy" className="flex min-h-11 items-center hover:underline">
                Refund Policy
              </Link>
              <Link to="/cookies" className="flex min-h-11 items-center hover:underline">
                Cookie Policy
              </Link>
              {/* Not required by the stock-photo licences, but good practice
                  (Task 1D, owner decision 2026-11-10) — credits the free
                  Unsplash/Pexels photos standing in for transfer vehicle
                  photos until R&G supplies its own. See docs/IMAGE_CREDITS.md. */}
              <Link to="/photo-credits" className="flex min-h-11 items-center hover:underline">
                Photo Credits
              </Link>
              <button
                type="button"
                onClick={reopenCookieSettings}
                className="tap-target flex items-center hover:underline"
              >
                Cookie settings
              </button>
            </nav>
          </div>
          {/*
           * Three states, mirroring PaymentOptions.tsx's own three-way
           * split — but this is site-wide trust copy, not a booking's
           * payment step, so there is no button and no "pay now" wording
           * here (CLAUDE.md: copy outside <PaymentOptions> stays
           * state-neutral about an in-progress checkout; this line is the
           * one place allowed to be state-SPECIFIC, because it only
           * describes capability). Online wins when both are configured,
           * same precedence PaymentOptions uses. Neither configured omits
           * the line outright — there is no accurate capability claim left
           * to make, and a sentence naming no method would read oddly in a
           * footer trust line.
           */}
          {onlineEnabled ? (
            <p>Payments processed securely by PayMongo. Card details never touch our servers.</p>
          ) : manualEnabled ? (
            <p>
              Pay by GCash, Maya or bank transfer (QR Ph). Your receipt is verified by our team.
            </p>
          ) : null}
          <p className="text-brand-blue-300 mt-1 text-xs sm:mt-0">
            Powered by{' '}
            <a
              href={BUILT_BY.url}
              target="_blank"
              rel="nofollow noopener noreferrer"
              className="tap-target inline-flex min-h-11 items-center hover:underline"
            >
              {BUILT_BY.label}
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
}
