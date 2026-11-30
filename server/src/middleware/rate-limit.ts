import { rateLimit } from 'express-rate-limit';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * `@trpc/server`'s own answer for a BATCH whose results do not share one
 * status: `getHTTPStatusCode` collects every result's status into a `Set`
 * and returns 207 the moment that set holds more than one value
 * (`dist/getErrorShape-B0JBUs-i.mjs`). So 207 means "some of these calls
 * failed and some did not" — never "all fine".
 *
 * It is spelled out here because `express-rate-limit`'s default notion of
 * success is `statusCode < 400` (`dist/index.mjs`), under which 207 reads
 * as a success. For a limiter that counts FAILED attempts only, that
 * reading is the bypass described in `requestWasSuccessful` below.
 */
const MIXED_BATCH_STATUS = 207;

/**
 * How many of a request's procedure calls this limiter is scoped to —
 * **counting occurrences, not distinct names**, because a batch may name
 * the same procedure fifty times and that is fifty attempts.
 *
 * ## The path shape — mirrored from tRPC's own derivation, not invented
 *
 * Round 1 of review found that a hand-rolled "strip `/trpc/`" normalization
 * (whatever shape it assumed) kept missing a shape tRPC itself actually
 * produces, which fails the limiter *open* — the exact opposite of safe.
 * So this doesn't normalize independently; it reproduces, line for line,
 * what `@trpc/server`'s Express adapter and `resolveResponse` do before a
 * procedure resolves:
 *
 * 1. `adapters/express.mjs`: `path = req.path.slice(req.path.lastIndexOf('/') + 1)`
 *    — only the segment after the LAST `/` survives. `/trpc/x/inquiries.create`
 *    resolves the same as `/x/inquiries.create` would: tRPC takes
 *    `inquiries.create`, ignoring everything before the last slash. (This
 *    also means the `/trpc` mount prefix is irrelevant either way — tRPC
 *    never looks at anything before the last `/`, so whether Express has
 *    already stripped the mount prefix from `req.path` or not makes no
 *    difference here, which sidesteps the mount-prefix question round 1 got
 *    wrong a different way.)
 * 2. `resolveResponse-*.mjs`: `path: decodeURIComponent(opts.path)` — that
 *    segment is then percent-decoded. `/trpc/inquiries%2Ecreate` and
 *    `/trpc/%69nquiries.create` both decode to `inquiries.create`.
 *
 * `client/src/lib/trpc.ts`'s `httpBatchLink` joins batched procedure names
 * with a comma in that same last segment (confirmed against a real batched
 * call — see task-1.7-report.md), so the decoded segment is split on `,`
 * same as before.
 *
 * A malformed percent-escape (`%zz`) makes `decodeURIComponent` throw a
 * `URIError`. tRPC's own resolveResponse would surface that as a 400 to the
 * caller; an unguarded throw here would instead crash this middleware into
 * an unhandled 500. Caught and counted as ONE attempt — a request too
 * malformed to parse should fail closed, not bypass the limiter.
 */
function countMatchedCalls(path: string, procedures: string[]): number {
  const lastSegment = path.slice(path.lastIndexOf('/') + 1);
  let decoded: string;
  try {
    decoded = decodeURIComponent(lastSegment);
  } catch {
    return 1; // malformed escape: fail CLOSED, count it against the limit
  }
  return decoded.split(',').filter((p) => procedures.includes(p)).length;
}

/**
 * Wraps `express-rate-limit` so it only counts/limits requests that target
 * one of `procedures` — every other tRPC procedure (and any non-tRPC
 * request under the mount path) passes through untouched — and so that it
 * counts one attempt **per matched procedure call**, not per HTTP request.
 *
 * ## Why per CALL (final whole-branch review, F1, second half)
 *
 * Every limit this repo is written against is per attempt: §7's "5 failed
 * attempts per IP per 15 minutes", Ruling 5's "5 hold creations per IP per
 * 15 minutes". A tRPC batch is ONE request carrying N calls, so a limiter
 * that counts requests gave an attacker N attempts per unit of budget — 50
 * failed lookups, or 50 `createHold` calls with a fresh email on each, for
 * one hit. The generous unscoped `/trpc` backstop in `app.ts` bounds
 * requests, not calls, so it did not restore either guarantee.
 *
 * The mechanism is deliberately NOT a cleverer store or a hand-rolled
 * counter: the limiter below is simply RUN once per matched call, so every
 * one of the library's own behaviours (the store, the headers, the 429
 * handler, and the `skipSuccessfulRequests` give-back) applies per attempt
 * exactly as it already did per request. Two consequences worth knowing:
 *
 *  * **The loop is self-bounding.** `express-rate-limit` answers 429 (and
 *    does not call `next`) as soon as `totalHits > limit`, so a batch of a
 *    thousand matched calls stops at `limit + 1` invocations. There is no
 *    unbounded work, and no risk of piling up response listeners.
 *  * **An all-successful batch still costs nothing** under
 *    `skipSuccessfulRequests`: N increments on the way in, N give-backs on
 *    `finish`, net zero.
 *
 * No legitimate client traffic batches two matched calls together: each of
 * `inquiries.create`, `newsletter.subscribe` and `checkout.createHold` is
 * its own form submit, and `checkout.bookingLookup` has one caller. So the
 * unit changing from request to call costs a real guest nothing.
 *
 * `validate: { singleCount: false }` turns off the library's development
 * assertion that one request increments one key at most once. That
 * assertion encodes the very behaviour this limiter must NOT have; it is a
 * dev-time lint, not a guarantee, and it would otherwise log an
 * `ERR_ERL_DOUBLE_COUNT` error for every batched call.
 *
 * ## Backstop
 *
 * Enumerating every shape tRPC's path resolution can take already missed
 * one real case in round 1. Rather than trust this list is now exhaustive,
 * `createApp` also mounts a generous, unscoped limiter on all of `/trpc`
 * (see app.ts) — so the failure mode for any shape nobody thought of is
 * "limited generously," not "unlimited."
 */
export function createProcedureRateLimit(
  procedures: string[],
  opts: { windowMs: number; max: number; skipSuccessfulRequests?: boolean },
): RequestHandler {
  const limiter = rateLimit({
    windowMs: opts.windowMs,
    limit: opts.max,
    standardHeaders: true,
    legacyHeaders: false,
    // Opt-in, defaulting to `false` so every existing caller (driver login,
    // the checkout-hold cap) keeps counting every matched call exactly as
    // before.
    skipSuccessfulRequests: opts.skipSuccessfulRequests ?? false,
    /*
     * **A 207 is NOT a success.** This override is the first half of the
     * final whole-branch review's F1 fix, and it replaces a comment here
     * that asserted the opposite ("a NOT_FOUND/BAD_REQUEST/... TRPCError
     * always maps to 4xx, so 'skip successes' and 'count failures only' are
     * the same instruction to this library"). That is true of a SINGLE
     * call and false of a batch: `getHTTPStatusCode` answers 207 for mixed
     * results (see MIXED_BATCH_STATUS above), the library's default read
     * `statusCode < 400` classed that as a success, and the hit taken for
     * the failed call in the batch was handed straight back. A batched
     * `checkout.bookingLookup,checkout.quote` carrying one wrong ref and
     * one good quote was therefore free, without limit — a ref oracle on
     * the endpoint §7 caps at five failed attempts. MEASURED against the
     * previous code: twelve consecutive 207s, never a 429.
     *
     * The safe reading of "some of these failed" for a limiter whose job is
     * to count failures is: not a success. It can over-count — a batch
     * whose lookup SUCCEEDED and whose sibling call failed is counted —
     * and that is the correct direction to be wrong in for a security
     * control. The common shapes are both exact: an all-successful batch is
     * 200 (given back), an all-failed batch is the shared 4xx (counted).
     */
    requestWasSuccessful: (_req: Request, res: Response) =>
      res.statusCode < 400 && res.statusCode !== MIXED_BATCH_STATUS,
    // Counted once per matched call by the handler below, deliberately —
    // see this factory's note. The library's one-hit-per-request assertion
    // is the behaviour being fixed, so it is turned off rather than worked
    // around.
    validate: { singleCount: false },
  });

  /*
   * Matching lives here rather than in the library's `skip` option because
   * the number of matches is now the number of times the limiter runs. An
   * unmatched request is passed straight through, exactly as `skip: true`
   * did: no counting, no headers.
   *
   * `limiter` only calls `next` when it let the attempt through, so the
   * first call that exceeds the budget answers 429 and this chain stops —
   * which is also what bounds the loop at `limit + 1` iterations.
   */
  return (req, res, next) => {
    let remaining = countMatchedCalls(req.path, procedures);
    if (remaining === 0) {
      next();
      return;
    }
    const countOne: NextFunction = (err?: unknown) => {
      if (err) {
        next(err);
        return;
      }
      if (remaining === 0) {
        next();
        return;
      }
      remaining -= 1;
      limiter(req, res, countOne);
    };
    countOne();
  };
}

/**
 * The per-IP third of the driver PIN lockout policy (BUILD_SPEC §8, owner
 * decision Q9, task 21): **10 attempts per 15 minutes per IP**.
 *
 * The other two limits are per driver and live in
 * `services/driver-lockout.ts`. This one is what makes a six-digit PIN safe
 * at all: 1,000,000 combinations at 10 attempts per 15 minutes is centuries,
 * and it is the only one of the three that costs an attacker anything when
 * they spread their guesses across every driver code in turn.
 *
 * **A factory, not a module-level handler.** `rateLimit()` allocates a
 * counter store on construction, so a module-level singleton would share one
 * counter across every `createApp()` in the test suite — the kind of
 * cross-test coupling that makes a limiter test pass or fail depending on
 * file order. Every other limiter in this codebase is likewise built inside
 * `createApp`.
 *
 * **Mounted, in `app.ts` (Week 6, `df3bb41`).** `createDriverLoginLimiter()` is
 * built and mounted there, above `cookieParser` and the tRPC mount, so a
 * limited request never reaches a procedure. `'driver.login'` below is no
 * longer a proposal — `_app.ts` mounts `driverAuthRouter` under the `driver`
 * namespace, so the login mutation's tRPC path is observed to be exactly
 * `driver.login`, matching this list. `driver-lockout.test.ts` carries a
 * guard that fails the build if a driver-login procedure is ever added to the
 * router without this limiter being mounted in `app.ts`, so the choice was
 * "mount it with the route" rather than "hope someone remembers" — and that
 * guard, plus `app.ts:192`, is what keeps this comment honest going forward.
 */
export const DRIVER_LOGIN_IP_WINDOW_MS = 15 * 60_000;
export const DRIVER_LOGIN_IP_MAX = 10;
/** The procedure name this limiter is scoped to — confirmed by `_app.ts`'s mount. */
export const DRIVER_LOGIN_PROCEDURES = ['driver.login'] as const;

export function createDriverLoginLimiter(): RequestHandler {
  return createProcedureRateLimit([...DRIVER_LOGIN_PROCEDURES], {
    windowMs: DRIVER_LOGIN_IP_WINDOW_MS,
    max: DRIVER_LOGIN_IP_MAX,
  });
}

/**
 * Week 3 checkout plan, Task 6, Ruling 5 / owner decision Q4: **5 hold
 * creations per IP per 15 minutes** on `checkout.createHold`.
 *
 * Distinct from `MAX_ACTIVE_HOLDS_PER_GUEST` in `services/create-hold.ts`
 * (two active unpaid holds per email/phone, checked under the lock): that
 * cap is per IDENTITY and only catches a guest who gives a consistent email
 * or phone. This one is per IP and catches a script hammering the endpoint
 * with a fresh email/phone on every call — the case the per-guest cap
 * cannot see at all.
 *
 * **Mounted immediately**, unlike `createDriverLoginLimiter()` above: this
 * task ships the route it guards in the same commit, so there is no
 * "guessed procedure name" problem — see `app.ts`.
 *
 * **`checkout.createHoldTransfer` shares this ONE budget** (transfers-launch
 * plan, Task T11). Ruling 5 caps hold CREATIONS per IP, and a transfer hold is
 * a hold: it takes fleet capacity for a date, reserves a coupon use and spends
 * the same per-guest pool (`assertUnderHoldCaps` counts both products), so a
 * second budget of its own would simply double what one script may take.
 * Nothing legitimate batches the two together, so counting per matched call
 * (see `createProcedureRateLimit`) costs a real guest nothing.
 */
export const CHECKOUT_HOLD_WINDOW_MS = 15 * 60_000;
export const CHECKOUT_HOLD_MAX = 5;
export const CHECKOUT_HOLD_PROCEDURES = [
  'checkout.createHold',
  'checkout.createHoldTransfer',
] as const;

export function createCheckoutHoldLimiter(): RequestHandler {
  return createProcedureRateLimit([...CHECKOUT_HOLD_PROCEDURES], {
    windowMs: CHECKOUT_HOLD_WINDOW_MS,
    max: CHECKOUT_HOLD_MAX,
  });
}

/**
 * Week 3 checkout plan, Task 10, §7: the guest self-service booking lookup
 * (`checkout.bookingLookup`, ref + email) is capped at **5 FAILED attempts
 * per IP per 15 minutes**.
 *
 * **Failures only — `skipSuccessfulRequests: true`, and that is the one way
 * this limiter differs from `createCheckoutHoldLimiter()` above.** §7 caps
 * "failed attempts", not requests: a guest who keeps re-checking their own
 * real booking (a correct ref + email, answered 200) must never be locked
 * out of reading it. Every wrong pairing resolves to `bookingNotFound()` in
 * `routers/public/checkout.ts`, which tRPC maps to a 4xx — that is what gets
 * counted.
 *
 * **It is "attempts", not requests, in both directions** (final
 * whole-branch review, F1): a mixed-status batch (207) counts rather than
 * being given back, and N failed lookups batched into one request count N
 * times. Both are `createProcedureRateLimit`'s doing, not this function's —
 * see its note and `MIXED_BATCH_STATUS`. This procedure is a QUERY, so the
 * shape that bypass arrived in is a GET batch (`httpBatchLink` POSTs only
 * mutations; a POST here answers 405).
 *
 * **Mounted immediately**, like the hold limiter and unlike the driver-login
 * one: this task ships `checkout.bookingLookup` in the same commit, so there
 * is no "guessed procedure name" problem.
 */
export const BOOKING_LOOKUP_WINDOW_MS = 15 * 60_000;
export const BOOKING_LOOKUP_MAX = 5;
/*
 * BOTH procedures that take a booking ref + email (Week 4, Task 2).
 *
 * `portal.login` is the same credential pair against the same booking as
 * `checkout.bookingLookup`, so they are ONE attack surface and share ONE
 * budget. A separate limiter for the login would have given an attacker
 * five guesses here plus five on the lookup for the same pair — ten
 * against the five §7 sets.
 */
export const BOOKING_LOOKUP_PROCEDURES = ['checkout.bookingLookup', 'portal.login'] as const;

/**
 * Staff login, per IP (Week 4, Task 5; owner instruction 2026-10-14).
 *
 * The per-EMAIL half lives in `services/staff-auth.ts`, and both are needed
 * because neither sees what the other catches: this one stops one address
 * grinding through passwords, that one stops an attacker spreading guesses
 * for a single account across many addresses.
 *
 * `skipSuccessfulRequests` so a staff member working normally never spends
 * budget — only failures count, exactly as §7's booking-lookup limit does.
 *
 * It is also a MEMORY control: each verification allocates ~128MB for
 * scrypt, so an unlimited login endpoint is an exhaustion vector long
 * before it is a guessing one. See `services/password.ts`.
 */
export const STAFF_LOGIN_WINDOW_MS = 15 * 60_000;
export const STAFF_LOGIN_MAX_PER_IP = 10;
export const STAFF_LOGIN_PROCEDURES = ['staffAuth.login', 'staffAuth.changePassword'] as const;

export function createStaffLoginLimiter(): RequestHandler {
  return createProcedureRateLimit([...STAFF_LOGIN_PROCEDURES], {
    windowMs: STAFF_LOGIN_WINDOW_MS,
    max: STAFF_LOGIN_MAX_PER_IP,
    skipSuccessfulRequests: true,
  });
}

/**
 * Self-service staff password reset, per IP (§12's third door; owner
 * decision 2026-11-06, task 1C): **10 attempts per 15 minutes**.
 *
 * ## Its own group, and NOT `STAFF_LOGIN_PROCEDURES` — which is the whole
 * reason this constant exists rather than two names appended to that list
 *
 * `createStaffLoginLimiter()` sets `skipSuccessfulRequests: true`, so it
 * counts **failures only**. That is right for a login, where a staff member
 * who signs in correctly must never spend budget. It is exactly WRONG here,
 * because for `requestPasswordReset` a *successful* request is the thing
 * that needs limiting: every success puts an email in somebody's inbox and
 * costs us an outbound send, and the procedure answers 200 for an unknown
 * address by design. Added to that group, the limit would have applied to
 * nothing at all — the one call shape an attacker uses is the one that is
 * always "successful".
 *
 * So `skipSuccessfulRequests` is left at its default (`false`): every
 * matched call counts, like the checkout-hold, review-vote and driver-login
 * limiters and unlike the two login ones.
 *
 * ## Why both procedures share ONE budget
 *
 * They are one flow and one attack surface. A real staff member spends two
 * or three of the ten (ask, then set, with a mistyped confirmation in
 * between); an attacker grinding tokens and an attacker spamming an inbox
 * are both bounded by the same figure. Two budgets would simply hand each
 * of them ten.
 *
 * Ten rather than five, matching `STAFF_LOGIN_MAX_PER_IP`: this is the same
 * surface, several staff may sit behind one office NAT, and a mail that does
 * not arrive is a thing people retry.
 *
 * The per-EMAIL half (`RESET_MAX_PER_EMAIL`, three per 15 minutes) is in
 * `services/password-reset.ts`, and both are needed for the same reason the
 * login needs both: this one stops one address hammering the endpoint, that
 * one stops an attacker spreading inbox-spam for ONE victim across many
 * addresses.
 *
 * **Mounted immediately** in `app.ts`, because this task ships both
 * procedures in the same commit — so there is no guessed-procedure-name
 * problem of the kind that left `createDriverLoginLimiter()` unmounted for
 * two weeks.
 */
export const STAFF_PASSWORD_RESET_WINDOW_MS = 15 * 60_000;
export const STAFF_PASSWORD_RESET_MAX_PER_IP = 10;
export const STAFF_PASSWORD_RESET_PROCEDURES = [
  'staffAuth.requestPasswordReset',
  'staffAuth.resetPassword',
] as const;

export function createStaffPasswordResetLimiter(): RequestHandler {
  return createProcedureRateLimit([...STAFF_PASSWORD_RESET_PROCEDURES], {
    windowMs: STAFF_PASSWORD_RESET_WINDOW_MS,
    max: STAFF_PASSWORD_RESET_MAX_PER_IP,
    // Deliberately NOT `skipSuccessfulRequests` — see this group's note.
  });
}

export function createBookingLookupLimiter(): RequestHandler {
  return createProcedureRateLimit([...BOOKING_LOOKUP_PROCEDURES], {
    windowMs: BOOKING_LOOKUP_WINDOW_MS,
    max: BOOKING_LOOKUP_MAX,
    skipSuccessfulRequests: true,
  });
}

/**
 * Review submission, per IP (Week 7, Task 10; §12 lists "review
 * submissions" among the endpoints that must be limited).
 *
 * **Five per 15 minutes, matching the inquiries limit** — and for the same
 * reason: on the other side of this endpoint is a HUMAN moderation queue.
 * `portal.submitReview` already refuses a second review for the same booking,
 * so a guest acting normally spends exactly one of these five; the cap is
 * there for a script with a stolen portal session, or a guest whose first
 * three attempts failed Zod validation.
 *
 * Every attempt counts, successes included: the cost being limited is a row
 * in a queue a person reads, and a successful submission spends more of that
 * than a refused one.
 *
 * The procedure is `portal.submitReview` — a `customerProcedure`, so the
 * portal login's own budget (`BOOKING_LOOKUP_PROCEDURES`) is a separate
 * limiter on a separate pair of procedures. Two different costs, two budgets:
 * sharing them would let five submissions lock a guest out of signing in.
 */
export const REVIEW_SUBMIT_WINDOW_MS = 15 * 60_000;
export const REVIEW_SUBMIT_MAX = 5;
export const REVIEW_SUBMIT_PROCEDURES = ['portal.submitReview'] as const;

export function createReviewSubmitLimiter(): RequestHandler {
  return createProcedureRateLimit([...REVIEW_SUBMIT_PROCEDURES], {
    windowMs: REVIEW_SUBMIT_WINDOW_MS,
    max: REVIEW_SUBMIT_MAX,
  });
}

/**
 * Helpful votes, per IP (Week 7, Task 10) — **the second half of §4's rule,
 * not an optional extra**.
 *
 * §4 says "one per browser via cookie + IP rate limit", and the cookie half
 * alone is not a control: `review_helpful_votes`'s primary key stops one
 * `rg_vid` voting twice on one review, but the cookie is minted on demand, so
 * a caller that discards it gets a fresh identity every request. THIS is what
 * bounds that (`services/reviews/votes.ts` says the same from the other side).
 *
 * **Thirty rather than five**, which is the one place this limiter differs
 * from the submission one above: a genuine reader scrolling §4's block may
 * well mark several reviews helpful in one visit, and a tour with twenty
 * reviews would otherwise refuse a reader who simply agreed with six of them.
 * Thirty is generous for a person and still worthless for inflating a count.
 *
 * Every attempt counts, successes included — the opposite of the login
 * limiters, and deliberately: a vote that LANDED is exactly the thing being
 * rationed, so giving the hit back would leave the cap applying only to
 * failures.
 */
export const REVIEW_VOTE_WINDOW_MS = 15 * 60_000;
export const REVIEW_VOTE_MAX = 30;
export const REVIEW_VOTE_PROCEDURES = ['reviews.voteHelpful'] as const;

export function createReviewVoteLimiter(): RequestHandler {
  return createProcedureRateLimit([...REVIEW_VOTE_PROCEDURES], {
    windowMs: REVIEW_VOTE_WINDOW_MS,
    max: REVIEW_VOTE_MAX,
  });
}

/**
 * The receipt upload (Week 4 plan, Task 6): **10 uploads per IP per 15
 * minutes**, counting successes as well as failures.
 *
 * Unlike every limiter above this one, it is mounted on an Express PATH
 * rather than built from tRPC procedure names: a receipt is bytes, so it
 * arrives at `POST /api/receipts/upload` and not through `/trpc`.
 * `createProcedureRateLimit` has nothing to match on, and its
 * batch-counting machinery has nothing to count.
 *
 * Successes count here, which is the opposite of the login limiters. The
 * cost being limited is not guessing, it is **5MB of body and a disk
 * write**, and a successful upload spends exactly as much of both as a
 * failed one. The per-booking cap of five (`RECEIPT_UPLOAD_MAX_PER_BOOKING`,
 * enforced in `services/payments/manual-receipt.ts`) is the other half: this
 * one bounds the bandwidth, that one bounds the queue an admin has to read.
 *
 * Ten rather than five, because a guest whose first upload was rejected by
 * the magic-byte check (a HEIC photo renamed `.jpg`, which phones really do)
 * should be able to try again a few times before a limiter stops them.
 */
export const RECEIPT_UPLOAD_WINDOW_MS = 15 * 60_000;
export const RECEIPT_UPLOAD_MAX_PER_IP = 10;

export function createReceiptUploadLimiter(): RequestHandler {
  return rateLimit({
    windowMs: RECEIPT_UPLOAD_WINDOW_MS,
    limit: RECEIPT_UPLOAD_MAX_PER_IP,
    standardHeaders: true,
    legacyHeaders: false,
  });
}

/**
 * The "Send test message" button (owner decision 2026-11-30): **3 per IP per
 * 15 minutes** — a low-volume personal alert that is already owner-only
 * (`adminProcedure('usersSettings')`); this budget only stops a stuck click
 * or a script from hammering a free third-party API on the owner's behalf.
 * Every attempt counts, successes included — the cost being limited is one
 * outbound request to CallMeBot, and a successful one spends exactly as much
 * of that budget as a failed one.
 */
export const STAFF_WHATSAPP_TEST_WINDOW_MS = 15 * 60_000;
export const STAFF_WHATSAPP_TEST_MAX = 3;
export const STAFF_WHATSAPP_TEST_PROCEDURES = ['admin.settings.sendTestWhatsApp'] as const;

export function createStaffWhatsAppTestLimiter(): RequestHandler {
  return createProcedureRateLimit([...STAFF_WHATSAPP_TEST_PROCEDURES], {
    windowMs: STAFF_WHATSAPP_TEST_WINDOW_MS,
    max: STAFF_WHATSAPP_TEST_MAX,
  });
}
