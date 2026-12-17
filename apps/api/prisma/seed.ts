/**
 * Development seed. Idempotent: every write is an upsert keyed on a natural unique key,
 * so it can run any number of times.  Run: pnpm db:seed
 *
 * Movies are real ones from TMDB "now playing", imported only when TMDB_READ_ACCESS_TOKEN is
 * set; without it the seed creates no movie and no showtime.
 */
import { hash } from '@node-rs/argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  addDays,
  cinemaDateOf,
  cinemaDayRange,
  shiftWindowOf,
  type TimeWindow,
  TMDB_IMPORT_LIMITS,
  windowsOverlap,
} from '@ticketify/shared';
import { config as loadEnv } from 'dotenv';
import { buildTmdbImport } from '../scripts/tmdb-standalone';
import { validateEnv } from '../src/config/env.schema';
import { PrismaClient } from '../src/generated/prisma/client';
import { DayType, SeatType } from '../src/generated/prisma/enums';
import { TmdbError } from '../src/modules/movies/tmdb/tmdb-client';
import {
  buildRoomLayout,
  CINEMAS,
  COMBOS,
  GENRES,
  PRODUCT_START_STOCK,
  PRODUCTS,
  ROOMS,
  SEAT_PRICES,
  SEED_ROSTER,
  SEED_ROSTER_DAYS_AHEAD,
  SEED_TEST_SHIFT,
  type SeedRoom,
  USERS,
} from './seed/data';
import { loadSeedEnv, type SeedEnv } from './seed/env';
import { seedShowtimes } from './seed/showtimes';

loadEnv({ path: ['.env', '../../.env'], quiet: true });

async function seedUsers(prisma: PrismaClient, env: SeedEnv): Promise<void> {
  for (const user of USERS) {
    // argon2id with library defaults (OWASP-recommended parameters).
    const passwordHash = await hash(env[user.passwordEnv]);
    await prisma.user.upsert({
      where: { email: user.email },
      update: { fullName: user.fullName, role: user.role, passwordHash },
      create: { email: user.email, fullName: user.fullName, role: user.role, passwordHash },
    });
  }
}

/** Where the seed counter and door staff work (an existing assignment is never replaced). */
const STAFF_CINEMA_CODE = 'MAIN';

/**
 * The seed POS_STAFF and TICKET_CHECKER work at STAFF_CINEMA_CODE (cinema_staff): the counter at
 * every room of it (S14), the door at the seeded rooms of it, picked (UC-A08).
 */
async function seedStaffScopes(
  prisma: PrismaClient,
  cinemaIds: Map<string, string>,
): Promise<void> {
  const cinemaId = cinemaIds.get(STAFF_CINEMA_CODE)!;
  const users = await prisma.user.findMany({
    where: {
      email: { in: USERS.map((user) => user.email) },
      role: { in: ['POS_STAFF', 'TICKET_CHECKER'] },
    },
    select: { id: true, role: true },
  });
  await prisma.cinemaStaff.createMany({
    data: users.map((user) => ({ userId: user.id, cinemaId })),
    skipDuplicates: true,
  });
  const rooms = await prisma.room.findMany({
    where: {
      cinemaId,
      name: {
        in: ROOMS.filter((room) => room.cinemaCode === STAFF_CINEMA_CODE).map((r) => r.name),
      },
    },
    select: { id: true },
  });
  const checkers = users.filter((user) => user.role === 'TICKET_CHECKER');
  await prisma.staffRoomScope.createMany({
    data: checkers.flatMap((user) => rooms.map((room) => ({ userId: user.id, roomId: room.id }))),
    skipDuplicates: true,
  });
}

/**
 * UC-M10: the seed cashiers are rostered per SEED_ROSTER (quay@ Sáng + Chiều, quay.toi@ Tối,
 * quay.test@ "Ca test", a template the seed adds at that cashier's cinema) at
 * the cinema they work for (STAFF_CINEMA_CODE unless an admin moved them) from yesterday (its Tối covers 00:00–01:00 today) to
 * SEED_ROSTER_DAYS_AHEAD days ahead, so a till opens before any manager plans. A shift that would
 * overlap an ACTIVE assignment of that cashier (an earlier run, or the manager's own plan) is
 * skipped: running the seed again adds only the new days.
 */
async function seedRoster(prisma: PrismaClient, now: Date, timeZone: string): Promise<void> {
  const today = cinemaDateOf(now, timeZone);
  const days = Array.from({ length: SEED_ROSTER_DAYS_AHEAD + 2 }, (_, d) => addDays(today, d - 1));
  const cashiers = await prisma.cinemaStaff.findMany({
    where: { user: { email: { in: Object.keys(SEED_ROSTER) } } },
    select: { userId: true, cinemaId: true, user: { select: { email: true } } },
  });
  // Dev and test only: this seed refuses NODE_ENV=production (seed/env.ts).
  const time = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);
  for (const { cinemaId, user } of cashiers) {
    if (!SEED_ROSTER[user.email]?.includes(SEED_TEST_SHIFT.name)) continue;
    await prisma.shiftTemplate.upsert({
      where: { cinemaId_name: { cinemaId, name: SEED_TEST_SHIFT.name } },
      update: {},
      create: {
        cinemaId,
        name: SEED_TEST_SHIFT.name,
        startTime: time(SEED_TEST_SHIFT.start),
        endTime: time(SEED_TEST_SHIFT.end),
      },
    });
  }
  const templates = await prisma.shiftTemplate.findMany({
    where: { cinemaId: { in: cashiers.map((c) => c.cinemaId) }, isActive: true },
  });
  const planned: (TimeWindow & { userId: string })[] = await prisma.staffShift.findMany({
    where: {
      userId: { in: cashiers.map((c) => c.userId) },
      status: 'ACTIVE',
      endAt: { gt: cinemaDayRange(days[0]!, timeZone).from },
    },
    select: { userId: true, startAt: true, endAt: true },
  });
  const hhmm = (time: Date) => time.toISOString().slice(11, 16);
  const data = [];
  for (const { userId, cinemaId, user } of cashiers) {
    for (const date of days) {
      for (const name of SEED_ROSTER[user.email] ?? []) {
        const template = templates.find((t) => t.cinemaId === cinemaId && t.name === name);
        if (!template) continue;
        const window = shiftWindowOf(
          date,
          hhmm(template.startTime),
          hhmm(template.endTime),
          timeZone,
        );
        if (planned.some((p) => p.userId === userId && windowsOverlap(p, window))) continue;
        planned.push({ userId, ...window });
        data.push({ cinemaId, userId, shiftId: template.id, date: new Date(date), ...window });
      }
    }
  }
  await prisma.staffShift.createMany({ data });
}

async function seedPrices(prisma: PrismaClient): Promise<void> {
  for (const seatType of Object.values(SeatType)) {
    for (const dayType of Object.values(DayType)) {
      const price = SEAT_PRICES[seatType][dayType];
      await prisma.seatPrice.upsert({
        where: { seatType_dayType: { seatType, dayType } },
        update: { price },
        create: { seatType, dayType, price },
      });
    }
  }
}

/**
 * Seeded cinemas, ACTIVE, each with its seed manager unless an admin already put someone in
 * charge (an existing assignment is never replaced).
 */
async function seedCinemas(prisma: PrismaClient): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const { managerEmail, ...cinema } of CINEMAS) {
    const row = await prisma.cinema.upsert({
      where: { code: cinema.code },
      update: { ...cinema, status: 'ACTIVE' },
      create: { ...cinema, status: 'ACTIVE' },
    });
    ids.set(cinema.code, row.id);
    const active = await prisma.cinemaManager.findFirst({
      where: { cinemaId: row.id, unassignedAt: null },
    });
    if (active) continue;
    const manager = await prisma.user.findUniqueOrThrow({ where: { email: managerEmail } });
    await prisma.cinemaManager.create({ data: { cinemaId: row.id, userId: manager.id } });
  }
  return ids;
}

async function seedRooms(prisma: PrismaClient, cinemaIds: Map<string, string>): Promise<void> {
  for (const spec of ROOMS) await seedRoom(prisma, spec, cinemaIds.get(spec.cinemaCode)!);
}

async function seedRoom(prisma: PrismaClient, spec: SeedRoom, cinemaId: string): Promise<void> {
  const room = await prisma.room.upsert({
    where: { cinemaId_name: { cinemaId, name: spec.name } },
    update: { rows: spec.rows, cols: spec.cols },
    create: { cinemaId, name: spec.name, rows: spec.rows, cols: spec.cols },
  });
  await prisma.$transaction(
    buildRoomLayout(spec.rows, spec.cols).map((seat) =>
      prisma.seat.upsert({
        where: { roomId_row_number: { roomId: room.id, row: seat.row, number: seat.number } },
        update: { type: seat.type, coupleGroup: seat.coupleGroup, isActive: true },
        create: { roomId: room.id, ...seat },
      }),
    ),
  );
}

async function seedGenres(prisma: PrismaClient): Promise<void> {
  for (const genre of GENRES) {
    await prisma.genre.upsert({
      where: { slug: genre.slug },
      update: { name: genre.name },
      create: genre,
    });
  }
}

/**
 * The concessions menu. Combos have no unique key, so they are matched by name. Stock is only
 * set when a product has no row at a cinema yet: a re-seed never overwrites what was sold or
 * restocked since.
 */
async function seedConcessions(
  prisma: PrismaClient,
  cinemaIds: Map<string, string>,
): Promise<void> {
  const productIds = new Map<string, string>();
  for (const name of PRODUCTS) {
    const product = await prisma.product.upsert({ where: { name }, update: {}, create: { name } });
    productIds.set(name, product.id);
    for (const cinemaId of cinemaIds.values()) {
      await prisma.productStock.upsert({
        where: { productId_cinemaId: { productId: product.id, cinemaId } },
        update: {},
        create: { productId: product.id, cinemaId, quantity: PRODUCT_START_STOCK },
      });
    }
  }
  for (const { items, ...combo } of COMBOS) {
    const existing = await prisma.combo.findFirst({
      where: { name: combo.name },
      select: { id: true },
    });
    const { id } = existing
      ? await prisma.combo.update({ where: { id: existing.id }, data: combo })
      : await prisma.combo.create({ data: combo });
    for (const [name, quantity] of Object.entries(items)) {
      const productId = productIds.get(name)!;
      await prisma.comboItem.upsert({
        where: { comboId_productId: { comboId: id, productId } },
        update: { quantity },
        create: { comboId: id, productId, quantity },
      });
    }
  }
}

/**
 * TMDB "now playing" (region VN) through the API's own import, which needs the API's full
 * configuration (database, object storage for the posters). A TMDB failure is reported, not
 * fatal: users, rooms and prices are still seeded.
 */
async function importTmdbMovies(): Promise<string> {
  if (!process.env.TMDB_READ_ACCESS_TOKEN?.trim()) {
    return 'no TMDB_READ_ACCESS_TOKEN: no movies imported';
  }
  const { service, close } = buildTmdbImport(validateEnv(process.env));
  try {
    const report = await service.importNowPlaying({
      dryRun: false,
      limit: TMDB_IMPORT_LIMITS.limitMax,
      page: 1,
    });
    return (
      `TMDB: ${report.created} movies created, ${report.updated} updated, ` +
      `${report.failed.length} failed`
    );
  } catch (error) {
    if (error instanceof TmdbError) return `TMDB import stopped: ${error.message}`;
    throw error;
  } finally {
    await close();
  }
}

/** The imported movies still on show or coming: the ones the week of showtimes is made of. */
async function plannedMovies(prisma: PrismaClient) {
  const movies = await prisma.movie.findMany({
    where: { tmdbId: { not: null }, status: { not: 'ENDED' } },
    select: { slug: true, duration: true, releaseDate: true, status: true },
  });
  // A release date is stored as midnight UTC of its day.
  return movies.map((movie) => ({ ...movie, releaseDate: cinemaDateOf(movie.releaseDate, 'UTC') }));
}

async function main(): Promise<void> {
  const env = loadSeedEnv(process.env);
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
  });
  try {
    await seedUsers(prisma, env);
    await seedPrices(prisma);
    const cinemaIds = await seedCinemas(prisma);
    await seedRooms(prisma, cinemaIds);
    await seedConcessions(prisma, cinemaIds);
    await seedStaffScopes(prisma, cinemaIds);
    // A standalone script has no ClockService: the plan starts from the real now.
    // eslint-disable-next-line no-restricted-syntax
    const now = new Date();
    await seedRoster(prisma, now, env.CINEMA_TZ);
    await seedGenres(prisma);
    const imported = await importTmdbMovies();
    // The demo plays every imported movie still on show: open them for scheduling (simple scheduling).
    await prisma.movie.updateMany({
      where: { tmdbId: { not: null }, status: { not: 'ENDED' } },
      data: { scheduleOpen: true },
    });
    const showtimes = await seedShowtimes(prisma, {
      now,
      timeZone: env.CINEMA_TZ,
      cleanupMinutes: env.SHOWTIME_CLEANUP_MINUTES,
      rooms: ROOMS.map((room) => room.name),
      movies: await plannedMovies(prisma),
    });

    const [users, seats, prices, movies] = await Promise.all([
      prisma.user.count(),
      prisma.seat.count(),
      prisma.seatPrice.count(),
      prisma.movie.count(),
    ]);
    console.log(
      `Seed done: ${users} users, ${seats} seats, ${prices} prices, ${movies} movies; ` +
        `${imported}; ${showtimes}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
