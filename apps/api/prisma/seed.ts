/**
 * Development seed. Idempotent: every write is an upsert keyed on a natural unique key,
 * so it can run any number of times.  Run: pnpm db:seed
 */
import { hash } from '@node-rs/argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { config as loadEnv } from 'dotenv';
import { PrismaClient } from '../src/generated/prisma/client';
import { DayType, SeatType } from '../src/generated/prisma/enums';
import {
  buildRoomLayout,
  GENRES,
  MOVIES,
  CINEMAS,
  ROOMS,
  SEAT_PRICES,
  type SeedRoom,
  USERS,
} from './seed/data';
import { loadSeedEnv, type SeedEnv, seedStorageOf } from './seed/env';
import { seedMovieImages } from './seed/images';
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

/** Seed users of a room-scoped role (UC-A08) work in every seeded room. */
async function seedStaffScopes(prisma: PrismaClient): Promise<void> {
  const scoped = USERS.filter(
    (user) => user.role === 'POS_STAFF' || user.role === 'TICKET_CHECKER',
  );
  const users = await prisma.user.findMany({
    where: { email: { in: scoped.map((user) => user.email) } },
    select: { id: true },
  });
  const rooms = await prisma.room.findMany({
    where: { name: { in: ROOMS.map((room) => room.name) } },
    select: { id: true },
  });
  await prisma.staffRoomScope.createMany({
    data: users.flatMap((user) => rooms.map((room) => ({ userId: user.id, roomId: room.id }))),
    skipDuplicates: true,
  });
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

async function seedCatalog(prisma: PrismaClient): Promise<void> {
  const genreIds = new Map<string, string>();
  for (const genre of GENRES) {
    const row = await prisma.genre.upsert({
      where: { slug: genre.slug },
      update: { name: genre.name },
      create: genre,
    });
    genreIds.set(genre.slug, row.id);
  }

  // `art` only drives scripts/render-seed-images.ts; images are uploaded by seedMovieImages.
  for (const { genres, releaseDate, art: _art, originalTitle, ...movie } of MOVIES) {
    const links = genres.map((slug) => ({ genreId: genreIds.get(slug)! }));
    const data = {
      ...movie,
      originalTitle: originalTitle ?? null,
      releaseDate: new Date(releaseDate),
    };
    await prisma.movie.upsert({
      where: { slug: movie.slug },
      // Replace genre links so the movie always matches the seed definition.
      update: { ...data, genres: { deleteMany: {}, create: links } },
      create: { ...data, genres: { create: links } },
    });
  }
}

async function main(): Promise<void> {
  const env = loadSeedEnv(process.env);
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
  });
  try {
    await seedUsers(prisma, env);
    await seedPrices(prisma);
    await seedRooms(prisma, await seedCinemas(prisma));
    await seedStaffScopes(prisma);
    await seedCatalog(prisma);
    const images = await seedMovieImages(prisma, seedStorageOf(env));
    const showtimes = await seedShowtimes(prisma, {
      // A standalone script has no ClockService: the plan starts from the real now.
      // eslint-disable-next-line no-restricted-syntax
      now: new Date(),
      timeZone: env.CINEMA_TZ,
      cleanupMinutes: env.SHOWTIME_CLEANUP_MINUTES,
      rooms: ROOMS.map((room) => room.name),
      movies: MOVIES,
    });

    const [users, seats, prices, movies] = await Promise.all([
      prisma.user.count(),
      prisma.seat.count(),
      prisma.seatPrice.count(),
      prisma.movie.count(),
    ]);
    console.log(
      `Seed done: ${users} users, ${seats} seats, ${prices} prices, ${movies} movies; ` +
        `${images}; ${showtimes}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
