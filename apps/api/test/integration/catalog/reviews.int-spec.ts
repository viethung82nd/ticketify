import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type AdminReview,
  type MovieReviews,
  type MyReview,
  type Page,
  type Review,
  Role,
} from '@ticketify/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { FakeClock } from '../../../src/infra/clock/testing/fake-clock';
import { AccessTokenIssuer } from '../../../src/modules/auth/tokens/access-token.issuer';
import { appTestEnv } from '../../support/app-env';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { createFixtures, type Fixtures } from '../../support/fixtures';
import { bodyOf, errorOf } from '../../support/http';
import { createTestRedis, type TestRedis } from '../../support/redis';

const NOW = '2026-11-05T12:00:00.000Z';
/** Over before NOW. */
const PAST = { startsAt: '2026-11-04T12:00:00.000Z', endsAt: '2026-11-04T14:00:00.000Z' };
/** Still to come at NOW. */
const FUTURE = { startsAt: '2026-11-06T12:00:00.000Z', endsAt: '2026-11-06T14:00:00.000Z' };

/** Movie reviews (UC-C06): who may review (D5), one per movie, moderation and the score. */
describe('Movie reviews (real Postgres + Redis)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let app: INestApplication<App>;
  let fixtures: Fixtures;
  let adminId: string;
  const clock = new FakeClock(NOW);

  beforeAll(async () => {
    [db, redis] = await Promise.all([createTestDatabase(), createTestRedis()]);
    Object.assign(process.env, appTestEnv({ databaseUrl: db.url, redisUrl: redis.url }));
    fixtures = createFixtures(db.prisma);
    const { AppModule } = await import('../../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .compile();
    app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
    await app.init();
    adminId = (
      await db.prisma.user.create({
        data: {
          email: `admin-${randomUUID()}@test.local`,
          passwordHash: 'x',
          fullName: 'Admin',
          role: Role.ADMIN,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all([db?.drop(), redis?.close()]);
  });

  beforeEach(async () => {
    clock.set(NOW);
    await redis.client.flushdb();
  });

  const http = () => request(app.getHttpServer());
  const tokenOf = (id: string, role: Role = Role.USER) =>
    app.get(AccessTokenIssuer).issue({ id, role }).token;
  const as = (userId: string, method: 'get' | 'post' | 'patch', path: string, body?: object) => {
    const role = userId === adminId ? Role.ADMIN : Role.USER;
    const req = http()
      [method](path)
      .set('Authorization', `Bearer ${tokenOf(userId, role)}`);
    return body === undefined ? req : req.send(body);
  };

  /**
   * A user who saw (or will see) `movie`: `ended` = CONFIRMED booking of a showtime that is over;
   * `checkedIn` = a future showtime but the ticket already scanned; `upcoming` = CONFIRMED, not
   * over, not scanned (not eligible yet); `pending` = an unpaid booking of an ended showtime.
   */
  async function viewer(movieId: string, kind: 'ended' | 'checkedIn' | 'upcoming' | 'pending') {
    const [user, room] = await Promise.all([fixtures.user(), fixtures.room()]);
    const seat = await fixtures.seat(room.id, 1);
    const times = kind === 'ended' || kind === 'pending' ? PAST : FUTURE;
    const showtime = await fixtures.showtime({ movieId, roomId: room.id, ...times });
    const booking = await fixtures.booking(user.id, showtime.id);
    if (kind === 'pending') return user;
    await db.prisma.booking.update({
      where: { id: booking.id },
      data: { status: 'CONFIRMED', confirmedAt: clock.now() },
    });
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
        code: randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase(),
        status: kind === 'checkedIn' ? 'CHECKED_IN' : 'ISSUED',
        checkedInAt: kind === 'checkedIn' ? clock.now() : null,
      },
    });
    return user;
  }

  const reviews = async (slug: string) =>
    bodyOf<MovieReviews>(await http().get(`/movies/${slug}/reviews`));
  const storedScore = (movieId: string) =>
    db.prisma.movie.findUniqueOrThrow({
      where: { id: movieId },
      select: { reviewCount: true, ratingTotal: true },
    });

  it('D5: a checked-in ticket or an ended paid showtime may review; others get 403', async () => {
    const movie = await fixtures.movie();
    for (const kind of ['upcoming', 'pending'] as const) {
      const user = await viewer(movie.id, kind);
      const mine = bodyOf<MyReview>(await as(user.id, 'get', `/movies/${movie.slug}/reviews/mine`));
      expect(mine).toEqual({ eligible: false, review: null });
      const res = await as(user.id, 'post', `/movies/${movie.slug}/reviews`, { rating: 5 });
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe('REVIEW_NOT_ELIGIBLE');
    }
    const stranger = await fixtures.user();
    expect(
      (await as(stranger.id, 'post', `/movies/${movie.slug}/reviews`, { rating: 5 })).status,
    ).toBe(403);
    for (const kind of ['ended', 'checkedIn'] as const) {
      const user = await viewer(movie.id, kind);
      const res = await as(user.id, 'post', `/movies/${movie.slug}/reviews`, {
        rating: 4,
        content: '  Phim hay ',
      });
      expect(res.status).toBe(201);
      expect(bodyOf<Review>(res)).toMatchObject({
        rating: 4,
        content: 'Phim hay',
        status: 'VISIBLE',
      });
    }
  });

  it('one review per movie: a second POST is 409; PATCH …/mine edits it; the average follows', async () => {
    const movie = await fixtures.movie();
    const [a, b] = [await viewer(movie.id, 'ended'), await viewer(movie.id, 'ended')];
    await as(a.id, 'post', `/movies/${movie.slug}/reviews`, { rating: 5 });
    await as(b.id, 'post', `/movies/${movie.slug}/reviews`, { rating: 2 });
    const again = await as(a.id, 'post', `/movies/${movie.slug}/reviews`, { rating: 1 });
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe('REVIEW_EXISTS');
    expect(await reviews(movie.slug)).toMatchObject({ avgRating: 3.5, reviewCount: 2, total: 2 });

    const edited = await as(a.id, 'patch', `/movies/${movie.slug}/reviews/mine`, { rating: 3 });
    expect(bodyOf<Review>(edited).rating).toBe(3);
    expect(await reviews(movie.slug)).toMatchObject({ avgRating: 2.5, reviewCount: 2 });
    expect(await storedScore(movie.id)).toEqual({ reviewCount: 2, ratingTotal: 5 });
    const none = await fixtures.user();
    expect(
      errorOf(await as(none.id, 'patch', `/movies/${movie.slug}/reviews/mine`, { rating: 3 })).code,
    ).toBe('REVIEW_NOT_FOUND');
  });

  it('two POSTs at once by the same user: exactly one 201, one 409', async () => {
    for (let round = 0; round < 5; round++) {
      const movie = await fixtures.movie();
      const user = await viewer(movie.id, 'ended');
      const responses = await Promise.all(
        [5, 4].map((rating) => as(user.id, 'post', `/movies/${movie.slug}/reviews`, { rating })),
      );
      expect(responses.map((res) => res.status).sort()).toEqual([201, 409]);
      expect(await storedScore(movie.id)).toMatchObject({ reviewCount: 1 });
    }
  });

  it('many users reviewing at once: the stored score counts every one of them', async () => {
    const movie = await fixtures.movie();
    const users = [];
    for (let i = 0; i < 8; i++) users.push(await viewer(movie.id, 'ended'));
    const ratings = [5, 4, 3, 5, 1, 2, 4, 5];
    const responses = await Promise.all(
      users.map((user, i) =>
        as(user.id, 'post', `/movies/${movie.slug}/reviews`, { rating: ratings[i] }),
      ),
    );
    expect(responses.every((res) => res.status === 201)).toBe(true);
    expect(await storedScore(movie.id)).toEqual({ reviewCount: 8, ratingTotal: 29 });
    expect((await reviews(movie.slug)).avgRating).toBe(3.6);
  });

  it('a banned word holds the review (PENDING, not counted) until an admin shows it; hiding drops it', async () => {
    const movie = await fixtures.movie();
    const user = await viewer(movie.id, 'ended');
    const res = await as(user.id, 'post', `/movies/${movie.slug}/reviews`, {
      rating: 1,
      content: 'Phim chán VCL',
    });
    expect(bodyOf<Review>(res).status).toBe('PENDING');
    expect(await reviews(movie.slug)).toMatchObject({ avgRating: null, reviewCount: 0, items: [] });

    const queue = bodyOf<Page<AdminReview>>(await as(adminId, 'get', '/admin/reviews'));
    const held = queue.items.find((item) => item.id === bodyOf<Review>(res).id);
    expect(held).toMatchObject({ movieTitle: movie.title, status: 'PENDING' });
    await as(adminId, 'patch', `/admin/reviews/${held!.id}`, { status: 'VISIBLE' });
    expect(await reviews(movie.slug)).toMatchObject({ avgRating: 1, reviewCount: 1 });
    await as(adminId, 'patch', `/admin/reviews/${held!.id}`, { status: 'HIDDEN' });
    expect(await reviews(movie.slug)).toMatchObject({ reviewCount: 0 });
    // The owner still sees it, and an edit does not unhide it.
    const edited = await as(user.id, 'patch', `/movies/${movie.slug}/reviews/mine`, {
      rating: 2,
      content: 'Sửa lại',
    });
    expect(bodyOf<Review>(edited).status).toBe('HIDDEN');
    // Only an admin moderates.
    expect((await as(user.id, 'get', '/admin/reviews')).status).toBe(403);
  });

  it('a word that only contains a banned one is fine; ratings outside 1–5 are 400', async () => {
    const movie = await fixtures.movie();
    const user = await viewer(movie.id, 'ended');
    for (const rating of [0, 6, 4.5]) {
      expect((await as(user.id, 'post', `/movies/${movie.slug}/reviews`, { rating })).status).toBe(
        400,
      );
    }
    const res = await as(user.id, 'post', `/movies/${movie.slug}/reviews`, {
      rating: 5,
      content: 'Màn hình lớn, cutting-edge, ccc không sao',
    });
    expect(bodyOf<Review>(res).status).toBe('VISIBLE');
  });

  it('writes are limited per user: the 11th in an hour is 429', async () => {
    const movie = await fixtures.movie();
    const user = await viewer(movie.id, 'ended');
    await as(user.id, 'post', `/movies/${movie.slug}/reviews`, { rating: 3 });
    for (let i = 0; i < 9; i++) {
      expect(
        (await as(user.id, 'patch', `/movies/${movie.slug}/reviews/mine`, { rating: 4 })).status,
      ).toBe(200);
    }
    const blocked = await as(user.id, 'patch', `/movies/${movie.slug}/reviews/mine`, { rating: 4 });
    expect(blocked.status).toBe(429);
    expect(errorOf(blocked).code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('an unknown movie is 404 MOVIE_NOT_FOUND', async () => {
    const res = await http().get('/movies/khong-co-phim-nay/reviews');
    expect(res.status).toBe(404);
    expect(errorOf(res).code).toBe('MOVIE_NOT_FOUND');
  });
});
