/**
 * The safety check every demo-data command and job goes through (also exported by
 * prisma/demo/guard.ts): the demo tools write, close and delete rows on their own, so they refuse
 * anything that is not plainly a local dev/demo database with DEMO_MODE=true.
 */
export const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** Databases the demo tools may write to when DEMO_DATABASES is not set: dev and demo. */
export const DEFAULT_DEMO_DATABASES = ['ticketify', 'ticketify_demo'];

export class DemoModeRefused extends Error {}

export interface DemoModeInput {
  demoMode: boolean | string | undefined;
  nodeEnv: string | undefined;
  databaseUrl: string;
  /** Database names allowed (DEMO_DATABASES); empty means DEFAULT_DEMO_DATABASES. */
  allowedDatabases: readonly string[];
  /** SEPAY_WEBHOOK_SECRET and DEMO_SEPAY_WEBHOOK_SECRET: the demo signs with its own. */
  webhookSecret: string | undefined;
  demoWebhookSecret: string | undefined;
}

/** Returns the database name, or throws `DemoModeRefused` with the reason. */
export function assertDemoMode(input: DemoModeInput): string {
  const fail = (reason: string): never => {
    throw new DemoModeRefused(`Refusing to touch demo data: ${reason}`);
  };
  if (input.demoMode !== true && input.demoMode !== 'true') fail('DEMO_MODE is not true');
  if (input.nodeEnv === 'production') fail('NODE_ENV is production');
  let url: URL;
  try {
    url = new URL(input.databaseUrl);
  } catch {
    return fail('DATABASE_URL is not a URL');
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) fail('DATABASE_URL is not a postgresql:// URL');
  if (!LOCAL_HOSTS.has(url.hostname)) fail(`database host ${url.hostname} is not local`);
  const database = decodeURIComponent(url.pathname.slice(1));
  const allowed =
    input.allowedDatabases.length > 0 ? input.allowedDatabases : DEFAULT_DEMO_DATABASES;
  if (!allowed.includes(database)) {
    fail(`database "${database}" is not in DEMO_DATABASES (${allowed.join(', ')})`);
  }
  if (!input.demoWebhookSecret) fail('DEMO_SEPAY_WEBHOOK_SECRET is not set');
  if (input.demoWebhookSecret === input.webhookSecret) {
    fail('DEMO_SEPAY_WEBHOOK_SECRET must differ from SEPAY_WEBHOOK_SECRET');
  }
  return database;
}
