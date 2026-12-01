/**
 * "Get a fixed quote" popup (owner decision 2026-12-01). Guest fills trip
 * details and picks WhatsApp or Email; both paths create a trip request via
 * the EXISTING `inquiries.create` mutation (same validation, rate limit,
 * Turnstile) so no lead is lost — see `shared/src/quote-popup.ts` for the
 * source+channel encoding this relies on (no DB migration).
 */
import { useId, useState, type FormEvent } from 'react';
import {
  guestPhoneSchema,
  QUOTE_POPUP_SOURCE,
  QUOTE_POPUP_TRIP_TYPES,
  QUOTE_POPUP_TRIP_TYPE_LABELS,
  composeQuotePopupBody,
  type QuotePopupChannel,
  type QuotePopupTripType,
} from '@rg/shared';
import Dialog from '@/components/common/Dialog';
import FieldError from '@/components/common/FieldError';
import TurnstileWidget from '@/components/common/TurnstileWidget';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { getFieldErrors, getFormErrors } from '@/lib/field-errors';
import { describeMutationError } from '@/lib/mutation-errors';
import { phoneWhatsappLink } from '@/lib/site';
import { trpc } from '@/lib/trpc';
import { buildWithDetailsMessage } from '@/lib/whatsapp-message';

const PAX_OPTIONS = Array.from({ length: 15 }, (_, i) => String(i + 1));

/** `inquiryInput`'s own top-level keys this form puts a box on screen for — same convention `ContactSection.tsx`'s `PLACED_INQUIRY_FIELDS` uses. */
const PLACED_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'email',
  'phone',
  'consent',
  'requestedDate',
  'pax',
  'routeDescription',
]);

export interface QuoteRequestPopupPrefill {
  pickup?: string;
  dropoff?: string;
  pax?: number;
  date?: string;
}

export default function QuoteRequestPopup({
  open,
  onClose,
  prefill,
}: {
  open: boolean;
  onClose: () => void;
  prefill?: QuoteRequestPopupPrefill;
}) {
  const settingsQuery = trpc.settings.get.useQuery();
  const vehicleTypesQuery = trpc.transferRoutes.activeVehicleTypes.useQuery();

  const [pax, setPax] = useState(() => (prefill?.pax ? String(prefill.pax) : '2'));
  const [dateUnsure, setDateUnsure] = useState(() => !prefill?.date);
  const [date, setDate] = useState(prefill?.date ?? '');
  const [pickup, setPickup] = useState(prefill?.pickup ?? '');
  const [dropoff, setDropoff] = useState(prefill?.dropoff ?? '');
  const [tripType, setTripType] = useState<QuotePopupTripType>('one_way');
  const [vehicle, setVehicle] = useState('any');
  const [flight, setFlight] = useState('');
  const [bags, setBags] = useState('');
  const [notes, setNotes] = useState('');
  const [channel, setChannel] = useState<QuotePopupChannel>('whatsapp');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | undefined>(undefined);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [emailSuccessName, setEmailSuccessName] = useState<string | null>(null);
  const idPrefix = useId();

  const sendInquiry = trpc.inquiries.create.useMutation({
    onError: () => {
      setTurnstileToken(undefined);
      setTurnstileResetKey((key) => key + 1);
    },
  });

  const vehicleLabel = vehicle === 'any' ? 'Any' : vehicle;
  const tripTypeLabel = QUOTE_POPUP_TRIP_TYPE_LABELS[tripType];
  const whatsappNumber = settingsQuery.data?.contact.whatsapp ?? '';
  const withDetailsTemplate = settingsQuery.data?.whatsappMessage.withDetails ?? '';
  const justChatHref = phoneWhatsappLink(
    whatsappNumber,
    settingsQuery.data?.whatsappMessage.general,
  );

  function resetAfterSubmit() {
    setTurnstileToken(undefined);
    setTurnstileResetKey((key) => key + 1);
  }

  function tripDetails() {
    const body = composeQuotePopupBody({
      tripType: tripTypeLabel,
      pickup,
      dropoff,
      date: dateUnsure || date === '' ? 'Not sure yet' : date,
      vehicle: vehicleLabel,
      flight,
      bags,
      notes,
    });
    const routeDescription =
      pickup !== '' && dropoff !== ''
        ? `${pickup} to ${dropoff}`
        : pickup !== ''
          ? pickup
          : dropoff !== ''
            ? dropoff
            : undefined;
    const requestedDate = dateUnsure || date === '' ? undefined : date;
    const paxNumber = Number(pax);
    return {
      body,
      routeDescription,
      requestedDate,
      pax: Number.isFinite(paxNumber) ? paxNumber : undefined,
    };
  }

  function submitWhatsapp() {
    const { body, routeDescription, requestedDate, pax: paxNumber } = tripDetails();
    const waMessage = buildWithDetailsMessage(withDetailsTemplate, {
      passengers: pax,
      trip: tripTypeLabel,
      pickup,
      dropoff,
      date: dateUnsure ? '' : date,
      vehicle: vehicleLabel,
      flight,
    });
    /*
     * Opened SYNCHRONOUSLY, in this click handler, before the mutate call
     * below even starts — never behind that network round trip, which a
     * popup blocker would treat as not user-initiated. "Open wa.me after
     * the request is saved, or if saving fails — never block the guest"
     * (owner spec) means the WhatsApp hand-off itself must never wait on
     * the save; the save still happens, just not gating this.
     */
    window.open(phoneWhatsappLink(whatsappNumber, waMessage), '_blank', 'noopener,noreferrer');
    sendInquiry.mutate({
      type: 'transfer_custom',
      source: QUOTE_POPUP_SOURCE,
      preferredChannel: 'whatsapp',
      requestedDate,
      pax: paxNumber,
      routeDescription,
      message: body === '' ? 'Quote request via WhatsApp.' : body,
      turnstileToken,
    });
    resetAfterSubmit();
    onClose();
  }

  function submitEmail() {
    if (!consent) {
      sendInquiry.reset();
      setConsentError(
        'Please agree to be contacted before sending — we need this to reply to you (RA 10173).',
      );
      return;
    }
    setConsentError(null);

    let normalizedPhone: string | undefined;
    if (phone.trim() !== '') {
      const parsed = guestPhoneSchema.safeParse(phone);
      if (!parsed.success) {
        setPhoneError(parsed.error.issues[0]?.message ?? 'Enter a valid phone number.');
        return;
      }
      normalizedPhone = parsed.data;
    }
    setPhoneError(null);

    const { body, routeDescription, requestedDate, pax: paxNumber } = tripDetails();
    sendInquiry.mutate(
      {
        type: 'transfer_custom',
        source: QUOTE_POPUP_SOURCE,
        preferredChannel: 'email',
        requestedDate,
        pax: paxNumber,
        routeDescription,
        name,
        email,
        phone: normalizedPhone,
        message: body === '' ? 'Quote request via email.' : body,
        consent: true,
        turnstileToken,
      },
      {
        onSuccess: () => {
          setEmailSuccessName(name);
          resetAfterSubmit();
        },
      },
    );
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (channel === 'whatsapp') {
      submitWhatsapp();
    } else {
      submitEmail();
    }
  }

  function handleClose() {
    setEmailSuccessName(null);
    onClose();
  }

  const fieldErrors = sendInquiry.isError ? getFieldErrors(sendInquiry.error) : null;
  const formErrors = sendInquiry.isError ? getFormErrors(sendInquiry.error) : [];
  const unplacedMessages = Object.entries(fieldErrors ?? {})
    .filter(([field]) => !PLACED_FIELDS.has(field))
    .map(([, message]) => message);
  const bannerMessages = !sendInquiry.isError
    ? []
    : fieldErrors !== null || formErrors.length > 0
      ? [...formErrors, ...unplacedMessages]
      : [describeMutationError(sendInquiry.error)];

  return (
    <Dialog open={open} onClose={handleClose} title="Get a fixed quote">
      {emailSuccessName !== null ? (
        <div className="space-y-4">
          <p role="status" className="text-brand-blue-700 text-base font-medium">
            Thanks {emailSuccessName}, we&apos;ll email your quote soon.
          </p>
          <Button
            type="button"
            variant="outline"
            className="tap-target w-full"
            onClick={handleClose}
          >
            Close
          </Button>
        </div>
      ) : (
        <form aria-label="Get a fixed quote" onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-pax`}>Passengers</Label>
              <Select value={pax} onValueChange={setPax}>
                <SelectTrigger id={`${idPrefix}-pax`} className="tap-target w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAX_OPTIONS.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError id={`${idPrefix}-pax-error`} message={fieldErrors?.pax} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-trip-type`}>Trip type</Label>
              <Select
                value={tripType}
                onValueChange={(value) => setTripType(value as QuotePopupTripType)}
              >
                <SelectTrigger id={`${idPrefix}-trip-type`} className="tap-target w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {QUOTE_POPUP_TRIP_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {QUOTE_POPUP_TRIP_TYPE_LABELS[type]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-date`}>Travel date</Label>
            <div className="flex flex-wrap items-center gap-3">
              <Input
                id={`${idPrefix}-date`}
                type="date"
                value={date}
                disabled={dateUnsure}
                onChange={(event) => setDate(event.target.value)}
                className="tap-target w-auto"
              />
              <label className="tap-target flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={dateUnsure}
                  onChange={(event) => setDateUnsure(event.target.checked)}
                  className="accent-brand-blue-600 size-4"
                />
                Not sure yet
              </label>
            </div>
            <FieldError id={`${idPrefix}-date-error`} message={fieldErrors?.requestedDate} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-pickup`}>Pickup</Label>
              <Input
                id={`${idPrefix}-pickup`}
                value={pickup}
                onChange={(event) => setPickup(event.target.value)}
                placeholder="Airport, hotel, port or address"
                maxLength={140}
                required
                className="tap-target"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-dropoff`}>Drop-off</Label>
              <Input
                id={`${idPrefix}-dropoff`}
                value={dropoff}
                onChange={(event) => setDropoff(event.target.value)}
                placeholder="Hotel or area"
                maxLength={140}
                required
                className="tap-target"
              />
            </div>
            <FieldError id={`${idPrefix}-route-error`} message={fieldErrors?.routeDescription} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-vehicle`}>Vehicle</Label>
            <Select value={vehicle} onValueChange={setVehicle}>
              <SelectTrigger id={`${idPrefix}-vehicle`} className="tap-target w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Any</SelectItem>
                {vehicleTypesQuery.isPending && (
                  <SelectItem value="__loading" disabled>
                    Loading vehicles…
                  </SelectItem>
                )}
                {vehicleTypesQuery.data?.map((type) => (
                  <SelectItem key={type.id} value={type.name}>
                    {type.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-flight`}>Flight no. (optional)</Label>
            <Input
              id={`${idPrefix}-flight`}
              value={flight}
              onChange={(event) => setFlight(event.target.value)}
              placeholder="e.g. PR 1234"
              maxLength={20}
              className="tap-target"
            />
          </div>

          <Accordion type="single" collapsible>
            <AccordionItem value="more-details">
              <AccordionTrigger>More details</AccordionTrigger>
              <AccordionContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-bags`}>Bags</Label>
                  <Input
                    id={`${idPrefix}-bags`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={30}
                    value={bags}
                    onChange={(event) => setBags(event.target.value)}
                    className="tap-target"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-notes`}>Notes</Label>
                  <textarea
                    id={`${idPrefix}-notes`}
                    value={notes}
                    onChange={(event) => setNotes(event.target.value.slice(0, 500))}
                    maxLength={500}
                    rows={3}
                    className="border-input bg-background focus-visible:ring-ring w-full rounded-md border px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-2 md:text-sm"
                  />
                  <p className="text-muted-foreground text-xs">{notes.length}/500</p>
                </div>
              </AccordionContent>
            </AccordionItem>
          </Accordion>

          <fieldset className="space-y-2 border-t pt-4">
            <legend className="text-brand-ink text-sm font-medium">
              How should we send your quote?
            </legend>
            <div className="flex flex-col gap-2 sm:flex-row sm:gap-4">
              <label className="border-input has-checked:border-brand-blue-500 has-checked:bg-brand-blue-50 tap-target flex min-h-11 items-center gap-2 rounded-xl border px-3 text-sm">
                <input
                  type="radio"
                  name={`${idPrefix}-channel`}
                  value="whatsapp"
                  checked={channel === 'whatsapp'}
                  onChange={() => setChannel('whatsapp')}
                  className="accent-brand-blue-600 size-4"
                />
                WhatsApp
              </label>
              <label className="border-input has-checked:border-brand-blue-500 has-checked:bg-brand-blue-50 tap-target flex min-h-11 items-center gap-2 rounded-xl border px-3 text-sm">
                <input
                  type="radio"
                  name={`${idPrefix}-channel`}
                  value="email"
                  checked={channel === 'email'}
                  onChange={() => setChannel('email')}
                  className="accent-brand-blue-600 size-4"
                />
                Email
              </label>
            </div>
            <a
              href={justChatHref}
              target="_blank"
              rel="noreferrer noopener"
              className="text-brand-blue-700 tap-target inline-flex items-center text-sm font-semibold underline underline-offset-2"
            >
              Just chat
            </a>
          </fieldset>

          {channel === 'email' && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor={`${idPrefix}-name`}>Your name</Label>
                <Input
                  id={`${idPrefix}-name`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                  aria-describedby={fieldErrors?.name ? `${idPrefix}-name-error` : undefined}
                  aria-invalid={fieldErrors?.name ? true : undefined}
                  className="tap-target"
                />
                <FieldError id={`${idPrefix}-name-error`} message={fieldErrors?.name} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-email`}>Email</Label>
                  <Input
                    id={`${idPrefix}-email`}
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                    aria-describedby={fieldErrors?.email ? `${idPrefix}-email-error` : undefined}
                    aria-invalid={fieldErrors?.email ? true : undefined}
                    className="tap-target"
                  />
                  <FieldError id={`${idPrefix}-email-error`} message={fieldErrors?.email} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-phone`}>WhatsApp/mobile (optional)</Label>
                  <Input
                    id={`${idPrefix}-phone`}
                    type="tel"
                    value={phone}
                    onChange={(event) => {
                      setPhone(event.target.value);
                      setPhoneError(null);
                    }}
                    aria-describedby={phoneError ? `${idPrefix}-phone-error` : undefined}
                    aria-invalid={phoneError ? true : undefined}
                    className="tap-target"
                  />
                  <FieldError id={`${idPrefix}-phone-error`} message={phoneError ?? undefined} />
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <input
                  id={`${idPrefix}-consent`}
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => {
                    setConsent(event.target.checked);
                    setConsentError(null);
                  }}
                  aria-describedby={fieldErrors?.consent ? `${idPrefix}-consent-error` : undefined}
                  aria-invalid={fieldErrors?.consent ? true : undefined}
                  className="accent-brand-blue-600 border-input mt-0.5 size-5 shrink-0 rounded"
                />
                <Label
                  htmlFor={`${idPrefix}-consent`}
                  className="text-muted-foreground text-sm font-normal"
                >
                  I agree to be contacted about this request, per the Data Privacy Act (RA 10173).
                </Label>
              </div>
              {consentError ? (
                <p role="alert" className="text-brand-error text-sm font-medium">
                  {consentError}
                </p>
              ) : (
                <FieldError id={`${idPrefix}-consent-error`} message={fieldErrors?.consent} />
              )}
            </div>
          )}

          <TurnstileWidget
            key={turnstileResetKey}
            onVerify={setTurnstileToken}
            onError={() => setTurnstileToken(undefined)}
          />

          <Button
            type="submit"
            size="lg"
            className="tap-target w-full"
            disabled={channel === 'email' && sendInquiry.isPending}
          >
            {channel === 'whatsapp'
              ? 'Send via WhatsApp'
              : sendInquiry.isPending
                ? 'Sending…'
                : 'Get my quote by email'}
          </Button>

          {bannerMessages.map((message) => (
            <p key={message} role="alert" className="text-brand-error text-sm font-medium">
              {message}
            </p>
          ))}
        </form>
      )}
    </Dialog>
  );
}
