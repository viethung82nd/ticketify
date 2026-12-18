/**
 * Safety checks run before any demo command that writes or drops anything. The demo database is
 * dropped and recreated on every restore, so these refuse anything that is not plainly the local
 * demo: a non-local host, a database not named `ticketify_demo…`, NODE_ENV=production, or a Redis
 * database that is not a dedicated one (the dev stack uses 0).
 */
import { LOCAL_HOSTS } from '../../src/modules/demo/demo-guard';

/**
 * Demo DATA (backfill, daily job, simulator, demo:reset; src/main.demo.ts) goes through
 * `assertDemoMode`: DEMO_MODE=true, not production, a local database listed in DEMO_DATABASES.
 */
export {
  assertDemoMode,
  DEFAULT_DEMO_DATABASES,
  DemoModeRefused,
  LOCAL_HOSTS,
} from '../../src/modules/demo/demo-guard';

const DEMO_DB_NAME = /^ticketify_demo[a-z0-9_]*$/;

export interface DemoTarget {
  /** The demo database, dropped and recreated on restore. */
  database: string;
  /** The snapshot taken after seeding, cloned on restore. */
  template: string;
  /** Redis logical database flushed on restore. */
  redisDb: number;
}

export class UnsafeDemoTarget extends Error {}

export function assertDemoTarget(input: {
  databaseUrl: string;
  redisUrl: string;
  nodeEnv: string | undefined;
}): DemoTarget {
  const fail = (reason: string): never => {
    throw new UnsafeDemoTarget(`Refusing to run the demo command: ${reason}`);
  };
  if (input.nodeEnv === 'production') fail('NODE_ENV is production');

  let db: URL;
  try {
    db = new URL(input.databaseUrl);
  } catch {
    return fail('DEMO_DATABASE_URL is not a URL');
  }
  if (!/^postgres(ql)?:$/.test(db.protocol)) fail('DEMO_DATABASE_URL is not a postgresql:// URL');
  if (!LOCAL_HOSTS.has(db.hostname)) fail(`database host ${db.hostname} is not local`);
  const database = decodeURIComponent(db.pathname.slice(1));
  if (!DEMO_DB_NAME.test(database) || database.endsWith('_template')) {
    fail(`database "${database}" is not a demo database (ticketify_demo…)`);
  }

  let redis: URL;
  try {
    redis = new URL(input.redisUrl);
  } catch {
    return fail('DEMO_REDIS_URL is not a URL');
  }
  if (redis.protocol !== 'redis:') fail('DEMO_REDIS_URL is not a redis:// URL');
  if (!LOCAL_HOSTS.has(redis.hostname)) fail(`Redis host ${redis.hostname} is not local`);
  const redisDb = Number(redis.pathname.slice(1) || '0');
  if (!Number.isInteger(redisDb) || redisDb < 1 || redisDb > 15) {
    fail(`Redis database ${redis.pathname.slice(1) || '0'} is not a dedicated one (1–15)`);
  }

  return { database, template: `${database}_template`, redisDb };
}
