import { isIP } from 'node:net';
import { z } from 'zod';

/** Treat `KEY=` (empty string) the same as an unset variable. */
const blankAsUndefined = (value: unknown): unknown => (value === '' ? undefined : value);

const port = z.coerce.number().int().min(1).max(65535);

const booleanString = z
  .enum(['true', 'false'], { error: 'must be "true" or "false"' })
  .transform((value) => value === 'true');

const isValidTimeZone = (tz: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const commaSeparatedUrls = z
  .string()
  .min(1)
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  )
  .pipe(z.array(z.url({ protocol: /^https?$/ })).min(1));

const TRUST_PROXY_PRESETS = new Set(['loopback', 'linklocal', 'uniquelocal']);

/** A preset, an IP address, or a CIDR range (what Express' proxy-addr accepts). */
const isTrustProxyEntry = (entry: string): boolean => {
  if (TRUST_PROXY_PRESETS.has(entry)) return true;
  const [address = '', prefix, ...rest] = entry.split('/');
  const version = isIP(address);
  if (version === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  return /^\d{1,3}$/.test(prefix) && Number(prefix) <= (version === 4 ? 32 : 128);
};

/**
 * Express `trust proxy` — which hops may set `X-Forwarded-For`, i.e. where `req.ip` comes from.
 * - `false` (default): the socket address; right when nothing sits in front of the API.
 * - a hop count (`1` behind a single Caddy), or a list of presets / IPs / CIDRs.
 * `true` is refused: it trusts any client-supplied header, so anyone could change their IP
 * on every request and walk around the per-IP login limit.
 */
const trustProxy = z
  .string()
  .trim()
  .default('false')
  .transform((value, ctx): false | number | string[] => {
    if (value === '' || value === 'false' || value === '0') return false;
    if (/^\d+$/.test(value)) return Number(value);
    const entries = value
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    const invalid = entries.filter((entry) => !isTrustProxyEntry(entry));
    if (invalid.length > 0) {
      ctx.addIssue({
        code: 'custom',
        message:
          value === 'true'
            ? '"true" would trust any client-supplied X-Forwarded-For; use a hop count or proxy addresses'
            : `must be false, a hop count, or loopback/linklocal/uniquelocal/IP/CIDR (got ${invalid.join(', ')})`,
      });
      return z.NEVER;
    }
    return entries;
  });

/**
 * Single source of truth for API configuration.
 * Every key here must also appear in the repo-root `.env.example` (enforced by a unit test).
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: port.default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Comma-separated list of allowed browser origins. */
  CORS_ORIGINS: commaSeparatedUrls,
  TRUST_PROXY: trustProxy,

  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgresql:// URL' }),
  /**
   * Postgres connections per API process (node-postgres pool `max`). Seat holds fail fast with
   * NOWAIT instead of queueing on row locks, so a request only waits here, for a free connection.
   */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  REDIS_URL: z.url({ protocol: /^rediss?$/, error: 'must be a redis:// URL' }),

  /** Cinema time zone used for day-based business rules (weekend/holiday pricing). */
  CINEMA_TZ: z
    .string()
    .default('Asia/Ho_Chi_Minh')
    .refine(isValidTimeZone, { error: 'must be a valid IANA time zone' }),
  HOLD_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  PAYMENT_GRACE_SECONDS: z.coerce.number().int().nonnegative().default(300),
  /**
   * Cleaning time after each film: a showtime ends at startsAt + duration + this (ROADMAP 1.13).
   * UC-M01: 15–20 minutes.
   */
  SHOWTIME_CLEANUP_MINUTES: z.coerce.number().int().min(15).max(20).default(15),

  /** HS256 signing key for access tokens. Generate with `openssl rand -base64 48`. */
  JWT_ACCESS_SECRET: z.string().min(32, { error: 'must be at least 32 characters' }),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(604_800),
  /** Login attempts allowed per email inside one window (the per-IP limit is a multiple). */
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
  LOGIN_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(900),
  /** `POST /auth/register` requests allowed per client IP inside one window (ROADMAP 6.5). */
  REGISTER_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  REGISTER_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(3600),
  /** `POST /bookings` requests allowed per user inside one fixed window (ROADMAP 2.9). */
  BOOKING_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  BOOKING_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
  /** `POST /payments/sepay` requests allowed per user inside one fixed window (ROADMAP 3.2). */
  PAYMENT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  PAYMENT_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
  /**
   * Hand-typed check-in codes that match no ticket, allowed per staff member inside one window
   * (ROADMAP 6.5). Codes that match a ticket and QR scans do not count.
   */
  CHECKIN_CODE_MISS_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  CHECKIN_CODE_MISS_WINDOW_SECONDS: z.coerce.number().int().positive().default(900),

  /** S3-compatible object storage (RustFS in dev). */
  S3_ENDPOINT: z.url({ protocol: /^https?$/ }),
  /**
   * Origin browsers use to reach the same store, when it differs from S3_ENDPOINT (e.g. the
   * API talks to http://s3:9000 inside Docker while browsers go through https://files.example.com).
   * Presigned upload/download URLs are signed for this host; HEAD/DELETE still use S3_ENDPOINT.
   */
  S3_PUBLIC_ENDPOINT: z.preprocess(blankAsUndefined, z.url({ protocol: /^https?$/ }).optional()),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(8),
  S3_BUCKET: z.string().min(3),
  S3_FORCE_PATH_STYLE: booleanString.default(true),

  /**
   * TMDB API Read Access Token (v4 bearer) for importing now-playing movies into the catalog.
   * Optional: the API starts without it; only the import refuses to run. Server-side only.
   */
  TMDB_READ_ACCESS_TOKEN: z.preprocess(blankAsUndefined, z.string().min(20).optional()),
  TMDB_BASE_URL: z.url({ protocol: /^https$/ }).default('https://api.themoviedb.org/3'),

  /**
   * HS256 key the ticket QR tokens are signed with (ROADMAP 4.4, 4.7). Its own key, not
   * JWT_ACCESS_SECRET: a ticket token lives as long as the showtime and is printed on paper, so
   * rotating the login secret must not invalidate tickets and the reverse. Generate with
   * `openssl rand -base64 48`.
   */
  TICKET_QR_SECRET: z.string().min(32, { error: 'must be at least 32 characters' }),

  SMTP_HOST: z.string().min(1),
  SMTP_PORT: port,
  SMTP_FROM: z.string().min(1),

  // SePay bank transfer (docs/operations/sepay-setup.md): Ticketify shows a VietQR for the receiving account
  // and SePay's webhook reports the money. Optional: without the secret, the
  // account number or the bank, POST /payments/sepay answers 503 PAYMENT_NOT_CONFIGURED and the
  // webhook 503. SePay's payment-gateway Merchant ID / Secret Key are not used by this flow.
  /**
   * Secret Key of the SePay webhook's "HMAC-SHA256" authentication (SePay → Webhooks → Bảo mật).
   * Signs `{X-SePay-Timestamp}.{raw body}`; never logged, never sent anywhere.
   */
  SEPAY_WEBHOOK_SECRET: z.preprocess(
    blankAsUndefined,
    z.string().min(16, { error: 'must be at least 16 characters' }).optional(),
  ),
  /** The receiving account (or its VA) the QR names; a webhook for another account settles nothing. */
  SEPAY_BANK_ACCOUNT_NUMBER: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9]{4,32}$/, { error: 'must be 4–32 letters or digits' })
      .optional(),
  ),
  /** Bank of that account as VietQR knows it: short name, code or BIN (vietqr.app/banks.json). */
  SEPAY_BANK_CODE: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9 ._-]{2,40}$/, {
        error: 'must be a VietQR bank short name, code or BIN',
      })
      .optional(),
  ),
  /** Account holder printed on the page and the QR (unaccented, optional). */
  SEPAY_ACCOUNT_HOLDER: z.preprocess(blankAsUndefined, z.string().max(100).optional()),
  /**
   * Prefix of the payment code put in the transfer content; must match SePay's "Cấu trúc mã thanh
   * toán" (2–5 letters on Live). The code is this prefix + 8 digits, e.g. `TKF12345678`.
   */
  SEPAY_PAYMENT_CODE_PREFIX: z
    .string()
    .regex(/^[A-Z]{2,5}$/, { error: 'must be 2–5 upper-case letters' })
    .default('TKF'),

  // Demo data (docs/development/demo.md): main.demo.ts refuses to run unless DEMO_MODE=true,
  // NODE_ENV is not production and DATABASE_URL is a local database named in DEMO_DATABASES
  // (src/modules/demo/demo-guard.ts). The API shows the demo cinemas only with DEMO_MODE=true.
  DEMO_MODE: booleanString.default(false),
  /** Demo cinemas the demo tools keep (DEMO-01..DEMO-0N, src/modules/demo/config.ts). */
  DEMO_CINEMA_COUNT: z.coerce.number().int().min(1).max(9).default(4),
  /** Comma-separated database names the demo tools may write to; blank = ticketify,ticketify_demo. */
  DEMO_DATABASES: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  /** Seed of the demo PRNG: the same seed makes the same history. */
  DEMO_RANDOM_SEED: z.coerce.number().int().nonnegative().default(20261218),
  /** The daily demo job deletes demo data older than this many days. */
  DEMO_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  /** The demo worker also simulates customers and staff in real time. */
  DEMO_SIMULATOR: booleanString.default(false),
  /** Minutes between two simulator rounds. */
  DEMO_SIM_INTERVAL: z.coerce.number().int().min(1).max(60).default(5),
  /** PIN of the demo branch managers (quanly.demo-0N@demo.local), who approve demo tills and refunds. */
  DEMO_MANAGER_PIN: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^\d{6}$/, { error: 'must be 6 digits' })
      .optional(),
  ),
  /**
   * Secret the demo tools sign their SePay webhooks with. Accepted only with DEMO_MODE=true and for
   * an order of a @demo.local customer; must differ from SEPAY_WEBHOOK_SECRET.
   */
  DEMO_SEPAY_WEBHOOK_SECRET: z.preprocess(
    blankAsUndefined,
    z.string().min(16, { error: 'must be at least 16 characters' }).optional(),
  ),
});

export type Env = z.infer<typeof envSchema>;

/** Validates raw environment variables; throws a readable, multi-line error on failure. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
