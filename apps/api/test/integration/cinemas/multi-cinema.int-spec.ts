import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type AdminBooking,
  type AdminCinema,
  type AdminCinemaDetail,
  type AdminRoom,
  type AdminRoomSummary,
  type AdminShowtime,
  type Booking,
  type CinemaReport,
  DayType,
  type Page,
  type PublicCinema,
  Role,
  SeatType,
  type ShowtimeListItem,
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

const NOW = '2026-11-05T03:00:00.000Z';
/** 19:30 in Vietnam on 2026-11-06, a weekday. */
const STARTS_AT = '2026-11-06T19:30:00+07:00';
const PRICE = 80_000;

/**
 * Multi-cinema (docs/product/multi-cinema.md): who may manage which cinema, and that no id of another
 * cinema — in the path, the query or the body — gets a manager into it.
 */
describe('Cinemas, managers and data isolation (real Postgres + Redis)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let app: INestApplication<App>;
  let fixtures: Fixtures;
  const clock = new FakeClock(NOW);
  let admin: string;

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
    await db.prisma.seatPrice.createMany({
      data: Object.values(SeatType).flatMap((seatType) =>
        Object.values(DayType).map((dayType) => ({ seatType, dayType, price: PRICE })),
      ),
    });
    admin = (await newUser(Role.ADMIN)).id;
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all([db?.drop(), redis?.close()]);
  });

  beforeEach(async () => {
    clock.set(NOW);
    await redis.client.flushdb();
  });

  // ─── Helpers ───

  const newUser = (role: Role = Role.USER) =>
    db.prisma.user.create({
      data: {
        email: `u-${randomUUID()}@test.local`,
        passwordHash: 'not-a-real-hash',
        fullName: 'Người dùng',
        role,
      },
    });

  /** The role is read now, like a token issued after the last role change. */
  const tokenFor = async (id: string) => {
    const user = await db.prisma.user.findUniqueOrThrow({ where: { id } });
    return app.get(AccessTokenIssuer).issue({ id, role: user.role }).token;
  };

  const as = async (
    actorId: string,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
    headers: Record<string, string> = {},
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${await tokenFor(actorId)}`)
      .set(headers);
    return body === undefined ? req : req.send(body);
  };

  const code = () => `T-${randomUUID().slice(0, 8).toUpperCase()}`;

  /** An ACTIVE cinema with a fresh manager, one 1×4 room and one movie showing there. */
  async function cinemaWithManager() {
    const manager = await newUser(Role.CINEMA_MANAGER);
    const created = await as(admin, 'post', '/admin/cinemas', {
      code: code(),
      name: `Rạp ${randomUUID().slice(0, 6)}`,
      address: '1 Đường Thử',
      managerId: manager.id,
    });
    expect(created.status).toBe(201);
    const cinema = bodyOf<AdminCinema>(created);
    const room = bodyOf<AdminRoom>(
      await as(manager.id, 'post', `/manager/cinemas/${cinema.id}/rooms`, {
        name: 'Phòng 1',
        rows: 1,
        cols: 4,
      }),
    );
    return { cinema, manager, room };
  }

  async function showtimeIn(managerId: string, cinemaId: string, roomId: string, at = STARTS_AT) {
    const movie = await fixtures.movie();
    await db.prisma.movie.update({ where: { id: movie.id }, data: { status: 'NOW_SHOWING' } });
    const res = await as(managerId, 'post', `/manager/cinemas/${cinemaId}/showtimes`, {
      movieId: movie.id,
      roomId,
      startsAt: at,
    });
    expect(res.status).toBe(201);
    return { movie, showtime: bodyOf<AdminShowtime>(res) };
  }

  // ─── Platform admin ───

  describe('platform admin', () => {
    it('creates a cinema ACTIVE with its manager, or INACTIVE without one', async () => {
      const manager = await newUser(Role.CINEMA_MANAGER);
      const withManager = await as(admin, 'post', '/admin/cinemas', {
        code: ' q1-hcm ',
        name: 'Ticketify Quận 1',
        address: '12 Lê Lợi',
        phone: '028 3822 0001',
        managerId: manager.id,
      });
      expect(withManager.status).toBe(201);
      expect(bodyOf<AdminCinema>(withManager)).toMatchObject({
        code: 'Q1-HCM',
        status: 'ACTIVE',
        manager: { userId: manager.id, unassignedAt: null },
        roomCount: 0,
      });

      const without = await as(admin, 'post', '/admin/cinemas', {
        code: code(),
        name: 'Chưa mở',
        address: 'Đâu đó',
      });
      expect(bodyOf<AdminCinema>(without)).toMatchObject({ status: 'INACTIVE', manager: null });

      const taken = await as(admin, 'post', '/admin/cinemas', {
        code: 'Q1-HCM',
        name: 'Trùng mã',
        address: 'x',
      });
      expect(taken.status).toBe(409);
      expect(errorOf(taken).code).toBe('CINEMA_CODE_TAKEN');
    });

    it('refuses a manager who is not an unlocked CINEMA_MANAGER', async () => {
      const customer = await newUser(Role.USER);
      const locked = await newUser(Role.CINEMA_MANAGER);
      await db.prisma.user.update({
        where: { id: locked.id },
        data: { lockedAt: new Date(NOW), lockedReason: 'nghỉ việc' },
      });
      for (const managerId of [customer.id, locked.id, admin]) {
        const res = await as(admin, 'post', '/admin/cinemas', {
          code: code(),
          name: 'x',
          address: 'x',
          managerId,
        });
        expect(res.status).toBe(422);
        expect(errorOf(res).code).toBe('NOT_A_CINEMA_MANAGER');
      }
    });

    it('activation needs a manager; an ACTIVE cinema keeps one; every change is audited', async () => {
      const created = await as(admin, 'post', '/admin/cinemas', {
        code: code(),
        name: 'Rạp mới',
        address: 'x',
      });
      const { id } = bodyOf<AdminCinema>(created);

      const early = await as(admin, 'patch', `/admin/cinemas/${id}/status`, { status: 'ACTIVE' });
      expect(early.status).toBe(409);
      expect(errorOf(early).code).toBe('CINEMA_HAS_NO_MANAGER');

      const first = await newUser(Role.CINEMA_MANAGER);
      const second = await newUser(Role.CINEMA_MANAGER);
      await as(admin, 'put', `/admin/cinemas/${id}/manager`, { userId: first.id });
      clock.advance({ seconds: 1 }); // one action per second: the audit log reads in order
      const active = await as(admin, 'patch', `/admin/cinemas/${id}/status`, { status: 'ACTIVE' });
      expect(bodyOf<AdminCinema>(active).status).toBe('ACTIVE');

      const removeActive = await as(admin, 'delete', `/admin/cinemas/${id}/manager`);
      expect(removeActive.status).toBe(409);
      expect(errorOf(removeActive).code).toBe('CINEMA_MANAGER_REQUIRED');

      // Replace: the first assignment is closed, not deleted.
      clock.advance({ seconds: 1 });
      const replaced = await as(admin, 'put', `/admin/cinemas/${id}/manager`, {
        userId: second.id,
      });
      expect(bodyOf<AdminCinema>(replaced).manager?.userId).toBe(second.id);
      const detail = bodyOf<AdminCinemaDetail>(await as(admin, 'get', `/admin/cinemas/${id}`));
      expect(detail.managerHistory.map((m) => [m.userId, m.unassignedAt === null])).toEqual([
        [second.id, true],
        [first.id, false],
      ]);

      clock.advance({ seconds: 1 });
      await as(admin, 'patch', `/admin/cinemas/${id}/status`, { status: 'INACTIVE' });
      clock.advance({ seconds: 1 });
      const removed = await as(admin, 'delete', `/admin/cinemas/${id}/manager`);
      expect(bodyOf<AdminCinema>(removed).manager).toBeNull();

      const audit = await db.prisma.auditLog.findMany({
        where: { entityId: id },
        orderBy: { createdAt: 'asc' },
        select: { action: true, actorId: true },
      });
      expect(audit.map((row) => row.action)).toEqual([
        'cinema.manager_assigned',
        'cinema.status_changed',
        'cinema.manager_assigned',
        'cinema.status_changed',
        'cinema.manager_removed',
      ]);
      expect(audit.every((row) => row.actorId === admin)).toBe(true);
    });

    it('the database allows one active manager per cinema, however it is written', async () => {
      const { cinema } = await cinemaWithManager();
      const other = await newUser(Role.CINEMA_MANAGER);
      await expect(
        db.prisma.cinemaManager.create({ data: { cinemaId: cinema.id, userId: other.id } }),
      ).rejects.toThrow(/cinema_managers_one_active|Unique constraint/);
    });

    it('only ADMIN reaches /admin/cinemas', async () => {
      const { manager } = await cinemaWithManager();
      for (const userId of [manager.id, (await newUser(Role.USER)).id]) {
        expect((await as(userId, 'get', '/admin/cinemas')).status).toBe(403);
        expect(
          (await as(userId, 'post', '/admin/cinemas', { code: code(), name: 'x', address: 'x' }))
            .status,
        ).toBe(403);
      }
    });

    it('POST /admin/rooms needs a cinemaId once there is more than one cinema', async () => {
      await cinemaWithManager();
      const res = await as(admin, 'post', '/admin/rooms', { name: 'Không rạp', rows: 1, cols: 1 });
      expect(res.status).toBe(422);
      expect(errorOf(res).code).toBe('CINEMA_REQUIRED');
    });
  });

  // ─── Manager isolation ───

  describe('cinema manager', () => {
    it('sees and runs only the cinemas they manage', async () => {
      const mine = await cinemaWithManager();
      const theirs = await cinemaWithManager();

      const list = bodyOf<AdminCinema[]>(await as(mine.manager.id, 'get', '/manager/cinemas'));
      expect(list.map((c) => c.id)).toEqual([mine.cinema.id]);

      // Another cinema's id answers like one that does not exist.
      for (const path of ['', '/rooms', '/showtimes', '/bookings', '/reports']) {
        const res = await as(mine.manager.id, 'get', `/manager/cinemas/${theirs.cinema.id}${path}`);
        expect(res.status).toBe(404);
        expect(errorOf(res).code).toBe('CINEMA_NOT_FOUND');
      }
      const missing = await as(mine.manager.id, 'get', `/manager/cinemas/${randomUUID()}`);
      expect(errorOf(missing).code).toBe('CINEMA_NOT_FOUND');
      expect((await as(mine.manager.id, 'get', '/manager/cinemas/not-a-uuid')).status).toBe(404);
    });

    it("cannot reach another cinema's room or showtime through their own cinema", async () => {
      const mine = await cinemaWithManager();
      const theirs = await cinemaWithManager();
      const { showtime } = await showtimeIn(theirs.manager.id, theirs.cinema.id, theirs.room.id);
      const base = `/manager/cinemas/${mine.cinema.id}`;

      const attempts = [
        await as(mine.manager.id, 'get', `${base}/rooms/${theirs.room.id}`),
        await as(mine.manager.id, 'patch', `${base}/rooms/${theirs.room.id}`, { name: 'Chiếm' }),
        await as(mine.manager.id, 'delete', `${base}/rooms/${theirs.room.id}`),
        await as(mine.manager.id, 'patch', `${base}/rooms/${theirs.room.id}/seats`, {
          changes: [{ seatId: randomUUID(), isActive: false }],
        }),
        await as(mine.manager.id, 'post', `${base}/showtimes/${showtime.id}/cancel`),
        await as(mine.manager.id, 'post', `${base}/showtimes`, {
          movieId: showtime.movie.id,
          roomId: theirs.room.id,
          startsAt: '2026-11-07T19:30:00+07:00',
        }),
      ];
      for (const res of attempts) expect(res.status).toBe(404);
      expect(attempts.map((res) => errorOf(res).code)).toEqual([
        'ROOM_NOT_FOUND',
        'ROOM_NOT_FOUND',
        'ROOM_NOT_FOUND',
        'ROOM_NOT_FOUND',
        'SHOWTIME_NOT_FOUND',
        'ROOM_NOT_FOUND',
      ]);
      // Nothing of theirs changed.
      expect(await db.prisma.room.findUnique({ where: { id: theirs.room.id } })).toMatchObject({
        name: 'Phòng 1',
      });
      expect(await db.prisma.showtime.findUnique({ where: { id: showtime.id } })).toMatchObject({
        status: 'SCHEDULED',
      });
    });

    it('a cinemaId in the body or query never moves the request to another cinema', async () => {
      const mine = await cinemaWithManager();
      const theirs = await cinemaWithManager();
      const { showtime } = await showtimeIn(theirs.manager.id, theirs.cinema.id, theirs.room.id);
      await fixtures.booking((await newUser()).id, showtime.id);

      const room = await as(mine.manager.id, 'post', `/manager/cinemas/${mine.cinema.id}/rooms`, {
        cinemaId: theirs.cinema.id,
        name: 'Phòng 2',
        rows: 1,
        cols: 1,
      });
      expect(bodyOf<AdminRoom>(room).cinema.id).toBe(mine.cinema.id);

      const bookings = await as(
        mine.manager.id,
        'get',
        `/manager/cinemas/${mine.cinema.id}/bookings?cinemaId=${theirs.cinema.id}`,
      );
      expect(bodyOf<Page<AdminBooking>>(bookings).total).toBe(0);
      const rooms = await as(
        mine.manager.id,
        'get',
        `/manager/cinemas/${mine.cinema.id}/rooms?cinemaId=${theirs.cinema.id}`,
      );
      expect(bodyOf<AdminRoomSummary[]>(rooms).every((r) => r.cinema.id === mine.cinema.id)).toBe(
        true,
      );
    });

    it('room names are unique within a cinema only', async () => {
      const mine = await cinemaWithManager();
      await cinemaWithManager(); // also has a "Phòng 1"
      const dup = await as(mine.manager.id, 'post', `/manager/cinemas/${mine.cinema.id}/rooms`, {
        name: 'Phòng 1',
        rows: 1,
        cols: 1,
      });
      expect(dup.status).toBe(409);
      expect(errorOf(dup).code).toBe('ROOM_NAME_TAKEN');
    });

    it('loses access as soon as they are replaced, and cannot lose the role while assigned', async () => {
      const { cinema, manager } = await cinemaWithManager();
      const next = await newUser(Role.CINEMA_MANAGER);
      const token = await tokenFor(manager.id);

      const demote = await as(admin, 'patch', `/admin/users/${manager.id}/role`, {
        role: Role.USER,
      });
      expect(demote.status).toBe(409);
      expect(errorOf(demote).code).toBe('USER_MANAGES_CINEMA');

      await as(admin, 'put', `/admin/cinemas/${cinema.id}/manager`, { userId: next.id });
      // The same (still valid) token: the assignment is checked on every request.
      const res = await request(app.getHttpServer())
        .get(`/manager/cinemas/${cinema.id}/rooms`)
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(404);
      expect((await as(next.id, 'get', `/manager/cinemas/${cinema.id}/rooms`)).status).toBe(200);
    });

    it('cannot reach admin endpoints or grant themselves anything', async () => {
      const { cinema, manager } = await cinemaWithManager();
      const theirs = await cinemaWithManager();
      const tries = [
        await as(manager.id, 'put', `/admin/cinemas/${theirs.cinema.id}/manager`, {
          userId: manager.id,
        }),
        await as(manager.id, 'patch', `/admin/cinemas/${cinema.id}/status`, { status: 'INACTIVE' }),
        await as(manager.id, 'patch', `/admin/users/${manager.id}/role`, { role: Role.ADMIN }),
        await as(manager.id, 'get', '/admin/rooms'),
        await as(manager.id, 'get', '/admin/bookings'),
      ];
      expect(tries.map((res) => res.status)).toEqual([403, 403, 403, 403, 403]);
    });

    it('customers and other staff are refused (403)', async () => {
      const { cinema } = await cinemaWithManager();
      for (const role of [Role.USER, Role.POS_STAFF, Role.TICKET_CHECKER, Role.STAFF]) {
        const user = await newUser(role);
        expect((await as(user.id, 'get', '/manager/cinemas')).status).toBe(403);
        expect((await as(user.id, 'get', `/manager/cinemas/${cinema.id}/rooms`)).status).toBe(403);
      }
    });

    it('an ADMIN may open any cinema through the manager routes', async () => {
      const { cinema } = await cinemaWithManager();
      const res = await as(admin, 'get', `/manager/cinemas/${cinema.id}/rooms`);
      expect(res.status).toBe(200);
      expect(bodyOf<AdminRoomSummary[]>(res)).toHaveLength(1);
    });
  });

  // ─── Customers ───

  describe('customers', () => {
    it('browse ACTIVE cinemas and filter showtimes by cinema; INACTIVE ones are hidden', async () => {
      const a = await cinemaWithManager();
      const b = await cinemaWithManager();
      const { movie } = await showtimeIn(a.manager.id, a.cinema.id, a.room.id);
      const inB = await as(b.manager.id, 'post', `/manager/cinemas/${b.cinema.id}/showtimes`, {
        movieId: movie.id,
        roomId: b.room.id,
        startsAt: STARTS_AT,
      });
      expect(inB.status).toBe(201);

      const all = await request(app.getHttpServer()).get(
        `/showtimes?movieId=${movie.id}&date=2026-11-06`,
      );
      expect(new Set(bodyOf<ShowtimeListItem[]>(all).map((s) => s.cinema.id))).toEqual(
        new Set([a.cinema.id, b.cinema.id]),
      );
      const onlyB = await request(app.getHttpServer()).get(
        `/showtimes?movieId=${movie.id}&date=2026-11-06&cinemaId=${b.cinema.id}`,
      );
      expect(bodyOf<ShowtimeListItem[]>(onlyB).map((s) => s.cinema.id)).toEqual([b.cinema.id]);

      await as(admin, 'patch', `/admin/cinemas/${b.cinema.id}/status`, { status: 'INACTIVE' });
      const cinemas = bodyOf<PublicCinema[]>(await request(app.getHttpServer()).get('/cinemas'));
      expect(cinemas.map((c) => c.id)).toContain(a.cinema.id);
      expect(cinemas.map((c) => c.id)).not.toContain(b.cinema.id);
      expect((await request(app.getHttpServer()).get(`/cinemas/${b.cinema.id}`)).status).toBe(404);
      const after = await request(app.getHttpServer()).get(
        `/showtimes?movieId=${movie.id}&date=2026-11-06`,
      );
      expect(bodyOf<ShowtimeListItem[]>(after).map((s) => s.cinema.id)).toEqual([a.cinema.id]);
      const dates = await request(app.getHttpServer()).get(
        `/showtimes/dates?movieId=${movie.id}&cinemaId=${b.cinema.id}`,
      );
      expect(bodyOf<{ dates: string[] }>(dates).dates).toEqual([]);
    });

    it('book at the cinema of the showtime; an INACTIVE cinema takes no new hold', async () => {
      const a = await cinemaWithManager();
      const b = await cinemaWithManager();
      const inA = await showtimeIn(a.manager.id, a.cinema.id, a.room.id);
      const inB = await showtimeIn(b.manager.id, b.cinema.id, b.room.id);
      const customer = await newUser();
      const seatOf = async (roomId: string) =>
        (await db.prisma.seat.findFirstOrThrow({ where: { roomId }, orderBy: { number: 'asc' } }))
          .id;

      const hold = async (showtimeId: string, roomId: string, extra: object = {}) =>
        as(
          customer.id,
          'post',
          '/bookings',
          { showtimeId, seatIds: [await seatOf(roomId)], ...extra },
          { 'Idempotency-Key': randomUUID() },
        );

      const booked = await hold(inA.showtime.id, a.room.id);
      expect(booked.status).toBe(201);
      expect(bodyOf<Booking>(booked).cinema).toMatchObject({
        id: a.cinema.id,
        address: '1 Đường Thử',
      });

      // A cinemaId the client sends is not part of the request at all.
      const smuggled = await hold(inB.showtime.id, b.room.id, { cinemaId: a.cinema.id });
      expect(smuggled.status).toBe(400);

      await as(admin, 'patch', `/admin/cinemas/${b.cinema.id}/status`, { status: 'INACTIVE' });
      const closed = await hold(inB.showtime.id, b.room.id);
      expect(closed.status).toBe(422);
      expect(errorOf(closed).code).toBe('CINEMA_INACTIVE');

      // Each manager sees only their own cinema's booking.
      const aBookings = await as(a.manager.id, 'get', `/manager/cinemas/${a.cinema.id}/bookings`);
      expect(bodyOf<Page<AdminBooking>>(aBookings).items.map((x) => x.id)).toEqual([
        bodyOf<Booking>(booked).id,
      ]);
      const bBookings = await as(b.manager.id, 'get', `/manager/cinemas/${b.cinema.id}/bookings`);
      expect(bodyOf<Page<AdminBooking>>(bBookings).total).toBe(0);
    });
  });

  // ─── Report ───

  describe('cinema report', () => {
    it('counts only this cinema, and only successful payments of confirmed bookings', async () => {
      const mine = await cinemaWithManager();
      const theirs = await cinemaWithManager();
      const { showtime } = await showtimeIn(mine.manager.id, mine.cinema.id, mine.room.id);
      const other = await showtimeIn(theirs.manager.id, theirs.cinema.id, theirs.room.id);
      const seats = await db.prisma.showtimeSeat.findMany({
        where: { showtimeId: showtime.id },
        orderBy: { seatId: 'asc' },
      });

      const payment = (bookingId: string, status: string, amount = 90_000) =>
        db.prisma.payment.create({
          data: {
            bookingId,
            txnRef: randomUUID().replaceAll('-', ''),
            amount,
            status: status as never,
          },
        });
      // Confirmed and paid: counted, its seat SOLD. A second (refund-required) payment is not.
      const paid = await fixtures.booking((await newUser()).id, showtime.id);
      await db.prisma.booking.update({ where: { id: paid.id }, data: { status: 'CONFIRMED' } });
      await payment(paid.id, 'SUCCESS');
      await payment(paid.id, 'REFUND_REQUIRED');
      await db.prisma.showtimeSeat.update({
        where: { showtimeId_seatId: { showtimeId: showtime.id, seatId: seats[0]!.seatId } },
        data: { status: 'SOLD', bookingId: paid.id },
      });
      // Pending with a failed and a pending attempt: a booking, no revenue.
      const pending = await fixtures.booking((await newUser()).id, showtime.id);
      await payment(pending.id, 'FAILED');
      await payment(pending.id, 'PENDING');
      // Another cinema's paid booking never shows up.
      const elsewhere = await fixtures.booking((await newUser()).id, other.showtime.id);
      await db.prisma.booking.update({
        where: { id: elsewhere.id },
        data: { status: 'CONFIRMED' },
      });
      await payment(elsewhere.id, 'SUCCESS', 500_000);

      const res = await as(
        mine.manager.id,
        'get',
        `/manager/cinemas/${mine.cinema.id}/reports?from=2026-11-06&to=2026-11-06`,
      );
      expect(bodyOf<CinemaReport>(res)).toEqual({
        from: '2026-11-06',
        to: '2026-11-06',
        totalBookings: 2,
        confirmedBookings: 1,
        revenue: 90_000,
        showtimeCount: 1,
        soldSeats: 1,
        sellableSeats: 4,
        occupancyRate: 0.25,
      });

      const empty = await as(
        mine.manager.id,
        'get',
        `/manager/cinemas/${mine.cinema.id}/reports?from=2026-10-01&to=2026-10-02`,
      );
      expect(bodyOf<CinemaReport>(empty)).toMatchObject({
        totalBookings: 0,
        revenue: 0,
        showtimeCount: 0,
        occupancyRate: null,
      });
      const backwards = await as(
        mine.manager.id,
        'get',
        `/manager/cinemas/${mine.cinema.id}/reports?from=2026-11-06&to=2026-11-01`,
      );
      expect(backwards.status).toBe(400);
    });
  });

  // ─── Database ───

  it('a room with showtimes cannot move to another cinema (trigger rooms_cinema_fixed)', async () => {
    const mine = await cinemaWithManager();
    const theirs = await cinemaWithManager();
    await showtimeIn(mine.manager.id, mine.cinema.id, mine.room.id);
    await expect(
      db.prisma.room.update({ where: { id: mine.room.id }, data: { cinemaId: theirs.cinema.id } }),
    ).rejects.toThrow(/rooms_cinema_fixed|cannot move/);

    // A room that never had a showtime may still be put right.
    const spare = await fixtures.room(mine.cinema.id);
    await expect(
      db.prisma.room.update({ where: { id: spare.id }, data: { cinemaId: theirs.cinema.id } }),
    ).resolves.toMatchObject({ cinemaId: theirs.cinema.id });
  });
});
