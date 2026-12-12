import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type AdminMovie,
  CatalogErrorCode,
  Role,
  type TrendingMovies,
  trendingMoviesSchema,
} from '@ticketify/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { BookingStatus, MovieStatus, TicketStatus } from '../../../src/generated/prisma/enums';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { FakeClock } from '../../../src/infra/clock/testing/fake-clock';
import { ObjectStorage } from '../../../src/infra/storage/object-storage';
import { FakeObjectStorage } from '../../../src/infra/storage/testing/fake-object-storage';
import {
  TRENDING_CACHE_SECONDS,
  trendingCacheKey,
} from '../../../src/modules/movies/trending.service';
import { appTestEnv } from '../../support/app-env';
import { accessTokenFor } from '../../support/auth';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { createFixtures, type Fixtures } from '../../support/fixtures';
import { bodyOf, errorOf } from '../../support/http';
import { createTestRedis, type TestRedis } from '../../support/redis';

const NOW = '2026-11-30T12:00:00.000Z';
const HOUR_MS = 60 * 60 * 1_000;

/** An instant `hours` before NOW. */
const hoursAgo = (hours: number) => new Date(Date.parse(NOW) - hours * HOUR_MS);

describe('GET /movies/trending (real Postgres + Redis)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let fixtures: Fixtures;
  let app: INestApplication<App>;
  let adminToken: string;
  let buyerId: string;
  const clock = new FakeClock(NOW);

  beforeAll(async () => {
    [db, redis] = await Promise.all([createTestDatabase(), createTestRedis()]);
    Object.assign(process.env, appTestEnv({ databaseUrl: db.url, redisUrl: redis.url }));
    const { AppModule } = await import('../../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ObjectStorage)
      .useValue(new FakeObjectStorage())
      .overrideProvider(ClockService)
      .useValue(clock)
      .compile();
    app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
    await app.listen(0, '127.0.0.1');
    fixtures = createFixtures(db.prisma);
    adminToken = await accessTokenFor(app, db.prisma, Role.ADMIN);
    buyerId = (await fixtures.user()).id;
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all([db?.drop(), redis?.close()]);
  });

  // Every test starts from an empty catalog and an empty cache: the ranking is global.
  beforeEach(async () => {
    clock.set(NOW);
    await db.prisma.$executeRawUnsafe(
      'TRUNCATE tickets, booking_seats, showtime_seats, bookings, showtimes, seats, rooms, movie_genres, movies CASCADE',
    );
    await redis.client.flushdb();
  });

  const trending = (query = '') => request(app.getHttpServer()).get(`/movies/trending${query}`);

  const trendingOk = async (query = ''): Promise<TrendingMovies> =>
    trendingMoviesSchema.parse(bodyOf(await trending(query).expect(200)));

  /** `[title, ticketsSold]` per item, in rank order. */
  const ranking = (body: TrendingMovies) =>
    body.items.map((item) => [item.movie.title, item.ticketsSold] as const);

  let releaseDay = 1;

  /** A movie; each call is released one day after the previous one unless told otherwise. */
  const movie = (title: string, options: { status?: MovieStatus; releaseDate?: string } = {}) =>
    db.prisma.movie.create({
      data: {
        scheduleOpen: true,
        title,
        slug: `${title.toLowerCase().replace(/\s+/g, '-')}-${randomUUID().slice(0, 6)}`,
        duration: 100,
        ageRating: 'P',
        status: options.status ?? 'NOW_SHOWING',
        releaseDate: new Date(
          options.releaseDate ?? `2026-10-${String(releaseDay++).padStart(2, '0')}`,
        ),
      },
    });

  /**
   * One booking of `seats` tickets for `movieId`, in its own room and showtime, with the
   * booking and ticket states given (a CONFIRMED booking with ISSUED tickets by default).
   */
  async function sell(
    movieId: string,
    seats: number,
    options: {
      confirmedAt?: Date;
      bookingStatus?: BookingStatus;
      ticketStatus?: TicketStatus;
    } = {},
  ): Promise<void> {
    const room = await fixtures.room();
    const showtime = await fixtures.showtime({
      movieId,
      roomId: room.id,
      startsAt: '2026-12-01T12:00:00Z',
      endsAt: '2026-12-01T14:00:00Z',
    });
    const booking = await fixtures.booking(buyerId, showtime.id);
    const status = options.bookingStatus ?? 'CONFIRMED';
    await db.prisma.booking.update({
      where: { id: booking.id },
      data: {
        status,
        confirmedAt: status === 'CONFIRMED' ? (options.confirmedAt ?? hoursAgo(1)) : null,
      },
    });
    for (let number = 1; number <= seats; number++) {
      const seat = await fixtures.seat(room.id, number);
      await db.prisma.showtimeSeat.create({
        data: {
          showtimeId: showtime.id,
          seatId: seat.id,
          status: 'SOLD',
          bookingId: booking.id,
          price: 90_000,
        },
      });
      await db.prisma.ticket.create({
        data: {
          bookingId: booking.id,
          showtimeId: showtime.id,
          seatId: seat.id,
          code: `TK${randomUUID().slice(0, 10)}`,
          status: options.ticketStatus ?? 'ISSUED',
        },
      });
    }
  }

  it('ranks by tickets of confirmed bookings in the last 7 days by default', async () => {
    const [a, b, c] = await Promise.all([movie('Alpha'), movie('Bravo'), movie('Charlie')]);
    await sell(a.id, 2);
    await sell(b.id, 3);
    await sell(b.id, 1, { confirmedAt: hoursAgo(6 * 24) });
    await sell(c.id, 1, { ticketStatus: 'CHECKED_IN' });

    const body = await trendingOk('?limit=3');
    expect(body.window).toBe('week');
    expect(body.items.map((item) => item.rank)).toEqual([1, 2, 3]);
    expect(ranking(body)).toEqual([
      ['Bravo', 4],
      ['Alpha', 2],
      ['Charlie', 1],
    ]);
  });

  it('leaves out bookings that are not confirmed, VOID tickets, older sales and ENDED movies', async () => {
    const counted = await movie('Counted');
    const [pending, expired, review, voided, old, ended] = await Promise.all([
      movie('Pending'),
      movie('Expired'),
      movie('Review'),
      movie('Voided'),
      movie('Old'),
      movie('Ended', { status: 'ENDED' }),
    ]);
    await sell(counted.id, 1);
    await sell(pending.id, 5, { bookingStatus: 'PENDING' });
    await sell(expired.id, 5, { bookingStatus: 'EXPIRED' });
    await sell(review.id, 5, { bookingStatus: 'NEEDS_REVIEW' });
    await sell(voided.id, 5, { ticketStatus: 'VOID' });
    await sell(old.id, 5, { confirmedAt: hoursAgo(7 * 24 + 1) });
    await sell(ended.id, 5);

    const body = await trendingOk('?limit=20');
    expect(ranking(body)[0]).toEqual(['Counted', 1]);
    const sold = body.items.filter((item) => item.ticketsSold > 0).map((i) => i.movie.title);
    expect(sold).toEqual(['Counted']);
    // ENDED movies do not even fill the list.
    expect(body.items.map((item) => item.movie.title)).not.toContain('Ended');
  });

  it('window=day only counts the last 24 hours', async () => {
    const [today, earlier] = await Promise.all([movie('Today'), movie('Earlier')]);
    await sell(today.id, 1, { confirmedAt: hoursAgo(23) });
    await sell(earlier.id, 3, { confirmedAt: hoursAgo(25) });

    expect(ranking(await trendingOk('?window=day&limit=2'))).toEqual([
      ['Today', 1],
      ['Earlier', 0],
    ]);
    expect(ranking(await trendingOk('?window=week&limit=2'))).toEqual([
      ['Earlier', 3],
      ['Today', 1],
    ]);
  });

  it('breaks ties by the newer release, then the title', async () => {
    await Promise.all([
      movie('Older', { releaseDate: '2026-09-01' }),
      movie('Newer B', { releaseDate: '2026-11-01' }),
      movie('Newer A', { releaseDate: '2026-11-01' }),
    ]);
    const all = await db.prisma.movie.findMany();
    for (const m of all) await sell(m.id, 2);

    expect(ranking(await trendingOk('?limit=3'))).toEqual([
      ['Newer A', 2],
      ['Newer B', 2],
      ['Older', 2],
    ]);
  });

  it('fills up to limit with the newest releases, without repeating a ranked movie', async () => {
    const seller = await movie('Seller', { releaseDate: '2026-08-01' });
    await movie('Fresh', { releaseDate: '2026-11-20' });
    await movie('Soon', { releaseDate: '2026-12-24', status: 'COMING_SOON' });
    await movie('Middle', { releaseDate: '2026-10-10' });
    await sell(seller.id, 1);

    expect(ranking(await trendingOk('?limit=3'))).toEqual([
      ['Seller', 1],
      ['Soon', 0],
      ['Fresh', 0],
    ]);
    // Fewer movies than the limit: every one of them, once.
    expect(ranking(await trendingOk('?limit=10'))).toEqual([
      ['Seller', 1],
      ['Soon', 0],
      ['Fresh', 0],
      ['Middle', 0],
    ]);
  });

  it('returns the full movie view, with genres and a poster URL', async () => {
    const genre = await db.prisma.genre.create({
      data: { name: `Hài ${randomUUID().slice(0, 4)}`, slug: `hai-${randomUUID().slice(0, 6)}` },
    });
    const m = await movie('With Poster');
    await db.prisma.movie.update({
      where: { id: m.id },
      data: { posterKey: 'posters/x.jpg', genres: { create: { genreId: genre.id } } },
    });

    const [item] = (await trendingOk('?limit=1')).items;
    expect(item?.movie).toMatchObject({
      id: m.id,
      slug: m.slug,
      genres: [{ id: genre.id, name: genre.name, slug: genre.slug }],
    });
    expect(item?.movie.posterUrl).toEqual(expect.any(String));
  });

  it('caches the ranking per window for 60 s; movie details stay fresh', async () => {
    const [a, b] = await Promise.all([movie('Alpha'), movie('Bravo')]);
    await sell(a.id, 1);
    expect(ranking(await trendingOk('?limit=1'))).toEqual([['Alpha', 1]]);

    const ttl = await redis.client.ttl(trendingCacheKey('week'));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(TRENDING_CACHE_SECONDS);
    expect(await redis.client.exists(trendingCacheKey('day'))).toBe(0);

    // A new sale is not seen until the cached ranking goes…
    await sell(b.id, 5);
    await db.prisma.movie.update({ where: { id: a.id }, data: { title: 'Alpha (renamed)' } });
    expect(ranking(await trendingOk('?limit=1'))).toEqual([['Alpha (renamed)', 1]]);

    // …and is counted once it does.
    await redis.client.del(trendingCacheKey('week'));
    expect(ranking(await trendingOk('?limit=1'))).toEqual([['Bravo', 5]]);
  });

  it('drops a movie that ended while its ranking was cached', async () => {
    const [a, b] = await Promise.all([movie('Alpha'), movie('Bravo')]);
    await sell(a.id, 2);
    await sell(b.id, 1);
    await trendingOk();

    await db.prisma.movie.update({ where: { id: a.id }, data: { status: 'ENDED' } });
    expect(ranking(await trendingOk('?limit=2'))).toEqual([['Bravo', 1]]);
  });

  it('is public and validates window and limit', async () => {
    expect((await trendingOk()).items).toEqual([]);
    for (const query of ['?window=month', '?limit=0', '?limit=21', '?limit=abc']) {
      const res = await trending(query).expect(400);
      expect(errorOf(res).code).toBe('VALIDATION_FAILED');
    }
  });

  describe('reserved slug', () => {
    const admin = () => request(app.getHttpServer());

    it('a movie titled "Trending" gets trending-2 and is reachable at its own page', async () => {
      const res = await admin()
        .post('/admin/movies')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          title: 'Trending',
          duration: 90,
          ageRating: 'P',
          status: 'NOW_SHOWING',
          releaseDate: '2026-11-01',
          genreIds: [],
        })
        .expect(201);
      const created = bodyOf<AdminMovie>(res);
      expect(created.slug).toBe('trending-2');
      await admin().get('/movies/trending-2').expect(200);
    });

    it('setting the slug "trending" by hand is 409 SLUG_TAKEN', async () => {
      const m = await movie('Renamed');
      const res = await admin()
        .patch(`/admin/movies/${m.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ slug: 'trending' })
        .expect(409);
      expect(errorOf(res).code).toBe(CatalogErrorCode.SLUG_TAKEN);
    });
  });
});
