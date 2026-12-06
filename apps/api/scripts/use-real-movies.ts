/**
 * Swaps the fictional seed movies for the movies imported from TMDB, in the LOCAL development
 * database. Run `import:tmdb` first. Nothing is deleted:
 *
 *   1. the seed's fictional movies (slug from seed/data.ts, no tmdb_id) become ENDED, so the
 *      customer catalog stops listing them; past bookings, tickets and reviews stay;
 *   2. their future showtimes with no held or sold seat are cancelled (the rule of
 *      `PATCH /admin/showtimes/:id/cancel`); showtimes with tickets sold are kept;
 *   3. the imported movies get the seed's week of showtimes in the freed slots.
 *
 *   pnpm --filter @ticketify/api db:real-movies              # dry run: counts only
 *   pnpm --filter @ticketify/api db:real-movies -- --apply
 *
 * `db:seed` sets the fictional movies back to their seed status; run this again after it.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { cinemaDateOf } from '@ticketify/shared';
import { config as loadEnv } from 'dotenv';
import { MOVIES, ROOMS, type SeedMovie } from '../prisma/seed/data';
import { loadSeedEnv } from '../prisma/seed/env';
import { seedShowtimes } from '../prisma/seed/showtimes';
import { PrismaClient } from '../src/generated/prisma/client';

loadEnv({ path: ['.env', '../../.env'], quiet: true });

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const env = loadSeedEnv(process.env);
  const host = new URL(env.DATABASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) throw new Error(`Refusing to change a non-local database (${host})`);

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
  });
  // A standalone script has no ClockService.
  // eslint-disable-next-line no-restricted-syntax
  const now = new Date();
  try {
    const real = await prisma.movie.findMany({
      where: { tmdbId: { not: null }, status: { not: 'ENDED' } },
      select: { slug: true, duration: true, releaseDate: true, status: true },
    });
    if (real.length === 0) throw new Error('No imported movie yet: run import:tmdb first.');

    const fictional = await prisma.movie.findMany({
      where: { tmdbId: null, slug: { in: MOVIES.map((movie) => movie.slug) } },
      select: { id: true },
    });
    const fictionalIds = fictional.map((movie) => movie.id);
    const future = await prisma.showtime.findMany({
      where: { movieId: { in: fictionalIds }, status: 'SCHEDULED', startsAt: { gt: now } },
      select: {
        id: true,
        showtimeSeats: { where: { status: { in: ['HELD', 'SOLD'] } }, select: { seatId: true } },
      },
    });
    const free = future.filter((showtime) => showtime.showtimeSeats.length === 0).map((s) => s.id);

    console.log(
      `${real.length} imported movies; ${fictional.length} fictional movies to end; ` +
        `${free.length} of their ${future.length} future showtimes to cancel ` +
        `(${future.length - free.length} have seats held or sold and stay)`,
    );
    if (!apply) {
      console.log('Dry run: nothing changed. Add --apply to write.');
      return;
    }

    await prisma.$transaction([
      prisma.movie.updateMany({ where: { id: { in: fictionalIds } }, data: { status: 'ENDED' } }),
      prisma.showtime.updateMany({
        // Re-checked in the write: a seat held since the read keeps its showtime.
        where: { id: { in: free }, showtimeSeats: { none: { status: { in: ['HELD', 'SOLD'] } } } },
        data: { status: 'CANCELLED' },
      }),
    ]);
    const showtimes = await seedShowtimes(prisma, {
      now,
      timeZone: env.CINEMA_TZ,
      cleanupMinutes: env.SHOWTIME_CLEANUP_MINUTES,
      rooms: ROOMS.map((room) => room.name),
      // The planner only reads slug, duration, release day and status.
      movies: real.map((movie) => ({
        ...movie,
        releaseDate: cinemaDateOf(movie.releaseDate, 'UTC'),
      })) as unknown as SeedMovie[],
    });
    console.log(`Imported movies: ${showtimes}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
