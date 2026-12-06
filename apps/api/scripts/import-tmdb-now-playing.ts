/**
 * Imports TMDB "now playing" movies (region VN) into the catalog: movies, genres, poster and
 * backdrop. Catalog only: showtimes, rooms and prices stay with the admin.
 *
 *   pnpm --filter @ticketify/api import:tmdb -- --dry-run --limit=3
 *   pnpm --filter @ticketify/api import:tmdb -- --limit=5 --page=1
 *
 * Needs TMDB_READ_ACCESS_TOKEN in the root .env (and the usual API variables: database, S3).
 * Uses the API's own config validation, Prisma client and object storage. Exits 1 when the token
 * is missing or refused.
 *
 * This product uses the TMDB API but is not endorsed or certified by TMDB.
 */
import { join } from 'node:path';
import { cinemaDateOf, TMDB_IMPORT_LIMITS } from '@ticketify/shared';
import { config as loadEnv } from 'dotenv';
import type { AppConfig } from '../src/config/app-config.service';
import { type Env, validateEnv } from '../src/config/env.schema';
import { SystemClock } from '../src/infra/clock/system-clock';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { S3ObjectStorage } from '../src/infra/storage/s3-object-storage';
import { TmdbClient, TmdbError } from '../src/modules/movies/tmdb/tmdb-client';
import { TmdbImportService } from '../src/modules/movies/tmdb/tmdb-import.service';

loadEnv({ path: join(__dirname, '..', '..', '..', '.env'), quiet: true });

/**
 * The API's own config, Prisma client and object storage, built by hand: tsx does not emit the
 * decorator metadata Nest's injector needs, so this script wires the same classes directly.
 */
function build(env: Env) {
  const config = { get: <K extends keyof Env>(key: K) => env[key] } as AppConfig;
  const clock = new SystemClock();
  const prisma = new PrismaService(config);
  const storage = new S3ObjectStorage(config, clock);
  const service = new TmdbImportService(
    prisma,
    storage,
    new TmdbClient({ token: env.TMDB_READ_ACCESS_TOKEN, baseUrl: env.TMDB_BASE_URL }),
    () => cinemaDateOf(clock.now(), env.CINEMA_TZ),
  );
  const close = async () => {
    storage.onModuleDestroy();
    await prisma.$disconnect();
  };
  return { service, close };
}

function parseArgs(argv: string[]): { dryRun: boolean; limit: number; page: number } {
  const value = (name: string) =>
    argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const int = (name: string, fallback: number, max: number) => {
    const raw = value(name);
    const n = raw === undefined ? fallback : Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > max) {
      throw new Error(`--${name} must be a whole number from 1 to ${max}`);
    }
    return n;
  };
  return {
    dryRun: argv.includes('--dry-run'),
    limit: int('limit', TMDB_IMPORT_LIMITS.limitMax, TMDB_IMPORT_LIMITS.limitMax),
    page: int('page', 1, TMDB_IMPORT_LIMITS.pageMax),
  };
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const { service, close } = build(validateEnv(process.env));
  try {
    if (!service.configured) {
      console.error(
        'TMDB_READ_ACCESS_TOKEN is not set: add it to the root .env (see .env.example).',
      );
      return 1;
    }
    const report = await service.importNowPlaying(args);
    const mode = report.dryRun ? ' (dry run: nothing written)' : '';
    console.log(`TMDB now playing, page ${args.page}, limit ${args.limit}${mode}`);
    for (const movie of report.movies) {
      const notes = movie.notes.length > 0 ? `  [${movie.notes.join('; ')}]` : '';
      console.log(
        `  ${movie.action.padEnd(7)} ${String(movie.tmdbId).padStart(8)}  ${movie.slug || '-'}  ${movie.title}${notes}`,
      );
    }
    for (const failure of report.failed) {
      console.log(`  failed  ${String(failure.tmdbId).padStart(8)}  ${failure.reason}`);
    }
    console.log(
      `created ${report.created}, updated ${report.updated}, skipped ${report.skipped}, failed ${report.failed.length}`,
    );
    return 0;
  } catch (error) {
    if (error instanceof TmdbError) {
      console.error(`TMDB import stopped: ${error.message}`);
      return 1;
    }
    throw error;
  } finally {
    await close();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
