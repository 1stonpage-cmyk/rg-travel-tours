import { config } from 'dotenv';
import { resolve } from 'node:path';
import { z } from 'zod';
import { assertTurnstileConfigured } from './services/turnstile-guard';

config({ path: resolve(process.cwd(), '../.env'), quiet: true });

/** Ports owned by Kong PMS on this machine. Using them is a hard error. */
const FORBIDDEN_PORTS = [3000, 5173];

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // development | preview | production. Controls robots.txt and X-Robots-Tag (task 5D).
  SITE_ENV: z.enum(['development', 'preview', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3100),
  DATABASE_URL: z.string().min(1),
  // Dedicated database for `pnpm test` (task 1.4b) — never rg_travel. Only
  // required when tests actually run; optional here so booting the server
  // or seeding the app database doesn't need it configured.
  TEST_DATABASE_URL: z.string().optional(),
  UPLOADS_DIR: z.string().default('./uploads'),
  /*
   * Email (Week 4, Task 4; owner Q2 2026-10-13 — nodemailer over SMTP).
   * ALL OPTIONAL, for the same reason the PayMongo keys are: the app must
   * boot and take bookings with no mail server configured, which is how it
   * runs during content work. `notify()` logs and returns instead of
   * throwing, so a missing host can never block a booking (§11).
   *
   * `SMTP_PASSWORD` keeps the name `.env.example` has carried since task
   * 7E rather than the `SMTP_PASS` of the owner's note — renaming it would
   * silently break an already-configured `.env` for no gain.
   */
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  /*
   * SMS (Week 7 Task 14, 7E; owner decision 2026-10-23, Q6 — "SMS is not paid
   * for; email only this week; the interface is built switched off").
   *
   * Optional, and UNSET IS THE DEFAULT AND THE INTENT: with no value,
   * `getSmsProvider()` returns the null provider, which logs and sends
   * nothing. A name nobody registered is REFUSED rather than quietly
   * defaulted — see `services/notify/sms.ts`. `.env.example` has carried this
   * key (with `SMS_ENABLED` and `SMS_API_KEY`, which no code reads yet) since
   * before there was anything to read it.
   */
  SMS_PROVIDER: z.string().optional(),
  /*
   * The first owner account, read by the seed (Week 4, Task 5). Both
   * optional so `pnpm test` can seed `rg_travel_test` without
   * production-shaped config; `seedFirstOwner()` in `db/seed.ts` refuses if
   * one is set without the other, or if the password is under 12
   * characters. NEVER defaulted, never logged.
   */
  OWNER_EMAIL: z.string().optional(),
  OWNER_PASSWORD: z.string().optional(),
  PUBLIC_BASE_URL: z.string().default('http://localhost:5180'),
  /*
   * The origin allowed to make state-changing requests (Week 4, Task 5;
   * owner instruction 2026-10-14). Production is `https://travelsugbo.com`;
   * outside production the Vite dev server on 5180 is allowed as well, which
   * is why the default is harmless and the production value must be set.
   * See `middleware/origin-check.ts`.
   */
  APP_ORIGIN: z.string().default('http://localhost:5180'),
  /*
   * Exactly ONE proxy hop (owner decision 2026-11-10, staging-fixes batch,
   * Decision 1). The app sits behind nginx in every real deployment
   * (`docs/LAUNCH_CHECKLIST.md`), which terminates TLS and proxies to
   * 127.0.0.1 — without telling Express to trust that one hop, `req.ip` is
   * nginx's own address for every request, and every per-IP rate limiter in
   * `middleware/rate-limit.ts` collapses onto one shared counter (hypothesised
   * as the admin-session bug this decision targets — unverified; the
   * discriminating fact, the staffAuth.me HTTP status code on staging, was
   * not available at the time of this fix).
   *
   * No default, optional, exact string '1' required — mirroring
   * `ALLOW_DEMO_SEED`'s shape: unset means "do not trust any proxy", which
   * is the correct, safe default for local dev (no proxy in front of
   * `pnpm dev`) and for any environment nobody has deliberately configured.
   * `app.set('trust proxy', 1)` — never `true`, which would trust an
   * attacker-controlled X-Forwarded-For chain of any length.
   */
  TRUST_PROXY: z.string().optional(),
  // PayMongo (plan Task 16). BOTH OPTIONAL, deliberately: the app must still
  // boot without payment credentials — that is how it runs today and how it
  // runs during content work — so a missing key is not a startup failure.
  // `createCheckout()` throws `PaymongoNotConfiguredError` instead, which
  // makes a misconfigured deploy fail loudly at the first payment rather
  // than silently at boot; and `verifyWebhook()` answers false with no
  // webhook secret, so an unverifiable webhook can never mark a booking
  // paid. Never logged, never sent to the client, never stored.
  PAYMONGO_SECRET_KEY: z.string().optional(),
  PAYMONGO_WEBHOOK_SECRET: z.string().optional(),
  /*
   * Task C2 — the real guard behind `seedDemo()`/`db:seed:demo`. The
   * database-name guard (`assertDatabaseName`) does NOT protect production:
   * production's own database is also named `rg_travel`. This is the
   * technical barrier that actually does. No default, optional, mirroring
   * `OWNER_EMAIL`/`OWNER_PASSWORD`'s pattern: unset means "refused", not
   * "defaulted on". Must be the exact string `'1'` — `seedDemo()` checks
   * for that, nothing looser.
   */
  ALLOW_DEMO_SEED: z.string().optional(),
  /*
   * Task 1A review fix — the deliberate opt-in behind
   * `pnpm --filter @rg/server dev:reset-password`, and the same shape and
   * reasoning as `ALLOW_DEMO_SEED` above.
   *
   * That script's database-name guard does not protect production either:
   * production's own database is also named `rg_travel`. Nor does `NODE_ENV`
   * on its own — the launch checklist sets `NODE_ENV=production` in the PM2
   * environment, not in `.env`, so an interactive SSH shell on the VPS sees
   * it unset. This key, with `SITE_ENV`, is what actually keeps the script
   * off a live server. No default, optional: unset means "refused", not
   * "defaulted on", and it must be the exact string `'1'`.
   */
  ALLOW_DEV_PASSWORD_RESET: z.string().optional(),
  /*
   * Cloudflare Turnstile (owner decision 2026-11-10/11, staging-fixes
   * batch, Task 10). Off by default — unset (or anything but the exact
   * string '1') means every gated endpoint behaves exactly as it did
   * before this task, mirroring ALLOW_DEMO_SEED's shape.
   */
  TURNSTILE_ENABLED: z.string().optional(),
  /** Never sent to the client, never logged. Required when enabled. */
  TURNSTILE_SECRET_KEY: z.string().optional(),
  /*
   * Staff WhatsApp alerts (owner decision 2026-11-30) — CallMeBot's free
   * personal-alert API. Optional, and UNSET IS THE DEFAULT AND THE INTENT,
   * the same shape `SMS_PROVIDER` already carries: with no key,
   * `services/notify/whatsapp-alert.ts` logs and sends nothing, and
   * `staff_alerts.channel` can never be saved as `whatsapp`/`both` without
   * it (`staffAlertsRefusalReason` in `content/settings-schema.ts`). Never
   * sent to the client, never logged, never stored in the database.
   */
  CALLMEBOT_API_KEY: z.string().optional(),
  /*
   * Local QA/testing only — overrides CallMeBot's base URL so a developer
   * can point it at a throwaway local stub instead of the real third-party
   * API. Unset in every real deployment; `.env.example` documents it as
   * such. Never read anywhere except `whatsapp-alert.ts`'s own request.
   */
  CALLMEBOT_BASE_URL: z.string().optional(),
  /*
   * Read here ONLY so the server can refuse to boot with it missing while
   * TURNSTILE_ENABLED=1 (see assertTurnstileConfigured below) — the server
   * itself never calls Cloudflare with this value; the widget script on
   * the CLIENT does. VITE_-prefixed so Vite also exposes it to the client
   * bundle at build time; dotenv loads the same root .env for both
   * processes (client/vite.config.ts's `envDir`), so this one key is read
   * by both without being duplicated anywhere.
   */
  VITE_TURNSTILE_SITE_KEY: z.string().optional(),
});

/**
 * Deploy environment, as `robots.txt` and `X-Robots-Tag` see it (task 4.3).
 * Exported as a type so `seo/sitemap.ts` and `middleware/robots-header.ts`
 * can name it without importing the parsed `env` value (and its
 * import-time process.env read) just for a union of three strings.
 */
export type SiteEnv = z.infer<typeof schema>['SITE_ENV'];

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment:', z.treeifyError(parsed.error));
  throw new Error('Invalid environment configuration');
}

if (FORBIDDEN_PORTS.includes(parsed.data.PORT)) {
  throw new Error(
    `PORT ${parsed.data.PORT} belongs to Kong PMS. Use 3100 for this project (see CLAUDE.md).`,
  );
}

const turnstileProblem = assertTurnstileConfigured(parsed.data);
if (turnstileProblem) {
  throw new Error(turnstileProblem);
}

export const env = parsed.data;
