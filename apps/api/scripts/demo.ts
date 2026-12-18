/**
 * The portfolio demo's environment (docs/development/demo.md): its own Postgres database, Redis
 * database and bucket, never the dev ones.
 *
 *   pnpm demo:check   readiness: services up, demo database seeded and fresh, ffmpeg
 *   pnpm demo:setup   create + migrate + seed the demo database, then snapshot it as a template
 *   pnpm demo:restore drop the demo database, clone it back from the template, flush demo Redis
 *
 * (pnpm demo:reset is the demo DATA reset of src/main.demo.ts, not this.)
 *
 * setup and restore refuse to run unless the target is plainly the local demo (prisma/demo/guard.ts)
 * and `--confirm-demo` is passed. The seed is the dev seed (prisma/seed.ts: cinemas, rooms,
 * prices, combos, staff, TMDB movies, a week of showtimes) run against the demo database with the
 * demo password, plus a second customer and an empty "Phòng Demo" for a show that starts soon.
 */
import { execFileSync, execSync } from 'node:child_process';
import { hash } from '@node-rs/argon2';
import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { PrismaPg } from '@prisma/adapter-pg';
import { config as loadEnv } from 'dotenv';
import { Redis } from 'ioredis';
import { Client } from 'pg';
import { DEMO, DEMO_ACCOUNTS, DEMO_ROOM } from '../prisma/demo/config';
import { assertDemoTarget, type DemoTarget, UnsafeDemoTarget } from '../prisma/demo/guard';
import { buildRoomLayout } from '../prisma/seed/data';
import { PrismaClient } from '../src/generated/prisma/client';

loadEnv({ path: ['.env', '../../.env'], quiet: true });

/** The seed must leave at least this many movies with showtimes more than a day ahead. */
const MIN_MOVIES = 3;

const target = (): DemoTarget =>
  assertDemoTarget({
    databaseUrl: DEMO.databaseUrl,
    redisUrl: DEMO.redisUrl,
    nodeEnv: process.env.NODE_ENV,
  });

/** A connection to the server's `postgres` database, for CREATE/DROP DATABASE. */
async function admin<T>(fn: (pg: Client) => Promise<T>): Promise<T> {
  const url = new URL(DEMO.databaseUrl);
  url.pathname = '/postgres';
  const pg = new Client({ connectionString: url.toString() });
  await pg.connect();
  try {
    return await fn(pg);
  } finally {
    await pg.end();
  }
}

const exists = async (pg: Client, name: string) =>
  (await pg.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])).rowCount === 1;

/** CREATE DATABASE … TEMPLATE needs the source free of sessions; a stale demo API holds some. */
const kick = (pg: Client, name: string) =>
  pg.query(
    'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
    [name],
  );

/** Movies with showtimes more than 24 h ahead, in `database` (names come from the guard). */
async function freshness(database: string): Promise<{ movies: number; showtimes: number }> {
  const url = new URL(DEMO.databaseUrl);
  url.pathname = `/${database}`;
  const pg = new Client({ connectionString: url.toString() });
  await pg.connect();
  try {
    const { rows } = await pg.query<{ movies: string; showtimes: string }>(
      `SELECT count(DISTINCT movie_id) AS movies, count(*) AS showtimes FROM showtimes
       WHERE starts_at > now() + interval '24 hours' AND status <> 'CANCELLED'`,
    );
    return { movies: Number(rows[0]!.movies), showtimes: Number(rows[0]!.showtimes) };
  } finally {
    await pg.end();
  }
}

async function flushRedis(db: number): Promise<void> {
  const redis = new Redis(DEMO.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
  await redis.connect();
  try {
    // FLUSHDB empties only the selected logical database: the guard made sure it is not the dev one.
    if (String(await redis.call('CLIENT', 'INFO')).includes(` db=${db} `)) {
      await redis.flushdb();
    } else {
      throw new UnsafeDemoTarget(`Redis connection is not on database ${db}`);
    }
  } finally {
    redis.disconnect();
  }
}

const s3 = () =>
  new S3Client({
    endpoint: DEMO.s3.endpoint,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId: DEMO.s3.accessKey, secretAccessKey: DEMO.s3.secretKey },
  });

/** Environment of the prisma CLI and the seed: the demo database, bucket and password. */
const seedEnv = (): NodeJS.ProcessEnv => ({
  ...process.env,
  DATABASE_URL: DEMO.databaseUrl,
  REDIS_URL: DEMO.redisUrl,
  S3_ENDPOINT: DEMO.s3.endpoint,
  S3_ACCESS_KEY: DEMO.s3.accessKey,
  S3_SECRET_KEY: DEMO.s3.secretKey,
  S3_BUCKET: DEMO.s3.bucket,
  SEED_ADMIN_PASSWORD: DEMO.password,
  SEED_STAFF_PASSWORD: DEMO.password,
  SEED_USER_PASSWORD: DEMO.password,
});

/** Fixed arguments only (no user input), so one command string through the shell is safe. */
const prismaCli = (args: string) =>
  execSync(`pnpm exec prisma ${args}`, { stdio: 'inherit', env: seedEnv() });

/** What the dev seed does not have: a second customer and an empty room for a show that starts soon. */
async function seedDemoExtras(): Promise<void> {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: DEMO.databaseUrl }),
  });
  try {
    const passwordHash = await hash(DEMO.password);
    const { email, fullName } = DEMO_ACCOUNTS.customerB;
    await prisma.user.upsert({
      where: { email },
      update: { fullName, passwordHash },
      create: { email, fullName, role: 'USER', passwordHash },
    });

    const cinema = await prisma.cinema.findUniqueOrThrow({
      where: { code: DEMO_ROOM.cinemaCode },
    });
    const room = await prisma.room.upsert({
      where: { cinemaId_name: { cinemaId: cinema.id, name: DEMO_ROOM.name } },
      update: {},
      create: {
        cinemaId: cinema.id,
        name: DEMO_ROOM.name,
        rows: DEMO_ROOM.rows,
        cols: DEMO_ROOM.cols,
      },
    });
    await prisma.seat.createMany({
      data: buildRoomLayout(DEMO_ROOM.rows, DEMO_ROOM.cols).map((seat) => ({
        roomId: room.id,
        ...seat,
      })),
      skipDuplicates: true,
    });
    // The door checker works the rooms picked for them (UC-A08): add the demo room.
    const checker = await prisma.user.findUniqueOrThrow({
      where: { email: DEMO_ACCOUNTS.doorStaff.email },
    });
    await prisma.staffRoomScope.createMany({
      data: [{ userId: checker.id, roomId: room.id }],
      skipDuplicates: true,
    });
  } finally {
    await prisma.$disconnect();
  }
}

async function setup(t: DemoTarget): Promise<void> {
  await admin(async (pg) => {
    if (!(await exists(pg, t.database))) await pg.query(`CREATE DATABASE "${t.database}"`);
  });
  prismaCli('migrate deploy');

  const bucket = s3();
  try {
    await bucket.send(new CreateBucketCommand({ Bucket: DEMO.s3.bucket }));
  } catch (error) {
    const name = (error as { name?: string }).name;
    if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') throw error;
  }

  prismaCli('db seed');
  await seedDemoExtras();

  const fresh = await freshness(t.database);
  if (fresh.movies < MIN_MOVIES) {
    throw new Error(
      `The demo needs at least ${MIN_MOVIES} movies with showtimes; the seed made ${fresh.movies}. ` +
        'Movies come from TMDB: set TMDB_READ_ACCESS_TOKEN in .env and run pnpm demo:setup again.',
    );
  }

  await admin(async (pg) => {
    await kick(pg, t.database);
    await pg.query(`DROP DATABASE IF EXISTS "${t.template}"`);
    await pg.query(`CREATE DATABASE "${t.template}" TEMPLATE "${t.database}"`);
  });
  await flushRedis(t.redisDb);
  console.log(
    `Demo database ready: ${t.database} (snapshot ${t.template}), ${fresh.movies} movies, ` +
      `${fresh.showtimes} showtimes more than a day ahead.`,
  );
}

async function restore(t: DemoTarget): Promise<void> {
  await admin(async (pg) => {
    if (!(await exists(pg, t.template))) {
      throw new Error(`No snapshot ${t.template}: run pnpm demo:setup first.`);
    }
  });
  const fresh = await freshness(t.template);
  if (fresh.movies < MIN_MOVIES) {
    throw new Error(
      `The snapshot's showtimes have run out (${fresh.movies} movies still scheduled more than ` +
        'a day ahead): run pnpm demo:setup again to plan a new week.',
    );
  }
  await admin(async (pg) => {
    await kick(pg, t.database);
    await pg.query(`DROP DATABASE IF EXISTS "${t.database}"`);
    await pg.query(`CREATE DATABASE "${t.database}" TEMPLATE "${t.template}"`);
  });
  await flushRedis(t.redisDb);
  // shortcut: ticket PDFs of earlier runs stay in the demo bucket (keyed by booking id, never
  // reused); add a prefix cleanup if the bucket ever grows enough to matter.
  console.log(`Demo database restored from ${t.template}; Redis database ${t.redisDb} flushed.`);
}

type Check = { name: string; ok: boolean; detail: string; required: boolean };

async function probe(name: string, required: boolean, fn: () => Promise<string>): Promise<Check> {
  try {
    return { name, ok: true, detail: await fn(), required };
  } catch (error) {
    return {
      name,
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
      required,
    };
  }
}

async function check(): Promise<boolean> {
  const checks: Check[] = [];
  let t: DemoTarget | undefined;
  checks.push(
    await probe('demo target is safe', true, () => {
      t = target();
      return Promise.resolve(`${t.database}, Redis db ${t.redisDb}, bucket ${DEMO.s3.bucket}`);
    }),
  );
  if (t) {
    const { database, template } = t;
    checks.push(
      await probe('PostgreSQL + demo snapshot', true, async () => {
        const found = await admin(async (pg) => [
          await exists(pg, database),
          await exists(pg, template),
        ]);
        if (!found[1]) throw new Error(`no ${template}: run pnpm demo:setup`);
        const fresh = await freshness(template);
        if (fresh.movies < MIN_MOVIES) throw new Error('showtimes ran out: run pnpm demo:setup');
        return `${fresh.movies} movies, ${fresh.showtimes} showtimes ahead`;
      }),
    );
  }
  checks.push(
    await probe('Redis', true, async () => {
      const redis = new Redis(DEMO.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
      await redis.connect();
      const pong = await redis.ping();
      redis.disconnect();
      return pong;
    }),
  );
  checks.push(
    await probe('S3 demo bucket', true, async () => {
      await s3()
        .send(new HeadBucketCommand({ Bucket: DEMO.s3.bucket }))
        .catch(() => {
          throw new Error(`${DEMO.s3.bucket} missing or S3 down: run pnpm demo:setup`);
        });
      return DEMO.s3.bucket;
    }),
  );
  checks.push(
    await probe('Mailpit', false, async () => {
      const res = await fetch(`${DEMO.smtp.mailpitUrl}/readyz`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return 'ready';
    }),
  );
  checks.push(
    await probe('ffmpeg (MP4 output)', false, () => {
      const out = execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' });
      return Promise.resolve(out.split('\n')[0] ?? '');
    }),
  );
  checks.push(
    await probe('TMDB token (setup only)', false, () => {
      if (!process.env.TMDB_READ_ACCESS_TOKEN?.trim()) throw new Error('not set');
      return Promise.resolve('set');
    }),
  );
  for (const c of checks) {
    const mark = c.ok ? 'ok  ' : c.required ? 'FAIL' : 'warn';
    console.log(`${mark} ${c.name.padEnd(28)} ${c.detail.split('\n')[0]}`);
  }
  return checks.every((c) => c.ok || !c.required);
}

async function main(): Promise<void> {
  const [command, ...flags] = process.argv.slice(2).filter((arg) => arg !== '--');
  if (command === 'check') {
    if (!(await check())) process.exit(1);
    return;
  }
  if (command !== 'setup' && command !== 'restore') {
    throw new Error('Usage: demo.ts check | setup --confirm-demo | restore --confirm-demo');
  }
  const t = target();
  if (!flags.includes('--confirm-demo')) {
    throw new UnsafeDemoTarget(`${command} drops and recreates ${t.database}: pass --confirm-demo`);
  }
  await (command === 'setup' ? setup(t) : restore(t));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
