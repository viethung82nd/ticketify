/**
 * Where the portfolio demo runs (docs/development/demo.md). Shared by the API-side setup/reset CLI
 * (scripts/demo.ts) and the Playwright demo runner (apps/web/demo). Every value can be overridden
 * from the environment; the defaults match docker-compose.yml and never touch the dev database
 * (`ticketify`), the dev Redis database (0) or the dev bucket (`ticketify`).
 */
const env = (key: string, fallback: string): string => process.env[key]?.trim() || fallback;

export const DEMO = {
  databaseUrl: env(
    'DEMO_DATABASE_URL',
    'postgresql://ticketify:ticketify@localhost:5432/ticketify_demo',
  ),
  redisUrl: env('DEMO_REDIS_URL', 'redis://localhost:6379/13'),
  s3: {
    endpoint: env('DEMO_S3_ENDPOINT', 'http://localhost:9000'),
    accessKey: env('DEMO_S3_ACCESS_KEY', 'ticketify'),
    secretKey: env('DEMO_S3_SECRET_KEY', 'ticketify-secret'),
    bucket: env('DEMO_S3_BUCKET', 'ticketify-demo'),
  },
  smtp: { host: 'localhost', port: '1025', mailpitUrl: 'http://localhost:8025' },
  /** Password of every seeded demo account. Local demo data only, never a real credential. */
  password: env('DEMO_PASSWORD', 'ticketify-demo-2026'),
  apiPort: Number(env('DEMO_API_PORT', '3200')),
  webPort: Number(env('DEMO_WEB_PORT', '4273')),
  /**
   * Seat holds last this long in the demo (default 600 s in production), with no grace period, so
   * the video can show the expiry worker releasing seats. Business config, not a bypass.
   */
  holdTtlSeconds: Number(env('DEMO_HOLD_TTL_SECONDS', '30')),
} as const;

/**
 * UC-M10: a till opens only inside a roster assignment. The seed rosters quay@ 08:00–20:00,
 * quay.toi@ 18:00–01:00 and, for any other hour, quay.test@ on "Ca test" (SEED_ROSTER): the
 * cashier on shift when the run starts.
 */
function cashierOnShift(): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      hourCycle: 'h23',
      // eslint-disable-next-line no-restricted-syntax -- the demo runs on the real clock
    }).format(new Date()),
  );
  if (hour >= 8 && hour < 20) return 'quay@ticketify.local';
  return hour >= 20 || hour < 1 ? 'quay.toi@ticketify.local' : 'quay.test@ticketify.local';
}

/** Seeded accounts the scenarios sign in with (prisma/seed/data.ts, plus the demo's second customer). */
export const DEMO_ACCOUNTS = {
  customerA: { email: 'user@ticketify.local', fullName: 'Khách hàng mẫu' },
  customerB: { email: 'khach.b@ticketify.local', fullName: 'Khách hàng B' },
  admin: { email: 'admin@ticketify.local' },
  manager: { email: 'quanly@ticketify.local' },
  cashier: { email: cashierOnShift() },
  doorStaff: { email: 'soatve@ticketify.local' },
} as const;

/** A room of the MAIN cinema with no seeded showtimes: the demo schedules a show starting soon in it. */
export const DEMO_ROOM = { cinemaCode: 'MAIN', name: 'Phòng Demo', rows: 9, cols: 10 } as const;
