import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Role, SalesChannel } from '@ticketify/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppConfig } from '../../../src/config/app-config.service';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { FakeClock } from '../../../src/infra/clock/testing/fake-clock';
import { BookingService } from '../../../src/modules/bookings/booking.service';
import { appTestEnv } from '../../support/app-env';
import { accessTokenFor } from '../../support/auth';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { createFixtures, type Fixtures } from '../../support/fixtures';
import { errorOf } from '../../support/http';
import { createTestRedis, type TestRedis } from '../../support/redis';
import { SEPAY_TEST_ENV } from '../../support/sepay';

const NOW = '2026-11-05T03:00:00.000Z';

/** shown-cinema.ts: customers reach a demo cinema (`is_demo`) only with DEMO_MODE=true. */
describe('Demo cinemas and customers (real Postgres + Redis)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let app: INestApplication<App>;
  let moduleRef: TestingModule;
  let fixtures: Fixtures;
  let token: string;
  const clock = new FakeClock(NOW);

  beforeAll(async () => {
    [db, redis] = await Promise.all([createTestDatabase(), createTestRedis()]);
    Object.assign(
      process.env,
      appTestEnv({ databaseUrl: db.url, redisUrl: redis.url }, { ...SEPAY_TEST_ENV }),
    );
    fixtures = createFixtures(db.prisma);
    const { AppModule } = await import('../../../src/app.module.js');
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .compile();
    app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
    await app.init();
    token = await accessTokenFor(app, db.prisma, Role.USER);
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all([db?.drop(), redis?.close()]);
  });

  const withDemoMode = async <T>(fn: () => Promise<T>): Promise<T> => {
    const config = moduleRef.get(AppConfig);
    const original = config.get.bind(config);
    const spy = jest
      .spyOn(config, 'get')
      .mockImplementation((key: string) => (key === 'DEMO_MODE' ? true : original(key as never)));
    try {
      return await fn();
    } finally {
      spy.mockRestore();
    }
  };

  /** A cinema (demo or not) with a room of 4 seats and one showtime on sale tomorrow. */
  const showtimeAt = async (isDemo: boolean) => {
    const cinema = await fixtures.cinema();
    await db.prisma.cinema.update({ where: { id: cinema.id }, data: { isDemo } });
    const room = await fixtures.room(cinema.id);
    const seats = await Promise.all([1, 2, 3, 4].map((n) => fixtures.seat(room.id, n)));
    const movie = await fixtures.movie();
    const showtime = await fixtures.showtime({
      movieId: movie.id,
      roomId: room.id,
      startsAt: '2026-11-06T12:30:00Z',
      endsAt: '2026-11-06T14:30:00Z',
    });
    await db.prisma.showtimeSeat.createMany({
      data: seats.map((seat) => ({ showtimeId: showtime.id, seatId: seat.id, price: 90_000 })),
    });
    return { cinema, showtime, seatIds: seats.map((s) => s.id) };
  };

  const server = () => app.getHttpServer();
  const hold = (showtimeId: string, seatIds: string[]) =>
    request(server())
      .post('/bookings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send({ showtimeId, seatIds });
  const pay = (bookingId: string) =>
    request(server())
      .post('/payments/sepay')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookingId });

  it('without DEMO_MODE: cinema, seat map, hold and payment of a demo cinema are 404', async () => {
    const demo = await showtimeAt(true);
    expect((await request(server()).get(`/cinemas/${demo.cinema.id}`)).status).toBe(404);

    const seats = await request(server()).get(`/showtimes/${demo.showtime.id}/seats`);
    expect(errorOf(seats).code).toBe('SHOWTIME_NOT_FOUND');
    expect(seats.status).toBe(404);

    const held = await hold(demo.showtime.id, demo.seatIds.slice(0, 1));
    expect(held.status).toBe(404);
    expect(errorOf(held).code).toBe('SHOWTIME_NOT_FOUND');

    // A booking made while DEMO_MODE was on cannot be paid once it is off.
    const booking = await withDemoMode(async () => {
      const res = await hold(demo.showtime.id, demo.seatIds.slice(1, 2));
      expect(res.status).toBe(201);
      return res.body as { id: string };
    });
    const paid = await pay(booking.id);
    expect(paid.status).toBe(404);
    expect(errorOf(paid).code).toBe('BOOKING_NOT_FOUND');

    expect(
      await db.prisma.showtimeSeat.count({
        where: { showtimeId: demo.showtime.id, status: 'HELD' },
      }),
    ).toBe(1);
  });

  it('without DEMO_MODE a real cinema books as usual, and the counter of a demo one still sells', async () => {
    const real = await showtimeAt(false);
    await request(server()).get(`/showtimes/${real.showtime.id}/seats`).expect(200);
    const held = await hold(real.showtime.id, real.seatIds.slice(0, 1));
    expect(held.status).toBe(201);
    expect((await pay((held.body as { id: string }).id)).status).toBe(201);

    const demo = await showtimeAt(true);
    const staff = await fixtures.user();
    const counter = await moduleRef.get(BookingService).hold({
      userId: staff.id,
      showtimeId: demo.showtime.id,
      seatIds: demo.seatIds.slice(0, 1),
      comboItems: [],
      voucherCode: null,
      idempotencyKey: randomUUID(),
      channel: SalesChannel.POS,
    });
    expect(counter.created).toBe(true);
  });

  it('with DEMO_MODE a demo cinema books as usual', async () => {
    const demo = await showtimeAt(true);
    await withDemoMode(async () => {
      await request(server()).get(`/cinemas/${demo.cinema.id}`).expect(200);
      await request(server()).get(`/showtimes/${demo.showtime.id}/seats`).expect(200);
      const held = await hold(demo.showtime.id, demo.seatIds.slice(0, 2));
      expect(held.status).toBe(201);
      expect((await pay((held.body as { id: string }).id)).status).toBe(201);
    });
  });
});
