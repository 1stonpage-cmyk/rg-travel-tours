/**
 * The settings screens (Week 7 plan, Task 9). `admin.settings.*` is
 * `adminProcedure('usersSettings')` server-side — owner only; what is pinned
 * here is what the SCREEN itself promises.
 *
 * Three groups of claims, and they are different kinds of claim:
 *
 *  1. **The spec covers the table.** Every key in `@rg/shared`'s
 *     `SETTING_KEYS` appears in exactly one group and has a block. A key added
 *     to the shared list with no screen is invisible rather than broken, which
 *     is why this is a test and not a comment.
 *  2. **The conversion sends the stored TYPE.** `settings.value` is a JSON
 *     column, so `"30"` and `30` are genuinely different stored values and
 *     only one of them passes the block's schema. `fromFormRow` is driven
 *     directly for that, because the proof is about the payload rather than
 *     about any rendering.
 *  3. **The screen behaves.** The five groups are drawn, a block saves what
 *     was typed as the type the server wants, a refusal shows the SERVER's own
 *     sentence rather than a generic one, clearing `content_unverified` takes
 *     two deliberate taps, and a non-owner gets a denied state rather than a
 *     blank page.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { SETTING_KEYS } from '@rg/shared';
import AdminSettingsPage from '@/pages/admin/AdminSettingsPage';
import {
  BLOCKS,
  BLOCKS_BY_KEY,
  GROUPS,
  fromFormRow,
  normalizePermitsBlock,
  toFormRow,
  type FieldSpec,
} from '@/components/admin/settings-blocks';
import { TrpcProviders } from '@/lib/trpc';
import { mockTrpc, mockTrpcError, resetTrpcMock } from './helpers/mock-trpc';

const user = userEvent.setup();

afterEach(() => {
  resetTrpcMock();
});

/**
 * A full, valid set of all nineteen raw blocks — the shape `admin.settings.all`
 * returns. `transfer_operations` (Task T7) and `show_tours` (Task T16) were
 * both missing until this task; their absence is what left the "every shared
 * settings key has exactly one group and one block" test below red at the
 * end of T15 — see that task's report.
 */
const STORED: Record<string, unknown> = {
  content_unverified: true,
  site_seo: { title: 'TravelSugbo', description: 'Cebu day tours', ogImage: null },
  trust: {
    ratingAverage: null,
    ratingCount: null,
    guestsServed: 1200,
    dotAccredited: false,
    depositPercent: 30,
    minReviewsForRating: 3,
  },
  hero: {
    eyebrow: 'Cebu, Philippines',
    headline: 'Book your Cebu tour',
    subtitle: 'Day tours and packages',
    ctaLabel: 'Book now',
    imagePath: '/placeholders/hero.svg',
    imageAlt: 'Cebu coastline',
  },
  announcement: {
    message: 'Limited slots',
    href: null,
    style: 'info',
    startsAt: null,
    endsAt: null,
    isActive: true,
  },
  promo: {
    code: 'EARLYBIRD',
    discountLabel: '10% off',
    headline: 'Book early',
    body: 'Save on your next trip',
    startsAt: null,
    endsAt: null,
    isActive: false,
  },
  business_hours: Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    opensAt: '07:00',
    closesAt: '20:00',
    isClosed: false,
  })),
  payment_methods: [{ key: 'gcash', label: 'GCash', enabled: true, sortOrder: 1 }],
  /*
   * Task 1A's NEW shape (`{ items: [...] }`), replacing the old flat
   * `{ dot, dti, bir }` block — a mix of shown/hidden builtins plus one
   * custom item, so Task 1B's tests can tell builtin-vs-custom rows apart.
   */
  permits: {
    items: [
      {
        key: 'dot',
        label: 'DOT Accreditation No.',
        number: 'DOT-2026-001',
        show: true,
        builtin: true,
      },
      { key: 'dti', label: 'DTI Registration No.', number: null, show: false, builtin: true },
      { key: 'bir', label: 'BIR TIN', number: '123-456-789', show: true, builtin: true },
      {
        key: 'custom-1',
        label: "Mayor's Permit",
        number: 'MP-2026-55',
        show: true,
        builtin: false,
      },
    ],
  },
  how_it_works: [{ step: 1, title: 'Pick a tour', body: 'Choose a date' }],
  why_book_direct: [{ icon: 'shield', title: 'Direct', body: 'No middleman' }],
  faqs: [{ q: 'How do I pay?', a: '{{paymentMethods}}' }],
  contact: {
    address: 'Cebu City',
    tagline: 'Your Cebu guides',
    hoursNote: 'Daily',
    email: 'hello@example.test',
    phoneDisplay: '0917 000 0000',
    phoneTel: '639170000000',
    whatsapp: '639170000000',
    viber: '',
    altPhoneDisplay: '',
    altPhoneTel: '',
    facebook: 'travelsugbo',
    motto: 'Explore Cebu',
    otherServices: { before: 'We also offer', link: 'transfers', after: 'on request.' },
    showCallNumbers: true,
  },
  booking: { minLeadDays: 1, nextDayCutoffTime: '17:00', maxAdvanceDays: 180 },
  show_tours: false,
  transfer_operations: {
    bufferMinutes: 30,
    minNoticeHours: 2,
    staffQuoteHoldHours: 24,
    maxTransferJobsPerDriverPerDay: 4,
  },
  payment_qr: {
    imagePath: null,
    accountName: null,
    accountNumber: null,
    instructions: null,
    isConfigured: false,
  },
  legal_privacy: { markdown: '# Privacy', updatedAt: '2026-01-01T00:00:00.000Z' },
  legal_terms: { markdown: '# Terms', updatedAt: '2026-01-01T00:00:00.000Z' },
};

function renderPage() {
  return render(
    <TrpcProviders>
      <MemoryRouter>
        <AdminSettingsPage />
      </MemoryRouter>
    </TrpcProviders>,
  );
}

/** Opens one block's disclosure by its summary text and returns the `<details>`. */
async function openBlock(title: string | RegExp): Promise<HTMLElement> {
  const summary = await screen.findByText(title);
  await user.click(summary);
  const details = summary.closest('details');
  if (!details) throw new Error('the summary is not inside a <details>');
  return details as HTMLElement;
}

/* ------------------------------------------------------------------ The spec */

describe('the settings block spec', () => {
  it('gives every shared settings key exactly one group and one block', () => {
    const grouped = GROUPS.flatMap((group) => group.keys);
    expect([...grouped].sort()).toEqual([...SETTING_KEYS].sort());
    // Exactly one, not "at least one": a key in two groups would draw two
    // editors for one row and whichever saved last would win silently.
    expect(new Set(grouped).size).toBe(grouped.length);
    for (const key of SETTING_KEYS) {
      expect(BLOCKS_BY_KEY.get(key), `${key} has no block spec`).toBeDefined();
    }
    expect(BLOCKS).toHaveLength(SETTING_KEYS.length);
  });

  it('gives every drawn field a label, and every select some options', () => {
    for (const block of BLOCKS) {
      for (const field of block.fields) {
        if (field.kind === 'stamp' || field.kind === 'rowIndex') continue;
        expect(field.label.length, `${block.key}.${field.name} has no label`).toBeGreaterThan(0);
        if (field.kind === 'select') {
          expect((field.options ?? []).length, `${block.key}.${field.name}`).toBeGreaterThan(1);
        }
      }
    }
  });
});

/* ------------------------------------------------- The conversion, directly */

describe('fromFormRow', () => {
  const fields: readonly FieldSpec[] = [
    { name: 'depositPercent', label: 'Deposit', kind: 'number' },
    { name: 'ratingAverage', label: 'Rating', kind: 'number', nullable: true },
    {
      name: 'dotAccredited',
      label: 'DOT',
      kind: 'select',
      options: [
        { value: 'true', label: 'Yes' },
        { value: 'false', label: 'No' },
      ],
    },
  ];

  /**
   * The `select` above is a hand-written yes/no pair rather than the shared
   * `YES_NO` constant, on purpose: `fromFormRow` recognises a boolean by
   * comparing `options` to that exact array BY REFERENCE, so this proves the
   * recogniser is not matching any two-option select by shape — a copy of the
   * pair stays a string, which is what keeps `announcement.style` (also two
   * options) from being turned into a boolean.
   */
  it('keeps a look-alike yes/no select a STRING, since only the shared pair is a boolean', () => {
    const { record } = fromFormRow(
      { depositPercent: '30', ratingAverage: '', dotAccredited: 'true' },
      fields,
      0,
      new Date(),
    );
    expect(record.dotAccredited).toBe('true');
  });

  it('sends a number as a number and an empty optional field as null', () => {
    const { record, errors } = fromFormRow(
      { depositPercent: '30', ratingAverage: '', dotAccredited: 'false' },
      fields,
      0,
      new Date(),
    );
    expect(errors).toEqual({});
    expect(record.depositPercent).toBe(30);
    expect(record.ratingAverage).toBeNull();
  });

  it('refuses a non-number inline rather than sending it', () => {
    const { errors } = fromFormRow(
      { depositPercent: 'thirty', ratingAverage: '', dotAccredited: 'false' },
      fields,
      0,
      new Date(),
    );
    expect(errors.depositPercent).toMatch(/number/i);
  });

  it('stamps a stamp field with the instant it was given, and a rowIndex with its position', () => {
    const now = new Date('2026-05-04T03:02:01.000Z');
    const { record } = fromFormRow(
      {},
      [
        { name: 'updatedAt', label: 'Updated', kind: 'stamp' },
        { name: 'weekday', label: 'Weekday', kind: 'rowIndex' },
      ],
      4,
      now,
    );
    expect(record.updatedAt).toBe('2026-05-04T03:02:01.000Z');
    expect(record.weekday).toBe(4);
  });

  it('round-trips the real contact block, nested field and all', () => {
    const block = BLOCKS_BY_KEY.get('contact')!;
    const row = toFormRow(STORED.contact, block.fields);
    const { record, errors } = fromFormRow(row, block.fields, 0, new Date());
    expect(errors).toEqual({});
    expect(record).toEqual(STORED.contact);
  });

  /**
   * 7N (Task 9): `trust` was the only settings block with no dedicated
   * round-trip test of its own — same shape as the `contact` test above.
   */
  it('round-trips the real trust block', () => {
    const block = BLOCKS_BY_KEY.get('trust')!;
    const row = toFormRow(STORED.trust, block.fields);
    const { record, errors } = fromFormRow(row, block.fields, 0, new Date());
    expect(errors).toEqual({});
    expect(record).toEqual(STORED.trust);
  });

  /**
   * The seven business-hours rows keep their weekday from their POSITION, so
   * reordering is impossible and nobody can type weekday 9.
   */
  it('round-trips business_hours with the weekday taken from the row position', () => {
    const block = BLOCKS_BY_KEY.get('business_hours')!;
    const rows = (STORED.business_hours as unknown[]).map((entry) =>
      toFormRow(entry, block.fields),
    );
    const value = rows.map(
      (row, index) => fromFormRow(row, block.fields, index, new Date()).record,
    );
    expect(value).toEqual(STORED.business_hours);
  });
});

/* ------------------------------------------------------------------ The screen */

describe('AdminSettingsPage', () => {
  function mockOwner(extra: Record<string, unknown> = {}) {
    mockTrpc({
      'staffAuth.me': { userId: 1, role: 'owner' },
      'admin.settings.all': { settings: STORED, whatsappAlertsReady: true },
      ...extra,
    });
  }

  it('draws the five groups and a disclosure for every block', async () => {
    mockOwner();
    renderPage();

    for (const group of GROUPS) {
      expect(await screen.findByRole('heading', { name: group.title, level: 2 })).toBeVisible();
    }
    for (const block of BLOCKS) {
      expect(await screen.findByText(block.title)).toBeInTheDocument();
    }
  });

  it('sends what was typed as the TYPE the server stores, not as strings', async () => {
    const posted: unknown[] = [];
    mockOwner({
      'admin.settings.write': (input: unknown) => {
        posted.push(input);
        return { ok: true };
      },
    });
    renderPage();

    const details = await openBlock('Bookable date window');
    const furthest = within(details).getByLabelText('Furthest ahead, in days');
    await user.clear(furthest);
    await user.type(furthest, '120');
    await user.click(within(details).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual({
      key: 'booking',
      // Integers and a clock string — never "120".
      value: { minLeadDays: 1, nextDayCutoffTime: '17:00', maxAdvanceDays: 120 },
    });
    expect(await within(details).findByRole('status')).toHaveTextContent('Saved.');
  });

  /**
   * The server's refusal for `booking` names the field and says why no date
   * would be bookable. The screen must show THAT sentence: a generic "could
   * not save" would leave an owner guessing which of three fields was wrong.
   */
  it('shows the SERVER’s own sentence when a block is refused', async () => {
    const message =
      'settings.booking was not saved — maxAdvanceDays must not be below minLeadDays: no date would be bookable';
    mockOwner();
    // A real BAD_REQUEST / 400, through the helper — the screen only passes a
    // server sentence through for a refusal under 500, so a 500 standing in
    // for a 400 here would prove the opposite of what this test claims.
    mockTrpcError('admin.settings.write', 'BAD_REQUEST', message);
    renderPage();

    const details = await openBlock('Bookable date window');
    await user.click(within(details).getByRole('button', { name: 'Save' }));

    const alert = await within(details).findByRole('alert');
    expect(alert).toHaveTextContent('no date would be bookable');
  });

  /**
   * Task 13: The payment_qr validation message changed from dev-text to
   * plain English. This test proves the new message surfaces end-to-end in
   * the admin UI, not just that the server validates correctly.
   */
  it('shows the plain-English payment_qr message when isConfigured is true with empty fields', async () => {
    const message =
      'settings.payment_qr was not saved — Add the QR image, account name and account number before turning on manual transfer.';
    mockOwner();
    mockTrpcError('admin.settings.write', 'BAD_REQUEST', message);
    renderPage();

    const details = await openBlock('Transfer QR and account');
    // Set isConfigured to "Yes" (true) — it's a select element
    const isConfiguredSelect = within(details).getByDisplayValue('No') as HTMLSelectElement;
    await user.selectOptions(isConfiguredSelect, 'true');
    // Leave account name, account number and instructions empty, and click Save
    await user.click(within(details).getByRole('button', { name: 'Save' }));

    const alert = await within(details).findByRole('alert');
    expect(alert).toHaveTextContent(
      'Add the QR image, account name and account number before turning on manual transfer.',
    );
  });

  /**
   * Clearing `content_unverified` publishes the whole site to every search
   * index. One tap must not do it.
   */
  it('takes two deliberate taps to publish the site to search engines', async () => {
    const posted: unknown[] = [];
    mockOwner({
      'admin.settings.write': (input: unknown) => {
        posted.push(input);
        return { ok: true };
      },
    });
    renderPage();

    const details = await openBlock(/content verification/i);
    await user.click(within(details).getByRole('button', { name: /mark the content verified/i }));
    // Still nothing sent — that tap only asked for confirmation.
    expect(posted).toHaveLength(0);
    expect(
      within(details).getByRole('group', { name: /confirm publishing the site/i }),
    ).toBeVisible();

    await user.click(
      within(details).getByRole('button', { name: /yes, publish the site to search engines/i }),
    );
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual({ key: 'content_unverified', value: false });
  });

  /**
   * 7N (Task 9): `FlagBlockEditor` used to read `stored === true`, which
   * treats anything that is NOT the literal boolean `true` — missing,
   * `null`, a malformed value — as verified. That is fail-OPEN on a
   * security-relevant gate (robots.txt, noindex, the production build
   * guard) and the mirror image of `readContentUnverified`'s own rule,
   * which fails CLOSED (an unreadable row there resolves to `true`,
   * "unverified"). A row this screen has not loaded yet must read the
   * same way the server already treats it.
   */
  it('fails CLOSED when content_unverified is missing from the loaded row', async () => {
    const withoutFlag: Record<string, unknown> = { ...STORED };
    delete withoutFlag.content_unverified;
    mockOwner({ 'admin.settings.all': { settings: withoutFlag, whatsappAlertsReady: true } });
    renderPage();

    const details = await openBlock(/content verification/i);
    expect(within(details).getByText(/marked UNVERIFIED/i)).toBeInTheDocument();
    expect(within(details).queryByText(/marked verified/i)).toBeNull();
    // The unverified branch's own action, not the "already verified" one.
    expect(
      within(details).getByRole('button', { name: /mark the content verified/i }),
    ).toBeInTheDocument();
  });

  it('adds and removes a row on a repeating block, and sends the whole list', async () => {
    const posted: unknown[] = [];
    mockOwner({
      'admin.settings.write': (input: unknown) => {
        posted.push(input);
        return { ok: true };
      },
    });
    renderPage();

    const details = await openBlock('Frequently asked questions');
    await user.click(within(details).getByRole('button', { name: /add an entry/i }));
    await user.type(
      within(details).getByLabelText(/^Question$/, { selector: '#faqs-1-q' }),
      'Why?',
    );
    await user.type(
      within(details).getByLabelText(/^Answer$/, { selector: '#faqs-1-a' }),
      'Because.',
    );
    await user.click(within(details).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual({
      key: 'faqs',
      value: [
        { q: 'How do I pay?', a: '{{paymentMethods}}' },
        { q: 'Why?', a: 'Because.' },
      ],
    });
  });

  /**
   * CLAUDE.md: 44px minimum tap targets, and most of this console is used on a
   * phone. Every control inside an opened block carries a REAL 44px tap
   * target — the `.tap-target` utility (`min-h-11 min-w-11`) on a plain
   * input/select, the admin pill system's own `h-11` (DEMO POLISH batch,
   * 2026-11-09), or `row`/`row-amber`'s compact `h-8` with its invisible
   * `::before` hit-area extension — asserted over whatever the block renders
   * rather than over a list of names, so a field type added later is covered
   * too.
   */
  it('gives every control in an opened block a real 44px tap target', async () => {
    mockOwner();
    renderPage();

    const details = await openBlock('Transfer QR and account');
    const controls = [
      ...within(details).getAllByRole('textbox'),
      ...within(details).getAllByRole('combobox'),
      ...within(details).getAllByRole('button'),
    ];
    expect(controls.length).toBeGreaterThan(4);
    for (const control of controls) {
      const className = control.className;
      const hasRealTapTarget =
        /\btap-target\b/.test(className) ||
        /\bh-11\b/.test(className) ||
        (/\bh-8\b/.test(className) && /before:-inset-y-1\.5/.test(className));
      expect(hasRealTapTarget, `${control.id || control.textContent} is under 44px`).toBe(true);
    }
  });

  /** `business_hours` is exactly seven days — the screen offers no way to change that. */
  it('offers no Add or Remove on the fixed-length business hours', async () => {
    mockOwner();
    renderPage();

    const details = await openBlock('Business hours');
    expect(within(details).queryByRole('button', { name: /add an entry/i })).toBeNull();
    expect(within(details).queryByRole('button', { name: /^remove/i })).toBeNull();
    // And every weekday is named, so a row cannot be misread for another.
    expect(within(details).getByRole('heading', { name: 'Sunday', level: 4 })).toBeVisible();
    expect(within(details).getByRole('heading', { name: 'Saturday', level: 4 })).toBeVisible();
  });

  /** The markdown blocks get a plain textarea and say so. No preview, no library. */
  it('edits the legal documents in a plain textarea, noting that they render as Markdown', async () => {
    mockOwner();
    renderPage();

    const details = await openBlock('Privacy notice');
    const area = within(details).getByLabelText(/privacy notice \(markdown\)/i);
    expect(area.tagName).toBe('TEXTAREA');
    expect(details.textContent).toMatch(/rendered as Markdown/i);
    expect(area).toHaveValue('# Privacy');
  });

  /**
   * Task 4 (hide-call-numbers plan, owner decision 2026-11-27). Unlike
   * `show_tours` above, this is an ordinary field INSIDE the `contact`
   * object block — saved by that block's own Save button, not a separate
   * auto-save toggle — drawn with the same `role="switch"` markup as
   * `ToggleBlockEditor` and the accreditation "Show" switch.
   */
  describe('Contact details — showCallNumbers switch', () => {
    it('shows a labeled switch with the owner-specified helper text', async () => {
      mockOwner();
      renderPage();

      const details = await openBlock('Contact details');
      expect(within(details).getByText('Show phone numbers for calls/SMS')).toBeInTheDocument();
      expect(
        within(details).getByText(
          'Off = guests only see WhatsApp and Viber. The numbers still power those buttons.',
        ),
      ).toBeInTheDocument();
      const toggle = within(details).getByRole('switch', { name: /show phone numbers/i });
      // STORED.contact.showCallNumbers is true.
      expect(toggle).toHaveAttribute('aria-checked', 'true');
    });

    /**
     * BUG-118 shape, caught by the plan's own research: a `contact` row
     * saved before this field existed has no `showCallNumbers` key at all.
     * Clicking Save without touching anything must still send the
     * documented default (`true`) — a successful-looking save silently
     * flipping it to `false` is exactly the incident this rule exists to
     * prevent (see `toFormRow`'s `defaultValue` handling).
     */
    it('a legacy row with no showCallNumbers key still saves true, not false', async () => {
      const legacyContact: Record<string, unknown> = { ...(STORED.contact as object) };
      delete legacyContact.showCallNumbers;
      const posted: unknown[] = [];
      mockOwner({
        'admin.settings.all': {
          settings: { ...STORED, contact: legacyContact },
          whatsappAlertsReady: true,
        },
        'admin.settings.write': (input: unknown) => {
          posted.push(input);
          return { ok: true };
        },
      });
      renderPage();

      const details = await openBlock('Contact details');
      await user.click(within(details).getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]).toEqual(
        expect.objectContaining({
          key: 'contact',
          value: expect.objectContaining({ showCallNumbers: true }),
        }),
      );
    });
  });

  /**
   * Task T16, Part A/D. `show_tours` is an ORDINARY feature switch (unlike
   * `content_unverified`'s two-step confirm above): one tap, no confirm,
   * `admin.settings.write` called immediately with the flipped boolean.
   */
  describe('show_tours toggle', () => {
    /**
     * This is a different claim from "the settings block spec" describe's
     * "exactly one group and one block" test above: that one proves
     * `show_tours` is in exactly one group, but not WHICH one. Proven able
     * to fail independently of that test by moving `show_tours` to a
     * different single group (`site-seo`) — the spec test stayed green
     * (still exactly one group) while this one correctly reddened on the
     * missing "Business" heading.
     */
    it('is drawn exactly once, under Business', async () => {
      mockOwner();
      renderPage();

      const business = await screen.findByRole('heading', { name: 'Business', level: 2 });
      const section = business.closest('section') as HTMLElement;
      expect(within(section).getAllByText('Show tours on the website')).toHaveLength(1);
      // Not a second copy drawn anywhere else on the page.
      expect(screen.getAllByText('Show tours on the website')).toHaveLength(1);
    });

    it('calls admin.settings.write with the flipped boolean on one tap, with no confirm step', async () => {
      const posted: unknown[] = [];
      mockOwner({
        'admin.settings.write': (input: unknown) => {
          posted.push(input);
          return { ok: true };
        },
      });
      renderPage();

      const details = await openBlock('Show tours on the website');
      const toggle = within(details).getByRole('switch');
      // STORED.show_tours is false.
      expect(toggle).toHaveAttribute('aria-checked', 'false');

      await user.click(toggle);
      await waitFor(() => expect(posted).toEqual([{ key: 'show_tours', value: true }]));
      expect(await within(details).findByRole('status')).toHaveTextContent('Saved.');
    });

    it('surfaces a failed write in an alert, rather than appearing to succeed', async () => {
      mockOwner();
      mockTrpcError('admin.settings.write', 'INTERNAL_SERVER_ERROR', 'mock failure');
      renderPage();

      const details = await openBlock('Show tours on the website');
      const toggle = within(details).getByRole('switch');
      await user.click(toggle);

      expect(await within(details).findByRole('alert')).toHaveTextContent(
        /could not save show tours on the website/i,
      );
      expect(within(details).queryByRole('status')).toBeNull();
    });
  });

  /**
   * Task 1B. The `permits` block replaced its flat `{ dot, dti, bir }` grid
   * with a bespoke list editor (`AccreditationBlockEditor`): one row per
   * item, builtins first (fixed label, never deletable), then custom items.
   */
  describe('permits block (accreditation numbers)', () => {
    it('renders the three builtins with their canonical labels as plain text, not an editable Name field', async () => {
      mockOwner();
      renderPage();
      const details = await openBlock('Accreditation numbers');

      for (const label of ['DOT Accreditation No.', 'DTI Registration No.', 'BIR TIN']) {
        expect(within(details).getByText(label)).toBeInTheDocument();
      }
      // Only the one custom row ("Mayor's Permit") has an editable Name field.
      expect(within(details).getAllByRole('textbox', { name: 'Name' })).toHaveLength(1);
    });

    it("renders the custom item's name as an editable input", async () => {
      mockOwner();
      renderPage();
      const details = await openBlock('Accreditation numbers');

      const nameInputs = within(details).getAllByRole('textbox', { name: 'Name' });
      expect(nameInputs).toHaveLength(1);
      expect(nameInputs[0]).toHaveValue("Mayor's Permit");
    });

    it('offers no delete control on a builtin row, and removes a custom row on delete', async () => {
      mockOwner();
      renderPage();
      const details = await openBlock('Accreditation numbers');

      for (const label of ['DOT Accreditation No.', 'DTI Registration No.', 'BIR TIN']) {
        expect(within(details).queryByRole('button', { name: `Remove ${label}` })).toBeNull();
      }

      expect(within(details).getByDisplayValue("Mayor's Permit")).toBeInTheDocument();
      await user.click(within(details).getByRole('button', { name: "Remove Mayor's Permit" }));
      expect(within(details).queryByDisplayValue("Mayor's Permit")).toBeNull();
    });

    it('adds a new custom row via "Add accreditation", with Show off and empty fields', async () => {
      mockOwner();
      renderPage();
      const details = await openBlock('Accreditation numbers');

      await user.click(within(details).getByRole('button', { name: 'Add accreditation' }));

      const nameInputs = within(details).getAllByRole('textbox', { name: 'Name' });
      expect(nameInputs).toHaveLength(2);
      expect(nameInputs[1]).toHaveValue('');

      const switches = within(details).getAllByRole('switch');
      expect(switches.at(-1)).toHaveAttribute('aria-checked', 'false');
    });

    it('flips aria-checked when a switch is toggled', async () => {
      mockOwner();
      renderPage();
      const details = await openBlock('Accreditation numbers');

      // Rows are dot, dti, bir, custom-1 in that order — bir starts shown.
      const birSwitch = within(details).getAllByRole('switch')[2]!;
      expect(birSwitch).toHaveAttribute('aria-checked', 'true');
      await user.click(birSwitch);
      expect(birSwitch).toHaveAttribute('aria-checked', 'false');
    });

    it('warns and disables Save when a switched-on row has no number, and clears once filled', async () => {
      mockOwner();
      renderPage();
      const details = await openBlock('Accreditation numbers');

      // dti starts hidden with no number.
      const dtiSwitch = within(details).getAllByRole('switch')[1]!;
      expect(dtiSwitch).toHaveAttribute('aria-checked', 'false');

      await user.click(dtiSwitch);
      expect(dtiSwitch).toHaveAttribute('aria-checked', 'true');
      expect(
        await within(details).findByText(/add the number before switching this on/i),
      ).toBeInTheDocument();
      expect(within(details).getByRole('button', { name: 'Save' })).toBeDisabled();

      const numberInputs = within(details).getAllByRole('textbox', { name: 'Number' });
      await user.type(numberInputs[1]!, 'DTI-2026-99');

      expect(within(details).queryByText(/add the number before switching this on/i)).toBeNull();
      expect(within(details).getByRole('button', { name: 'Save' })).not.toBeDisabled();
    });

    it('shows a live count of switches currently on, updating as they are toggled', async () => {
      mockOwner();
      renderPage();
      const details = await openBlock('Accreditation numbers');

      // dot, bir and custom-1 are on in the fixture; dti is off.
      expect(within(details).getByText('3 shown on the website')).toBeInTheDocument();

      const dotSwitch = within(details).getAllByRole('switch')[0]!;
      await user.click(dotSwitch);
      expect(within(details).getByText('2 shown on the website')).toBeInTheDocument();
    });

    it('saves {key:"permits", value:{items:[...]}}, builtins first then custom', async () => {
      const posted: unknown[] = [];
      mockOwner({
        'admin.settings.write': (input: unknown) => {
          posted.push(input);
          return { ok: true };
        },
      });
      renderPage();
      const details = await openBlock('Accreditation numbers');

      await user.click(within(details).getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]).toEqual({
        key: 'permits',
        value: {
          items: [
            {
              key: 'dot',
              label: 'DOT Accreditation No.',
              number: 'DOT-2026-001',
              show: true,
              builtin: true,
            },
            {
              key: 'dti',
              label: 'DTI Registration No.',
              number: null,
              show: false,
              builtin: true,
            },
            { key: 'bir', label: 'BIR TIN', number: '123-456-789', show: true, builtin: true },
            {
              key: 'custom-1',
              label: "Mayor's Permit",
              number: 'MP-2026-55',
              show: true,
              builtin: false,
            },
          ],
        },
      });
      expect(await within(details).findByRole('status')).toHaveTextContent('Saved.');
    });
  });

  /**
   * `staff_alerts` (owner decision 2026-11-30) — the "Staff alerts" block's
   * own bespoke editor. Four claims: the radio choice saves, an empty number
   * on WhatsApp/Both is refused LOCALLY (no POST at all), the status line
   * reads the server's `whatsappAlertsReady` boolean, and "Send test
   * message" calls its own mutation and reports success or failure.
   */
  describe('Staff alerts', () => {
    it('saves the chosen channel and number', async () => {
      const posted: unknown[] = [];
      mockOwner({
        'admin.settings.write': (input: unknown) => {
          posted.push(input);
          return { ok: true };
        },
      });
      renderPage();

      const details = await openBlock('Staff alerts');
      await user.click(within(details).getByRole('radio', { name: 'WhatsApp' }));
      await user.type(within(details).getByLabelText(/WhatsApp number/i), '+639171234567');
      await user.click(within(details).getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]).toEqual({
        key: 'staff_alerts',
        value: { channel: 'whatsapp', whatsappNumber: '+639171234567' },
      });
    });

    it('refuses locally — no save — when WhatsApp is chosen with no number', async () => {
      const posted: unknown[] = [];
      mockOwner({
        'admin.settings.write': (input: unknown) => {
          posted.push(input);
          return { ok: true };
        },
      });
      renderPage();

      const details = await openBlock('Staff alerts');
      await user.click(within(details).getByRole('radio', { name: 'Both' }));
      await user.click(within(details).getByRole('button', { name: 'Save' }));

      expect(within(details).getByText(/A WhatsApp number is required/i)).toBeInTheDocument();
      expect(posted).toHaveLength(0);
    });

    it('shows "not configured" when the server has no CallMeBot key', async () => {
      mockOwner({
        'admin.settings.all': {
          settings: {
            ...STORED,
            staff_alerts: { channel: 'whatsapp', whatsappNumber: '+639171234567' },
          },
          whatsappAlertsReady: false,
        },
      });
      renderPage();

      const details = await openBlock('Staff alerts');
      expect(
        within(details).getByText(/not configured \(server key missing\)/i),
      ).toBeInTheDocument();
      expect(within(details).getByRole('button', { name: 'Send test message' })).toBeDisabled();
    });

    it('sends a test message and reports success', async () => {
      mockOwner({
        'admin.settings.all': {
          settings: {
            ...STORED,
            staff_alerts: { channel: 'whatsapp', whatsappNumber: '+639171234567' },
          },
          whatsappAlertsReady: true,
        },
        'admin.settings.sendTestWhatsApp': () => ({ ok: true }),
      });
      renderPage();

      const details = await openBlock('Staff alerts');
      const button = within(details).getByRole('button', { name: 'Send test message' });
      expect(button).toBeEnabled();
      await user.click(button);

      expect(await within(details).findByRole('status')).toHaveTextContent('Test message sent');
    });

    it('reports a refusal when the test message fails', async () => {
      mockOwner({
        'admin.settings.all': {
          settings: {
            ...STORED,
            staff_alerts: { channel: 'whatsapp', whatsappNumber: '+639171234567' },
          },
          whatsappAlertsReady: true,
        },
      });
      // `SERVICE_UNAVAILABLE` is a 5xx — `describeSettingsError`'s own rule
      // ("only passes a server sentence through for a refusal under 500")
      // means this surfaces the local fallback, not the server's wording;
      // this test pins exactly that, not a parroted server message.
      mockTrpcError(
        'admin.settings.sendTestWhatsApp',
        'SERVICE_UNAVAILABLE',
        'Could not reach WhatsApp. Check the number and try again in a moment.',
      );
      renderPage();

      const details = await openBlock('Staff alerts');
      await user.click(within(details).getByRole('button', { name: 'Send test message' }));

      expect(await within(details).findByRole('alert')).toHaveTextContent(
        'Could not send the test message.',
      );
    });
  });

  it('gives a dispatcher a denied state rather than nineteen forms', async () => {
    mockTrpc({
      'staffAuth.me': { userId: 2, role: 'dispatcher', mustChangePassword: false },
      'admin.settings.all': { settings: STORED, whatsappAlertsReady: true },
    });
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Only the owner can change the settings.',
    );
    expect(screen.queryByText('Business hours')).toBeNull();
  });
});

/**
 * `normalizePermitsBlock`'s LEGACY branch (final review batch, Fix 4). Zero
 * coverage before this: `STORED.permits` above is only ever the new
 * `{ items: [...] }` shape, but a legacy `{ dot, dti, bir }` raw row is
 * exactly what the admin's FIRST real visit to this screen sees on a
 * database no migration has touched.
 */
describe('normalizePermitsBlock', () => {
  it('upgrades a legacy { dot, dti, bir } row to three builtin items, all hidden', () => {
    const result = normalizePermitsBlock({ dot: 'DOT-1', dti: null, bir: null });

    expect(result).toEqual([
      { key: 'dot', label: 'DOT Accreditation No.', number: 'DOT-1', show: false, builtin: true },
      { key: 'dti', label: 'DTI Registration No.', number: '', show: false, builtin: true },
      { key: 'bir', label: 'BIR TIN', number: '', show: false, builtin: true },
    ]);
  });

  /**
   * `normalizePermitsBlock` builds `byKey` as `new Map(items.map(...))`,
   * which is last-wins on a repeated key, and then derives the builtin rows
   * from that map while filtering custom items down to "not a builtin key" —
   * so a stored row with two entries both keyed `dot` collapses to the
   * BUILTIN row only (the duplicate is not kept as a second, separate row),
   * carrying whichever entry's fields were LAST in the array. Asserted here
   * as the function's actual, real behavior — not a claim about what ought
   * to happen with a row the server itself would already have refused.
   */
  it('a stored row with two entries sharing the builtin key "dot" keeps only the last one', () => {
    const result = normalizePermitsBlock({
      items: [
        { key: 'dot', label: 'DOT Accreditation No.', number: 'FIRST', show: false, builtin: true },
        { key: 'dot', label: 'DOT Accreditation No.', number: 'SECOND', show: true, builtin: true },
      ],
    });

    expect(result).toHaveLength(3);
    const dot = result.find((item) => item.key === 'dot');
    expect(dot).toEqual({
      key: 'dot',
      label: 'DOT Accreditation No.',
      number: 'SECOND',
      show: true,
      builtin: true,
    });
  });
});
