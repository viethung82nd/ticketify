import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type CinemaSpecialShowtime,
  type Page,
  type Movie,
  type PriceRule,
} from '@ticketify/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { FakeClock } from '../../../src/infra/clock/testing/fake-clock';
import { appTestEnv } from '../../support/app-env';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { createFixtures, type Fixtures } from '../../support/fixtures';
import { bodyOf, errorOf } from '../../support/http';
import { createTestRedis, type TestRedis } from '../../support/redis';

const NOW = '2026-11-05T03:00:00.000Z';

/** ROADMAP C.4: what the public cinema page reads. */
describe('Public cinema pages (real Postgres + Redis)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let app: INestApplication<App>;
  let fixtures: Fixtures;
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
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all([db?.drop(), redis?.close()]);
  });

  /** A cinema with one room and one showtime of `movieId` tomorrow evening. */
  const cinemaWithShowtime = async (movieId: string, isSpecial = false) => {
    const cinema = await fixtures.cinema();
    const room = await fixtures.room(cinema.id);
    const showtime = await db.prisma.showtime.create({
      data: {
        movieId,
        roomId: room.id,
        startsAt: new Date('2026-11-06T12:30:00Z'),
        endsAt: new Date('2026-11-06T14:30:00Z'),
        isSpecial,
      },
    });
    return { cinema, showtime };
  };

  it('a cinema has a city, shown to customers', async () => {
    const cinema = await fixtures.cinema();
    const res = await request(app.getHttpServer()).get(`/cinemas/${cinema.id}`).expect(200);
    expect(bodyOf<{ city: string }>(res).city).toBe('TP. Hồ Chí Minh');
  });

  it('GET /movies?cinemaId= lists only movies showing at that cinema', async () => {
    const here = await fixtures.movie();
    const elsewhere = await fixtures.movie();
    const a = await cinemaWithShowtime(here.id);
    await cinemaWithShowtime(elsewhere.id);
    const res = await request(app.getHttpServer())
      .get('/movies')
      .query({ cinemaId: a.cinema.id })
      .expect(200);
    expect(bodyOf<Page<Movie>>(res).items.map((m) => m.id)).toEqual([here.id]);
  });

  it('special showtimes lists only special ones of that cinema', async () => {
    const movie = await fixtures.movie();
    const special = await cinemaWithShowtime(movie.id, true);
    const room = await fixtures.room(special.cinema.id);
    await db.prisma.showtime.create({
      data: {
        movieId: movie.id,
        roomId: room.id,
        startsAt: new Date('2026-11-06T16:00:00Z'),
        endsAt: new Date('2026-11-06T18:00:00Z'),
      },
    });
    const res = await request(app.getHttpServer())
      .get(`/cinemas/${special.cinema.id}/special-showtimes`)
      .expect(200);
    expect(bodyOf<CinemaSpecialShowtime[]>(res).map((s) => s.id)).toEqual([special.showtime.id]);
  });

  it('price rules: this cinema and chain-wide rules, not another cinema or expired ones', async () => {
    const mine = await fixtures.cinema();
    const other = await fixtures.cinema();
    const rule = (name: string, extra: object) =>
      db.prisma.priceRule.create({
        data: { name, price: 70_000, validFrom: new Date('2026-01-01'), ...extra },
      });
    await rule('chain', {});
    await rule('mine', { cinemaId: mine.id, priority: 1 });
    await rule('other', { cinemaId: other.id });
    await rule('expired', { validTo: new Date('2026-10-01'), priority: 5 });
    const res = await request(app.getHttpServer())
      .get(`/cinemas/${mine.id}/price-rules`)
      .expect(200);
    expect(bodyOf<PriceRule[]>(res).map((r) => r.name)).toEqual(['mine', 'chain']);
  });

  it('an unknown or INACTIVE cinema is 404', async () => {
    const hidden = await fixtures.cinema('INACTIVE');
    for (const path of ['special-showtimes', 'price-rules']) {
      const res = await request(app.getHttpServer())
        .get(`/cinemas/${hidden.id}/${path}`)
        .expect(404);
      expect(errorOf(res).code).toBe('CINEMA_NOT_FOUND');
    }
  });
});
