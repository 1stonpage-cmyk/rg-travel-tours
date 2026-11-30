import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb, getPool } from '../db/client';
import { destinations, reviews, settings, tours } from '../db/schema';
import {
  getSettingsPayload,
  readSettings,
  readRawSettings,
  readShowTours,
  readStaffAlertsSettings,
  readWhatsappMessageSettings,
  resolvePermits,
  toSettingsPayload,
  readTransferOperationsSettings,
  readTransferOperationsSettingsTx,
} from '../content/settings';
import {
  SETTING_KEYS,
  SETTING_SCHEMAS,
  STAFF_ALERTS_DEFAULTS,
  TRANSFER_OPERATIONS_DEFAULTS,
  WHATSAPP_MESSAGE_DEFAULTS,
  type SettingsBlocks,
} from '../content/settings-schema';
import { env } from '../env';
import { isPaymongoConfigured } from '../services/payments/paymongo';
import { takeFleetDateLock } from '../services/capacity';
import { readDefaultDriverTransferCap } from '../services/transfers/capacity';
import { describeWithDb } from './helpers/db';
import { resetTestDb } from './helpers/test-db';

/** A full, valid set of rows for every settings key — used as the baseline
 * for the DB-backed tests below, then mutated per-test to exercise the
 * failure paths. */
function validValueFor(key: string): unknown {
  switch (key) {
    case 'content_unverified':
      return true;
    case 'site_seo':
      return { title: 'TravelSugbo', description: 'Cebu tours', ogImage: null };
    case 'trust':
      return {
        ratingAverage: 4.9,
        ratingCount: 120,
        guestsServed: 15000,
        dotAccredited: true,
        depositPercent: 30,
        minReviewsForRating: 3,
      };
    case 'hero':
      return {
        eyebrow: 'Cebu, Philippines',
        headline: 'Book your Cebu tour',
        subtitle: 'Day tours and packages',
        ctaLabel: 'Book now',
        imagePath: '/placeholders/hero.svg',
        imageAlt: 'Cebu coastline',
      };
    case 'announcement':
      return {
        message: 'Limited slots this weekend',
        href: null,
        style: 'info',
        startsAt: null,
        endsAt: null,
        isActive: true,
      };
    case 'promo':
      return {
        code: 'EARLYBIRD',
        discountLabel: '10% off',
        headline: 'Book early',
        body: 'Save on your next trip',
        startsAt: null,
        endsAt: null,
        isActive: false,
      };
    case 'business_hours':
      return Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        opensAt: '07:00',
        closesAt: '21:00',
        isClosed: false,
      }));
    case 'payment_methods':
      return [{ key: 'gcash', label: 'GCash', enabled: true, sortOrder: 0 }];
    case 'permits':
      return {
        items: [
          { key: 'dot', label: 'DOT Accreditation No.', number: null, show: false, builtin: true },
          { key: 'dti', label: 'DTI Registration No.', number: null, show: false, builtin: true },
          { key: 'bir', label: 'BIR TIN', number: null, show: false, builtin: true },
        ],
      };
    case 'how_it_works':
      return [{ step: 1, title: 'Pick a tour', body: 'Browse our catalog' }];
    case 'why_book_direct':
      return [{ icon: 'shield', title: 'No markup', body: 'Direct pricing' }];
    case 'faqs':
      return [{ q: 'Is a deposit required?', a: 'Yes, 30%.' }];
    case 'contact':
      return {
        address: 'Cebu City',
        tagline: 'Your Cebu travel partner',
        hoursNote: 'Daily 7am-9pm',
        email: 'hello@travelsugbo.com',
        phoneDisplay: '0917 000 0000',
        phoneTel: '+639170000000',
        whatsapp: '+639170000000',
        viber: '',
        altPhoneDisplay: '',
        altPhoneTel: '',
        facebook: '',
        motto: '',
        otherServices: { before: '', link: '', after: '' },
      };
    case 'booking':
      return { minLeadDays: 1, nextDayCutoffTime: '18:00', maxAdvanceDays: 180 };
    case 'payment_qr':
      // Week 4 Task 8: the UNCONFIGURED shape, which is what the seed ships
      // and therefore what a real row looks like until R&G send the real
      // QR and account details.
      return {
        imagePath: null,
        accountName: null,
        accountNumber: null,
        instructions: null,
        isConfigured: false,
      };
    case 'transfer_operations':
      // The owner's four defaults, 2026-10-31 (transfers-launch plan, T7).
      return {
        bufferMinutes: 60,
        minNoticeHours: 6,
        staffQuoteHoldHours: 48,
        maxTransferJobsPerDriverPerDay: 2,
      };
    case 'show_tours':
      // The harness's own baseline (Task T15, see `seedTestBaseline`), not
      // the product default — these fixtures stand in for a database the
      // tours tests can actually see a catalog in.
      return true;
    case 'legal_privacy':
      return { markdown: '# Privacy', updatedAt: '2026-01-01T00:00:00.000Z' };
    case 'legal_terms':
      return { markdown: '# Terms', updatedAt: '2026-01-01T00:00:00.000Z' };
    case 'signup_coupon':
      // The owner's defaults (sign-up coupons plan, Task 1B-i; same as
      // `SEED_SETTINGS.signup_coupon`).
      return { discountPercent: 5, expiryDays: 60 };
    case 'whatsapp_message':
      // WhatsApp quote-message plan, Task 1A — a valid, non-default fixture
      // (deliberately different text from `WHATSAPP_MESSAGE_DEFAULTS`, so a
      // test reading this value back can tell "the real stored row" apart
      // from "the fallback kicked in").
      return { general: 'Hi! Fixture general message.', withDetails: 'Fixture: {{route}}' };
    case 'staff_alerts':
      // Owner decision 2026-11-30. `'email'` is the one channel that is
      // always valid regardless of CALLMEBOT_API_KEY — see
      // `staffAlertsRefusalReason`'s own note.
      return { channel: 'email', whatsappNumber: '' };
    default:
      throw new Error(`no fixture value for "${key}"`);
  }
}

describeWithDb('readSettings()', () => {
  // rg_travel_test is a disposable database (task 1.4b): each test clears
  // the whole `settings` table and writes its own fixture rows for all 19
  // keys, rather than colliding with (or snapshotting around) the seeded
  // rows. Once the suite is done, resetTestDb() restores the canonical
  // seeded baseline for whatever runs next.
  beforeEach(async () => {
    await getDb().delete(settings);
  });

  afterAll(async () => {
    await resetTestDb();
  });

  async function insertRow(key: string, value: unknown) {
    const db = getDb();
    await db.insert(settings).values({ key, value, updatedAt: new Date() });
  }

  it('parses a full, valid set of rows into SettingsBlocks', async () => {
    for (const key of SETTING_KEYS) {
      await insertRow(key, validValueFor(key));
    }

    const blocks = await readSettings();

    expect(blocks.content_unverified).toBe(true);
    expect(blocks.business_hours).toHaveLength(7);
    expect(blocks.announcement.style).toBe('info');
    expect(blocks.permits).toEqual({
      items: [
        { key: 'dot', label: 'DOT Accreditation No.', number: null, show: false, builtin: true },
        { key: 'dti', label: 'DTI Registration No.', number: null, show: false, builtin: true },
        { key: 'bir', label: 'BIR TIN', number: null, show: false, builtin: true },
      ],
    });
  });

  it('throws naming the key when a setting is missing from the table', async () => {
    for (const key of SETTING_KEYS) {
      if (key === 'faqs') continue; // deliberately omitted
      await insertRow(key, validValueFor(key));
    }

    await expect(readSettings()).rejects.toThrow(/faqs/);
  });

  it('throws naming the key when a stored value fails its schema', async () => {
    for (const key of SETTING_KEYS) {
      if (key === 'announcement') continue;
      await insertRow(key, validValueFor(key));
    }
    await insertRow('announcement', {
      message: 'Bad style',
      href: null,
      style: 'error', // not a valid style — no red/error style allowed
      startsAt: null,
      endsAt: null,
      isActive: true,
    });

    await expect(readSettings()).rejects.toThrow(/announcement/);
  });

  it('readRawSettings() returns the stored value unvalidated, keyed by setting key', async () => {
    await insertRow('content_unverified', true);

    const raw = await readRawSettings();

    expect(raw.content_unverified).toBe(true);
  });
});

/* =======================================================================
 * `onlinePaymentEnabled` — task A5's launch blocker.
 *
 * The checkout used to offer "Pay now" unconditionally, so a dev or staging
 * box with no `PAYMONGO_SECRET_KEY` (and a production box with every
 * payment method switched off in Settings) sent a guest to a button that
 * could only throw. The flag is computed HERE, from two independent facts,
 * and the browser only renders what it is told.
 *
 * No database: `toSettingsPayload` is pure by design, and these four tests
 * are the reason the `paymongoConfigured` argument is passed in rather than
 * read from `env` inside it — all four branches are reachable with no
 * environment to fake.
 * ======================================================================= */

/** Every settings key at its valid fixture value, so one block can be overridden per test. */
function blocksFixture(overrides: Partial<Record<string, unknown>> = {}): SettingsBlocks {
  const blocks: Record<string, unknown> = {};
  for (const key of SETTING_KEYS) {
    blocks[key] = key in overrides ? overrides[key] : validValueFor(key);
  }
  return blocks as SettingsBlocks;
}

const NOW = new Date('2026-07-01T04:00:00.000Z');

/** Every entry in `payment_methods` is a GATEWAY method — see the field's own note. */
const ALL_METHODS_DISABLED = [
  { key: 'gcash', label: 'GCash', enabled: false, sortOrder: 0 },
  { key: 'maya', label: 'Maya', enabled: false, sortOrder: 1 },
];

describe('toSettingsPayload() — onlinePaymentEnabled (task A5)', () => {
  it('is TRUE when PayMongo is configured and at least one method is enabled', () => {
    const payload = toSettingsPayload(blocksFixture(), NOW, true, true);
    expect(payload.paymentMethods.length).toBeGreaterThan(0);
    expect(payload.onlinePaymentEnabled).toBe(true);
  });

  it('is FALSE when PayMongo is configured but every payment method is disabled', () => {
    const payload = toSettingsPayload(
      blocksFixture({ payment_methods: ALL_METHODS_DISABLED }),
      NOW,
      true,
      true,
    );
    // The same enabled-only list the browser is shown is what the flag reads.
    expect(payload.paymentMethods).toEqual([]);
    expect(payload.onlinePaymentEnabled).toBe(false);
  });

  it('is FALSE when a method is enabled but PayMongo is NOT configured', () => {
    const payload = toSettingsPayload(blocksFixture(), NOW, false, true);
    expect(payload.paymentMethods.length).toBeGreaterThan(0);
    expect(payload.onlinePaymentEnabled).toBe(false);
  });

  it('is FALSE when neither half is in place', () => {
    const payload = toSettingsPayload(
      blocksFixture({ payment_methods: ALL_METHODS_DISABLED }),
      NOW,
      false,
      true,
    );
    expect(payload.onlinePaymentEnabled).toBe(false);
  });

  /**
   * The flag is one boolean and nothing more. `manualTransferEnabled`'s own
   * note explains why that matters for the QR details; the same discipline
   * applies here — the secret key, and even "which half is missing", stay
   * on the server.
   */
  it('publishes the boolean only — no key, no reason, no per-method `enabled` flag', () => {
    const payload = toSettingsPayload(blocksFixture(), NOW, true, true);
    const serialised = JSON.stringify(payload);
    expect(serialised).toContain('"onlinePaymentEnabled":true');
    expect(serialised).not.toContain('PAYMONGO');
    expect(serialised).not.toContain('secretKey');
    // The published methods carry a key and a label and nothing else — the
    // `enabled` flag that decided the boolean above stays server-side.
    for (const method of payload.paymentMethods) {
      expect(Object.keys(method).sort()).toEqual(['key', 'label']);
    }
  });
});

/**
 * `toSettingsPayload` is pure, so the threading of `hasRealReviews` straight
 * into the payload is provable with no database — this is the "the browser
 * is only told what it's told" half; `getSettingsPayload() — hasRealReviews`
 * further down is the half that proves `realAggregate()` actually feeds it.
 */
describe('toSettingsPayload() — hasRealReviews threading (Task 1A)', () => {
  it('publishes hasRealReviews: true exactly as given', () => {
    const payload = toSettingsPayload(blocksFixture(), NOW, true, true);
    expect(payload.hasRealReviews).toBe(true);
  });

  it('publishes hasRealReviews: false exactly as given', () => {
    const payload = toSettingsPayload(blocksFixture(), NOW, true, false);
    expect(payload.hasRealReviews).toBe(false);
  });
});

/**
 * `resolvePermits()` / the `permits` field of `toSettingsPayload()` (Task
 * 1A): only shown items with a real number reach the client, in stored
 * order, and the `show`/`builtin` flags never do.
 */
describe('resolvePermits() / toSettingsPayload() — permits (Task 1A)', () => {
  it('omits an item with show: false even though it has a real number', () => {
    const permits = {
      items: [
        { key: 'dot', label: 'DOT Accreditation No.', number: 'DOT-1', show: false, builtin: true },
        { key: 'dti', label: 'DTI Registration No.', number: null, show: false, builtin: true },
        { key: 'bir', label: 'BIR TIN', number: null, show: false, builtin: true },
      ],
    };
    expect(resolvePermits(permits)).toEqual([]);
  });

  it('includes an item with show: true and a real number', () => {
    const permits = {
      items: [
        { key: 'dot', label: 'DOT Accreditation No.', number: 'DOT-1', show: true, builtin: true },
        { key: 'dti', label: 'DTI Registration No.', number: null, show: false, builtin: true },
        { key: 'bir', label: 'BIR TIN', number: null, show: false, builtin: true },
      ],
    };
    expect(resolvePermits(permits)).toEqual([
      { key: 'dot', label: 'DOT Accreditation No.', number: 'DOT-1' },
    ]);
  });

  it('preserves stored order and never reaches the client with show/builtin', () => {
    const permits = {
      items: [
        { key: 'dot', label: 'DOT Accreditation No.', number: null, show: false, builtin: true },
        { key: 'mayors', label: "Mayor's Permit No.", number: 'MP-1', show: true, builtin: false },
        { key: 'dti', label: 'DTI Registration No.', number: 'DTI-2', show: true, builtin: true },
        { key: 'bir', label: 'BIR TIN', number: null, show: false, builtin: true },
      ],
    };
    const resolved = resolvePermits(permits);
    expect(resolved).toEqual([
      { key: 'mayors', label: "Mayor's Permit No.", number: 'MP-1' },
      { key: 'dti', label: 'DTI Registration No.', number: 'DTI-2' },
    ]);
    for (const item of resolved) {
      expect(Object.keys(item).sort()).toEqual(['key', 'label', 'number']);
    }
  });

  it('toSettingsPayload threads permits through resolvePermits', () => {
    const permits = {
      items: [
        { key: 'dot', label: 'DOT Accreditation No.', number: 'DOT-1', show: true, builtin: true },
        { key: 'dti', label: 'DTI Registration No.', number: null, show: false, builtin: true },
        { key: 'bir', label: 'BIR TIN', number: null, show: false, builtin: true },
      ],
    };
    const payload = toSettingsPayload(blocksFixture({ permits }), NOW, true, true);
    expect(payload.permits).toEqual([
      { key: 'dot', label: 'DOT Accreditation No.', number: 'DOT-1' },
    ]);
  });
});

/**
 * `isPaymongoConfigured()` is the server's half of the same question, and it
 * must answer exactly what `createCheckout` would: a blank or whitespace-only
 * `PAYMONGO_SECRET_KEY` is NOT configured. `.env` ships it blank, which is
 * the state this whole task was reported against.
 */
describe('isPaymongoConfigured()', () => {
  const original = env.PAYMONGO_SECRET_KEY;

  afterEach(() => {
    env.PAYMONGO_SECRET_KEY = original;
  });

  it('is false when the key is unset, blank, or only whitespace', () => {
    env.PAYMONGO_SECRET_KEY = undefined;
    expect(isPaymongoConfigured()).toBe(false);
    env.PAYMONGO_SECRET_KEY = '';
    expect(isPaymongoConfigured()).toBe(false);
    env.PAYMONGO_SECRET_KEY = '   ';
    expect(isPaymongoConfigured()).toBe(false);
  });

  it('is true once a key is set', () => {
    env.PAYMONGO_SECRET_KEY = 'sk_test_notarealkey';
    expect(isPaymongoConfigured()).toBe(true);
  });
});

describe('contact.showCallNumbers (owner decision 2026-11-27)', () => {
  it('defaults to true when a legacy stored block has no key', () => {
    const legacy = {
      address: 'Cebu City',
      tagline: 'Your Cebu guides',
      hoursNote: 'Daily',
      email: 'hello@example.test',
      phoneDisplay: '0917 000 0000',
      phoneTel: '639170000000',
      whatsapp: '639170000000',
      altPhoneDisplay: '',
      altPhoneTel: '',
      facebook: 'travelsugbo',
      motto: 'Explore Cebu',
      otherServices: { before: 'We also offer', link: 'transfers', after: 'on request.' },
      // no showCallNumbers key — simulates every row written before this task
    };
    const result = SETTING_SCHEMAS.contact.parse(legacy);
    expect(result.showCallNumbers).toBe(true);
  });

  it('parses an explicit false', () => {
    const block = {
      ...(validValueFor('contact') as object),
      showCallNumbers: false,
    };
    const result = SETTING_SCHEMAS.contact.parse(block);
    expect(result.showCallNumbers).toBe(false);
  });
});

describe('toSettingsPayload — contact.showCallNumbers (owner decision 2026-11-27)', () => {
  const baseContact = {
    address: 'Cebu City',
    tagline: 'Your Cebu guides',
    hoursNote: 'Daily',
    email: 'hello@example.test',
    phoneDisplay: '0917 000 0000',
    phoneTel: '639170000000',
    // Deliberately a DIFFERENT number from phoneTel/altPhoneTel: whatsapp is
    // always kept (WhatsApp/Viber deep links necessarily carry a number — see
    // the "hide call numbers" plan header), so the fixture must not reuse a
    // stripped number here or the "no raw dialable digits leak" assertion
    // below would be unsatisfiable by construction regardless of correctness.
    whatsapp: '639179998888',
    altPhoneDisplay: '0917 111 1111',
    altPhoneTel: '639171111111',
    facebook: 'travelsugbo',
    motto: 'Explore Cebu',
    otherServices: { before: 'We also offer', link: 'transfers', after: 'on request.' },
  };

  it('sends every phone field when showCallNumbers is true', () => {
    const blocks = blocksFixture({ contact: { ...baseContact, showCallNumbers: true } });
    const payload = toSettingsPayload(blocks, NOW, true, true);
    expect(payload.contact.phoneDisplay).toBe('0917 000 0000');
    expect(payload.contact.phoneTel).toBe('639170000000');
    expect(payload.contact.altPhoneDisplay).toBe('0917 111 1111');
    expect(payload.contact.altPhoneTel).toBe('639171111111');
    expect(payload.contact.whatsapp).toBe('639179998888');
  });

  it('strips all four phone fields when showCallNumbers is false, keeping whatsapp', () => {
    const blocks = blocksFixture({ contact: { ...baseContact, showCallNumbers: false } });
    const payload = toSettingsPayload(blocks, NOW, true, true);
    const serialized = JSON.stringify(payload.contact);
    expect(serialized).not.toContain('0917 000 0000');
    expect(serialized).not.toContain('639170000000'); // phoneTel's raw digits gone
    expect(serialized).not.toContain('639171111111'); // altPhoneTel's raw digits gone
    expect('phoneDisplay' in payload.contact).toBe(false);
    expect('phoneTel' in payload.contact).toBe(false);
    expect('altPhoneDisplay' in payload.contact).toBe(false);
    expect('altPhoneTel' in payload.contact).toBe(false);
    expect(payload.contact.whatsapp).toBe('639179998888');
    expect(payload.contact.showCallNumbers).toBe(false);
  });
});

/**
 * BUG (owner spec, 2026-11-28, Task 1A): the admin's `whatsapp`/`viber`
 * fields had no effect on the live site because no public component read
 * them. `resolveContact()` is where the fix's one piece of real logic lives
 * — "an empty Viber number falls back to WhatsApp" — so it is pinned
 * directly here, independent of any one component.
 */
describe('resolveContact — viber falls back to whatsapp when empty (owner spec, 2026-11-28, Task 1A)', () => {
  const withViber = {
    address: 'Cebu City',
    tagline: 'Your Cebu guides',
    hoursNote: 'Daily',
    email: 'hello@example.test',
    phoneDisplay: '0917 000 0000',
    phoneTel: '639170000000',
    whatsapp: '639179998888',
    altPhoneDisplay: '0917 111 1111',
    altPhoneTel: '639171111111',
    facebook: 'travelsugbo',
    motto: 'Explore Cebu',
    otherServices: { before: 'We also offer', link: 'transfers', after: 'on request.' },
  };

  it('sends the Viber number unchanged when one is set', () => {
    const blocks = blocksFixture({
      contact: { ...withViber, viber: '639112223333', showCallNumbers: true },
    });
    const payload = toSettingsPayload(blocks, NOW, true, true);
    expect(payload.contact.viber).toBe('639112223333');
    // Proven able to fail: it's genuinely a DIFFERENT number from whatsapp,
    // so a bug that always returned whatsapp would be caught here.
    expect(payload.contact.viber).not.toBe(payload.contact.whatsapp);
  });

  it('falls back to the whatsapp number when viber is empty', () => {
    const blocks = blocksFixture({
      contact: { ...withViber, viber: '', showCallNumbers: true },
    });
    const payload = toSettingsPayload(blocks, NOW, true, true);
    expect(payload.contact.viber).toBe('639179998888');
  });

  it('still falls back even when showCallNumbers is false — viber is always sent', () => {
    const blocks = blocksFixture({
      contact: { ...withViber, viber: '', showCallNumbers: false },
    });
    const payload = toSettingsPayload(blocks, NOW, true, true);
    expect(payload.contact.viber).toBe('639179998888');
  });
});

describe('contactSchema — number format and display-field validation (owner spec, 2026-11-28, Task 1A)', () => {
  const valid = validValueFor('contact') as Record<string, unknown>;

  it('accepts the existing stored shapes — bare digits and a leading "+"', () => {
    expect(SETTING_SCHEMAS.contact.safeParse(valid).success).toBe(true);
  });

  it('accepts an empty viber (falls back to whatsapp) and refuses garbage', () => {
    expect(SETTING_SCHEMAS.contact.safeParse({ ...valid, viber: '' }).success).toBe(true);
    expect(SETTING_SCHEMAS.contact.safeParse({ ...valid, viber: 'not-a-number' }).success).toBe(
      false,
    );
  });

  it('refuses a whatsapp value that is not a PH number', () => {
    const result = SETTING_SCHEMAS.contact.safeParse({ ...valid, whatsapp: 'call me maybe' });
    expect(result.success).toBe(false);
  });

  it('refuses a phoneTel set with no phoneDisplay text', () => {
    const result = SETTING_SCHEMAS.contact.safeParse({
      ...valid,
      phoneTel: '+639170000000',
      phoneDisplay: '',
    });
    expect(result.success).toBe(false);
  });

  it('allows both phoneTel and phoneDisplay empty together (no primary number at all)', () => {
    const result = SETTING_SCHEMAS.contact.safeParse({
      ...valid,
      phoneTel: '',
      phoneDisplay: '',
    });
    expect(result.success).toBe(true);
  });
});

/* =======================================================================
 * `transfer_operations` fallback (pre-task 0A). This block is the lone,
 * explicitly-requested exception to the fail-loud contract tested above: a
 * missing or malformed `transfer_operations` row must default rather than
 * 500 every tour quote/hold (`assessCapacity()` reads it on every one, not
 * only transfer ones, via `readDefaultDriverTransferCap`). See
 * `content/settings.ts`'s own doc comment for why this key alone gets a
 * fallback.
 * ======================================================================= */
describeWithDb('transfer_operations fallback (pre-task 0A)', () => {
  // Far enough out that no seed or other suite's fixture owns it; harmless
  // to reuse even if another file also locks it, since fileParallelism is
  // off (vitest.config.ts) and the lock row is upserted, not owned.
  const FLEET_DATE = '2098-01-15';

  async function setTransferOperationsRow(value: unknown | undefined) {
    await getDb().delete(settings).where(eq(settings.key, 'transfer_operations'));
    if (value !== undefined) {
      await getDb().insert(settings).values({
        key: 'transfer_operations',
        value,
        updatedAt: new Date(),
      });
    }
  }

  afterEach(async () => {
    vi.restoreAllMocks();
    // Restore the canonical seeded row so any suite that runs later in this
    // file list (e.g. transfer-capacity.test.ts, which asserts the seeded
    // buffer/cap are still the owner's real defaults) sees them, not a
    // fixture this block left behind.
    await setTransferOperationsRow(TRANSFER_OPERATIONS_DEFAULTS);
  });

  afterAll(async () => {
    // `takeFleetDateLock(FLEET_DATE)` creates a lock-anchor row in
    // `fleet_date_slots` nothing else owns — one of the LEAK_TABLES
    // global-setup.ts checks at the end of the run, so this suite must
    // remove exactly what it created (owner decision 2026-10-16, C5).
    await getPool().query('DELETE FROM fleet_date_slots WHERE date = ?', [FLEET_DATE]);
    await resetTestDb();
  });

  it('missing row -> readDefaultDriverTransferCap (every tour quote/hold) returns the default instead of throwing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setTransferOperationsRow(undefined);

    const cap = await getDb().transaction(async (tx) => {
      await takeFleetDateLock(tx, FLEET_DATE);
      return readDefaultDriverTransferCap(tx);
    });

    expect(cap).toBe(TRANSFER_OPERATIONS_DEFAULTS.maxTransferJobsPerDriverPerDay);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toMatch(/transfer_operations/);
    expect(message).toMatch(/missing/i);
  });

  it('missing row -> the plain and transaction readers agree, both logging exactly once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setTransferOperationsRow(undefined);

    const plain = await readTransferOperationsSettings();
    expect(plain).toEqual(TRANSFER_OPERATIONS_DEFAULTS);
    expect(warn).toHaveBeenCalledTimes(1);

    warn.mockClear();
    const viaTx = await getDb().transaction((tx) => readTransferOperationsSettingsTx(tx));
    expect(viaTx).toEqual(TRANSFER_OPERATIONS_DEFAULTS);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('partial row -> missing fields default, present fields kept, and the warning names the missing fields', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setTransferOperationsRow({ bufferMinutes: 90 });

    const result = await readTransferOperationsSettings();

    expect(result).toEqual({
      ...TRANSFER_OPERATIONS_DEFAULTS,
      bufferMinutes: 90,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toContain('minNoticeHours');
    expect(message).toContain('staffQuoteHoldHours');
    expect(message).toContain('maxTransferJobsPerDriverPerDay');
    expect(message).not.toContain('bufferMinutes');
  });

  it('row present but entirely invalid -> full defaults, one warning, no raw value logged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setTransferOperationsRow({
      bufferMinutes: 'a lot',
      secretGuestName: 'should never be logged',
    });

    const result = await readTransferOperationsSettings();

    expect(result).toEqual(TRANSFER_OPERATIONS_DEFAULTS);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toMatch(/invalid/i);
    expect(message).not.toContain('secretGuestName');
    expect(message).not.toContain('a lot');
  });

  it('full, valid row -> returns exactly its own values and never warns', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const value = {
      bufferMinutes: 45,
      minNoticeHours: 4,
      staffQuoteHoldHours: 24,
      maxTransferJobsPerDriverPerDay: 3,
    };
    await setTransferOperationsRow(value);

    const result = await readTransferOperationsSettings();

    expect(result).toEqual(value);
    expect(warn).not.toHaveBeenCalled();
  });
});

/* =======================================================================
 * `show_tours` fallback (Task T15). The SECOND exception to this file's
 * fail-loud contract, and the one with the widest blast radius: unlike
 * `transfer_operations`, whose fallback lives only in its own readers,
 * `show_tours` is resolved inside `readSettings()` itself — because
 * `readSettings()` is what the public `settings.get` every page calls
 * runs, so a missing row here would 500 the WHOLE SITE rather than merely
 * hide the tours. The site-outage test below is the one that proves that,
 * and it is why the carve-out is in the loop rather than in
 * `readShowTours()` alone.
 *
 * The fallback value is `false` — tours hidden. A database that cannot
 * prove tours are meant to be visible must not show them.
 * ======================================================================= */
describeWithDb('show_tours fallback (Task T15)', () => {
  async function setShowToursRow(value: unknown | undefined) {
    await getDb().delete(settings).where(eq(settings.key, 'show_tours'));
    if (value !== undefined) {
      await getDb().insert(settings).values({
        key: 'show_tours',
        value,
        updatedAt: new Date(),
      });
    }
  }

  afterEach(async () => {
    vi.restoreAllMocks();
    // Back to the HARNESS baseline (`seedTestBaseline`, Part C), not the
    // product default: every later test in this file and every later file
    // expects the tour catalog to be visible.
    await setShowToursRow(true);
  });

  afterAll(async () => {
    // Belt and braces: the canonical seeded baseline, harness flip included,
    // for whatever file runs next.
    await resetTestDb();
  });

  it('missing row -> false, warning once and naming the missing row', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setShowToursRow(undefined);

    expect(await readShowTours()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toMatch(/show_tours/);
    expect(message).toMatch(/missing/i);
  });

  it('malformed row -> false, warning once and never logging the stored value', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setShowToursRow('yes');

    expect(await readShowTours()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toMatch(/show_tours/);
    expect(message).toMatch(/invalid/i);
    expect(message).not.toContain('yes');
  });

  /**
   * `0` and `1` are the shape a hand-written `UPDATE settings SET value =
   * 0` leaves behind, and JSON does not make them booleans. They must warn
   * and default, never be coerced — a stored `1` read as `true` would turn
   * the catalog on from a value nothing validated.
   *
   * (`null` is not testable here: `settings.value` is NOT NULL in the
   * schema, so the database refuses that row outright.)
   */
  it('a stored 0 or 1 is malformed, not a coerced boolean', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await setShowToursRow(0);
    expect(await readShowTours()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/invalid/i);

    warn.mockClear();
    await setShowToursRow(1);
    expect(await readShowTours()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/invalid/i);
  });

  it('valid row true -> true, with no warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setShowToursRow(true);

    expect(await readShowTours()).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('valid row false -> false, with no warning (the product default is not a failure)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setShowToursRow(false);

    expect(await readShowTours()).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  /**
   * THE SITE-OUTAGE PROOF, and the reason the carve-out lives inside
   * `readSettings()`'s own loop.
   *
   * A test that only drove `readShowTours()` would pass happily while
   * `settings.get` — the query every single public page makes — was down
   * with `Missing setting: "show_tours"` on any database that had not
   * re-run `db:seed`. So this asserts the WHOLE payload path survives a
   * missing row: `readSettings()` resolves rather than throws, every other
   * block still parses, and `getSettingsPayload()` publishes
   * `showTours: false`.
   */
  it('missing row does NOT take settings.get down — the whole payload still resolves', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setShowToursRow(undefined);

    const blocks = await readSettings();
    expect(blocks.show_tours).toBe(false);
    // Not just the one key: every other block still resolved, which is the
    // claim "the site is up" actually rests on.
    expect(blocks.content_unverified).toBeDefined();
    expect(blocks.business_hours).toHaveLength(7);
    expect(blocks.contact.email.length).toBeGreaterThan(0);

    const payload = await getSettingsPayload(NOW);
    expect(payload.showTours).toBe(false);
    expect(payload.contact.email.length).toBeGreaterThan(0);
  });
});

/* =======================================================================
 * `whatsapp_message` fallback (WhatsApp quote-message plan, Task 1A). The
 * THIRD exception to this file's fail-loud contract — same shape as
 * `show_tours` above: resolved inside `readSettings()`'s own loop, not only
 * in its own reader, because `readSettings()` is what `settings.get` (every
 * public page) runs. "Missing block -> these defaults" is the owner's own
 * requirement, so a guest's WhatsApp link keeps real words before anyone has
 * ever saved this block.
 * ======================================================================= */
describeWithDb('whatsapp_message fallback (Task 1A)', () => {
  async function setWhatsappMessageRow(value: unknown | undefined) {
    await getDb().delete(settings).where(eq(settings.key, 'whatsapp_message'));
    if (value !== undefined) {
      await getDb().insert(settings).values({
        key: 'whatsapp_message',
        value,
        updatedAt: new Date(),
      });
    }
  }

  afterAll(async () => {
    await resetTestDb();
  });

  it('missing row -> defaults, warning once and naming the missing row', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setWhatsappMessageRow(undefined);

    expect(await readWhatsappMessageSettings()).toEqual(WHATSAPP_MESSAGE_DEFAULTS);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toMatch(/whatsapp_message/);
    expect(message).toMatch(/missing/i);
    warn.mockRestore();
  });

  it('malformed row -> defaults, warning once and never logging the stored value', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setWhatsappMessageRow({ general: '', withDetails: 'fine' }); // general fails min(1)

    expect(await readWhatsappMessageSettings()).toEqual(WHATSAPP_MESSAGE_DEFAULTS);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toMatch(/whatsapp_message/);
    expect(message).toMatch(/invalid/i);
    expect(message).not.toContain('fine');
    warn.mockRestore();
  });

  it('a row with an unknown token is malformed and falls back to defaults', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setWhatsappMessageRow({ general: 'Hi', withDetails: 'Route: {{routee}}' });

    expect(await readWhatsappMessageSettings()).toEqual(WHATSAPP_MESSAGE_DEFAULTS);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('valid row -> parsed as stored, with no warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stored = { general: 'Hi! Real message.', withDetails: 'Route: {{route}}' };
    await setWhatsappMessageRow(stored);

    expect(await readWhatsappMessageSettings()).toEqual(stored);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('missing row does NOT take settings.get down — the whole payload still resolves', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setWhatsappMessageRow(undefined);

    const blocks = await readSettings();
    expect(blocks.whatsapp_message).toEqual(WHATSAPP_MESSAGE_DEFAULTS);
    expect(blocks.content_unverified).toBeDefined();
    expect(blocks.contact.email.length).toBeGreaterThan(0);

    const payload = await getSettingsPayload(NOW);
    expect(payload.whatsappMessage).toEqual(WHATSAPP_MESSAGE_DEFAULTS);
    expect(payload.contact.email.length).toBeGreaterThan(0);
    vi.restoreAllMocks();
  });
});

/* =======================================================================
 * `staff_alerts` fallback (owner decision 2026-11-30). The FOURTH carve-out
 * — same shape as `whatsapp_message` above: resolved inside `readSettings()`'s
 * own loop, never thrown on. "Missing block -> defaults (email)" is the
 * owner's own requirement, so a deployment that has never saved this block
 * keeps sending exactly the office emails it already sends.
 * ======================================================================= */
describeWithDb('staff_alerts fallback (owner decision 2026-11-30)', () => {
  async function setStaffAlertsRow(value: unknown | undefined) {
    await getDb().delete(settings).where(eq(settings.key, 'staff_alerts'));
    if (value !== undefined) {
      await getDb().insert(settings).values({
        key: 'staff_alerts',
        value,
        updatedAt: new Date(),
      });
    }
  }

  afterAll(async () => {
    await resetTestDb();
  });

  it('missing row -> defaults (email), warning once and naming the missing row', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setStaffAlertsRow(undefined);

    expect(await readStaffAlertsSettings()).toEqual(STAFF_ALERTS_DEFAULTS);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toMatch(/staff_alerts/);
    expect(message).toMatch(/missing/i);
    warn.mockRestore();
  });

  it('a whatsapp/both row saved while CALLMEBOT_API_KEY was set, read back after the key was unset, falls back to defaults rather than throwing', async () => {
    // This test environment has no CALLMEBOT_API_KEY — exactly the "the key
    // was removed after the save" case `content/settings.ts`'s own note
    // describes. The row below is what a stored row from that moment looks
    // like; it must not take `settings.get` or any staff alert down.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setStaffAlertsRow({ channel: 'whatsapp', whatsappNumber: '+639171234567' });

    expect(await readStaffAlertsSettings()).toEqual(STAFF_ALERTS_DEFAULTS);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toMatch(/staff_alerts/);
    expect(message).toMatch(/invalid/i);
    // Never the phone number.
    expect(message).not.toContain('639171234567');
    warn.mockRestore();
  });

  it('valid email-channel row -> parsed as stored, with no warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stored = { channel: 'email' as const, whatsappNumber: '' };
    await setStaffAlertsRow(stored);

    expect(await readStaffAlertsSettings()).toEqual(stored);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('missing row does NOT take settings.get down — the whole payload still resolves', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setStaffAlertsRow(undefined);

    const blocks = await readSettings();
    expect(blocks.staff_alerts).toEqual(STAFF_ALERTS_DEFAULTS);
    expect(blocks.content_unverified).toBeDefined();

    const payload = await getSettingsPayload(NOW);
    // Admin-only — never published on the public payload.
    expect(payload).not.toHaveProperty('staffAlerts');
    expect(payload.contact.email.length).toBeGreaterThan(0);
    vi.restoreAllMocks();
  });
});

/**
 * The DB-backed half of Task 1A: `getSettingsPayload()` actually wires
 * `hasRealReviews` to `realAggregate()` — the SAME function the JSON-LD
 * `aggregateRating` key is gated on (`server/src/services/ratings.ts`). A
 * fixture tour/destination is used, mirroring `ratings.test.ts`'s own
 * fixture pattern, rather than depending on the seeded baseline's review
 * mix — this proves the flag flips on live DB state, not on what today's
 * seed happens to contain.
 */
describeWithDb('getSettingsPayload() — hasRealReviews (Task 1A)', () => {
  let destinationId = 0;
  let tourId = 0;
  const reviewIds: number[] = [];

  beforeEach(async () => {
    const db = getDb();
    const unique = `__settings_reviews__${Date.now() % 1e9}`;
    const [destination] = await db
      .insert(destinations)
      .values({ name: unique, slug: unique, isActive: false });
    destinationId = destination.insertId;
    const [tour] = await db
      .insert(tours)
      .values({ slug: unique, title: `Fixture tour ${unique}`, destinationId, isActive: false });
    tourId = tour.insertId;
  });

  afterEach(async () => {
    const db = getDb();
    for (const id of reviewIds.splice(0)) {
      await db.delete(reviews).where(eq(reviews.id, id));
    }
    if (tourId) await db.delete(tours).where(eq(tours.id, tourId));
    if (destinationId) await db.delete(destinations).where(eq(destinations.id, destinationId));
  });

  it('reports hasRealReviews: false when no published, non-sample review exists', async () => {
    const payload = await getSettingsPayload(NOW);
    expect(payload.hasRealReviews).toBe(false);
  });

  it('reports hasRealReviews: true once one is published', async () => {
    const db = getDb();
    const [result] = await db.insert(reviews).values({
      tourId,
      name: 'Fixture Reviewer',
      rating: 5,
      body: 'Fixture review body.',
      status: 'published',
      isSample: false,
    });
    reviewIds.push(result.insertId);

    const payload = await getSettingsPayload(NOW);
    expect(payload.hasRealReviews).toBe(true);
  });

  it('stays false for a published SAMPLE review, or a real review that is pending/hidden', async () => {
    const db = getDb();
    const [sample] = await db.insert(reviews).values({
      tourId,
      name: 'Fixture Reviewer',
      rating: 5,
      body: 'Fixture review body.',
      status: 'published',
      isSample: true,
    });
    const [pending] = await db.insert(reviews).values({
      tourId,
      name: 'Fixture Reviewer',
      rating: 5,
      body: 'Fixture review body.',
      status: 'pending',
      isSample: false,
    });
    reviewIds.push(sample.insertId, pending.insertId);

    const payload = await getSettingsPayload(NOW);
    expect(payload.hasRealReviews).toBe(false);
  });
});
