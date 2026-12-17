import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type AdminCinema,
  type AdminRoom,
  type CreatedShowtime,
  DayType,
  Role,
  SeatType,
} from '@ticketify/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { FakeClock } from '../../../src/infra/clock/testing/fake-clock';
import { PasswordHasher } from '../../../src/modules/auth/password/password-hasher';
import { AccessTokenIssuer } from '../../../src/modules/auth/tokens/access-token.issuer';
import { appTestEnv } from '../../support/app-env';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { bodyOf } from '../../support/http';
import { createTestRedis, type TestRedis } from '../../support/redis';

export const NOW = '2026-12-01T03:00:00.000Z';
export const PRICE = 80_000;
export const PIN = '482913';

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

/**
 * Boots the whole API on a fresh test database (UC-M01–M12 suites) with a fake clock, and gives
 * the helpers every cinema-operations suite needs: users with a role and a fresh token, a cinema
 * with its manager, staff of a cinema, showtimes created through the manager API, and sales.
 */
export function cinemaOpsHarness(options: { env?: () => Promise<Record<string, string>> } = {}) {
  const ctx = {} as {
    db: TestDatabase;
    redis: TestRedis;
    app: INestApplication<App>;
    admin: string;
  };
  const clock = new FakeClock(NOW);

  beforeAll(async () => {
    [ctx.db, ctx.redis] = await Promise.all([createTestDatabase(), createTestRedis()]);
    const extra = (await options.env?.()) ?? {};
    Object.assign(
      process.env,
      appTestEnv({ databaseUrl: ctx.db.url, redisUrl: ctx.redis.url }, extra),
    );
    const { AppModule } = await import('../../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .compile();
    ctx.app = moduleRef.createNestApplication<INestApplication<App>>({
      logger: false,
      rawBody: true,
    });
    await ctx.app.init();
    await ctx.db.prisma.seatPrice.createMany({
      data: Object.values(SeatType).flatMap((seatType) =>
        Object.values(DayType).map((dayType) => ({ seatType, dayType, price: PRICE })),
      ),
    });
    ctx.admin = (await newUser(Role.ADMIN)).id;
  });

  afterAll(async () => {
    await ctx.app?.close();
    await Promise.all([ctx.db?.drop(), ctx.redis?.close()]);
  });

  beforeEach(async () => {
    clock.set(NOW);
    await ctx.redis.client.flushdb();
  });

  const unique = () => randomUUID().slice(0, 8);

  async function newUser(role: Role = Role.USER, password = 'not-a-real-hash') {
    const passwordHash =
      password === 'not-a-real-hash' ? password : await ctx.app.get(PasswordHasher).hash(password);
    return ctx.db.prisma.user.create({
      data: {
        email: `u-${randomUUID()}@test.local`,
        passwordHash,
        fullName: `Người ${role}`,
        role,
      },
    });
  }

  /** The role is read now, like a token issued after the last role change. */
  async function tokenFor(id: string) {
    const user = await ctx.db.prisma.user.findUniqueOrThrow({ where: { id } });
    return ctx.app.get(AccessTokenIssuer).issue({ id, role: user.role }).token;
  }

  async function as(
    actorId: string,
    method: Method,
    path: string,
    body?: object,
    headers: Record<string, string> = {},
  ) {
    const req = request(ctx.app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${await tokenFor(actorId)}`)
      .set(headers);
    return body === undefined ? req : req.send(body);
  }

  /** A request with a token issued earlier (to test what happens to tokens already handed out). */
  function withToken(token: string, method: Method, path: string) {
    return request(ctx.app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
  }

  async function setPin(userId: string, pin = PIN) {
    await ctx.db.prisma.user.update({
      where: { id: userId },
      data: { managerPinHash: await ctx.app.get(PasswordHasher).hash(pin) },
    });
  }

  /** An ACTIVE cinema with a fresh manager (PIN set) and one room of `rows` × `cols`. */
  async function cinemaWithManager(layout: { rows?: number; cols?: number; format?: string } = {}) {
    const manager = await newUser(Role.CINEMA_MANAGER);
    await setPin(manager.id);
    const created = await as(ctx.admin, 'post', '/admin/cinemas', {
      code: `T-${unique().toUpperCase()}`,
      name: `Rạp ${unique()}`,
      address: '1 Đường Thử',
      managerId: manager.id,
    });
    if (created.status !== 201) throw new Error(`cinema: ${JSON.stringify(created.body)}`);
    const cinema = bodyOf<AdminCinema>(created);
    const room = await addRoom(manager.id, cinema.id, layout);
    return { cinema, manager, room };
  }

  async function addRoom(
    managerId: string,
    cinemaId: string,
    layout: { rows?: number; cols?: number; format?: string; name?: string } = {},
  ) {
    const res = await as(managerId, 'post', `/manager/cinemas/${cinemaId}/rooms`, {
      name: layout.name ?? `Phòng ${unique()}`,
      rows: layout.rows ?? 2,
      cols: layout.cols ?? 4,
      ...(layout.format ? { format: layout.format } : {}),
    });
    if (res.status !== 201) throw new Error(`room: ${JSON.stringify(res.body)}`);
    return bodyOf<AdminRoom>(res);
  }

  let tills = 0;

  /** `POST /staff/pos-shifts` for `staffId` at counter `code` (Q01, Q02 exist in every cinema). */
  async function openCounterTill(staffId: string, cinemaId: string, code = 'Q01') {
    const counter = await ctx.db.prisma.counter.findFirstOrThrow({ where: { cinemaId, code } });
    return as(staffId, 'post', '/staff/pos-shifts', {
      cinemaId,
      counterId: counter.id,
      openingFloat: 0,
    });
  }
  /**
   * A member of staff working for `cinemaId` (cinema_staff, MC-3). A POS_STAFF has their counter
   * shift open there (nothing sells without one, UC-M08) unless `shift` is false, at a counter of
   * its own (cash only moves through a till at a counter), so Q01 and Q02 stay free for the tests.
   */
  async function staffOf(cinemaId: string, role: Role = Role.POS_STAFF, { shift = true } = {}) {
    const user = await newUser(role);
    await ctx.db.prisma.cinemaStaff.create({ data: { userId: user.id, cinemaId } });
    if (role === Role.POS_STAFF && shift) {
      tills += 1;
      const counter = await ctx.db.prisma.counter.create({
        data: { cinemaId, code: `T${tills}`, name: `Quầy thử ${tills}` },
      });
      await ctx.db.prisma.posShift.create({
        data: {
          cinemaId,
          staffId: user.id,
          counterId: counter.id,
          openedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      });
    }
    return user;
  }

  /**
   * UC-M10: rosters `userId` at `cinemaId` for the default morning shift (Sáng 08:00–14:00) of
   * `date`, by default NOW's cinema day (NOW is 10:00 there), so a POS_STAFF may open a till.
   */
  async function rosterNow(cinemaId: string, userId: string, date = '2026-12-01') {
    const morning = await ctx.db.prisma.shiftTemplate.findFirstOrThrow({
      where: { cinemaId, name: 'Sáng' },
    });
    return ctx.db.prisma.staffShift.create({
      data: {
        cinemaId,
        userId,
        shiftId: morning.id,
        date: new Date(date),
        startAt: new Date(`${date}T01:00:00.000Z`),
        endAt: new Date(`${date}T07:00:00.000Z`),
      },
    });
  }

  async function movie(
    overrides: {
      duration?: number;
      releaseDate?: string;
      endDate?: string;
      scheduleOpen?: boolean;
    } = {},
  ) {
    return ctx.db.prisma.movie.create({
      data: {
        scheduleOpen: overrides.scheduleOpen ?? true,
        title: `Phim ${unique()}`,
        slug: `phim-${unique()}`,
        duration: overrides.duration ?? 100,
        ageRating: 'P',
        status: 'NOW_SHOWING',
        releaseDate: new Date(overrides.releaseDate ?? '2026-11-01'),
        ...(overrides.endDate ? { endDate: new Date(overrides.endDate) } : {}),
      },
    });
  }

  async function showtime(
    managerId: string,
    cinemaId: string,
    input: { movieId: string; roomId: string; startsAt: string; [key: string]: unknown },
  ) {
    const res = await as(managerId, 'post', `/manager/cinemas/${cinemaId}/showtimes`, input);
    if (res.status !== 201) throw new Error(`showtime: ${JSON.stringify(res.body)}`);
    return bodyOf<CreatedShowtime>(res);
  }

  /** Sells `seatIds` at the counter, paid in cash; returns the confirmed booking id. */
  async function posSale(staffId: string, showtimeId: string, seatIds: string[]) {
    const hold = await as(
      staffId,
      'post',
      '/staff/pos/bookings',
      { showtimeId, seatIds },
      { 'Idempotency-Key': randomUUID() },
    );
    if (hold.status !== 201) throw new Error(`pos hold: ${JSON.stringify(hold.body)}`);
    const bookingId = bodyOf<{ id: string }>(hold).id;
    const checkout = await as(staffId, 'post', `/staff/pos/bookings/${bookingId}/checkout`, {
      method: 'CASH',
      cashReceived: 10_000_000,
    });
    if (checkout.status !== 200 && checkout.status !== 201) {
      throw new Error(`pos checkout: ${JSON.stringify(checkout.body)}`);
    }
    return bookingId;
  }

  /**
   * A booking paid online (SePay) written straight to the tables, as the payment flow leaves it:
   * CONFIRMED, seats SOLD, one ticket per seat, one SUCCESS payment.
   */
  async function webPaidBooking(userId: string, showtimeId: string, seatIds: string[]) {
    const prisma = ctx.db.prisma;
    const seats = await prisma.showtimeSeat.findMany({
      where: { showtimeId, seatId: { in: seatIds } },
    });
    const total = seats.reduce((sum, seat) => sum + (seat.memberPrice ?? seat.price), 0);
    const now = new Date(NOW);
    const booking = await prisma.booking.create({
      data: {
        code: `BK${unique().toUpperCase()}`,
        userId,
        showtimeId,
        status: 'CONFIRMED',
        subtotal: total,
        total,
        expiresAt: now,
        holdUntil: now,
        confirmedAt: now,
        idempotencyKey: randomUUID(),
        requestHash: 'hash',
      },
    });
    for (const seat of seats) {
      await prisma.showtimeSeat.update({
        where: { showtimeId_seatId: { showtimeId, seatId: seat.seatId } },
        data: { status: 'SOLD', bookingId: booking.id, heldUntil: null },
      });
      await prisma.bookingSeat.create({
        data: {
          bookingId: booking.id,
          showtimeId,
          seatId: seat.seatId,
          price: seat.memberPrice ?? seat.price,
        },
      });
      await prisma.ticket.create({
        data: { bookingId: booking.id, showtimeId, seatId: seat.seatId, code: `TK${unique()}` },
      });
    }
    const payment = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        provider: 'SEPAY',
        txnRef: `TX${unique()}`,
        amount: total,
        status: 'SUCCESS',
        processedAt: now,
      },
    });
    return { booking, payment, total };
  }

  return {
    ctx,
    clock,
    newUser,
    tokenFor,
    as,
    withToken,
    setPin,
    cinemaWithManager,
    addRoom,
    staffOf,
    rosterNow,
    openCounterTill,
    movie,
    showtime,
    posSale,
    webPaidBooking,
  };
}
