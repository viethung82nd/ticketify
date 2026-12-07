import { cinemaDateOf } from '@ticketify/shared';
import type { AppConfig } from '../src/config/app-config.service';
import type { Env } from '../src/config/env.schema';
import { SystemClock } from '../src/infra/clock/system-clock';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { S3ObjectStorage } from '../src/infra/storage/s3-object-storage';
import { TmdbClient } from '../src/modules/movies/tmdb/tmdb-client';
import { TmdbImportService } from '../src/modules/movies/tmdb/tmdb-import.service';

/**
 * The API's own config, Prisma client and object storage, built by hand: tsx does not emit the
 * decorator metadata Nest's injector needs, so scripts wire the same classes directly.
 */
export function buildTmdbImport(env: Env) {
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
