import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type AdminShowtime,
  type ApiError,
  Audience,
  type Booking,
  type CheckInProgress,
  type CheckInResponse,
  type ConcessionOrder,
  type DoorTicketHit,
  DayType,
  SeatType,
  type SeatIncident,
  type ShowtimeTicket,
  type PosCheckoutResult,
  type TicketPrint,
  Role,
  type StaffScope,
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

// 12:20 in Hanoi on 05/11: showtimes below start later the same cinema day.
const NOW = '2026-11-05T05:20:00.000Z';

/** The staff area frame (docs/STAFF_PLAN.md M1): who gets in, and which rooms they see. */
describe('Staff area scope (real Postgres + Redis)', () => {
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

  beforeEach(() => clock.set(NOW));

  const newUser = (role: Role, roomIds: string[] = []) =>
    db.prisma.user.create({
      data: {
        email: `s-${randomUUID()}@test.local`,
        passwordHash: 'x',
        fullName: 'Nhân viên',
        role,
        roomScopes: { create: roomIds.map((roomId) => ({ roomId })) },
      },
    });
  type Actor = { id: string; role: Role };
  const call = (user: Actor, method: 'get' | 'post' | 'delete', path: string, body?: object) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${app.get(AccessTokenIssuer).issue(user).token}`)
      .set('Idempotency-Key', randomUUID());
    return body === undefined ? req : req.send(body);
  };
  const get = (user: Actor, path: string) => call(user, 'get', path);
  const showtimeIn = async (roomId: string, hour: number, status?: 'CANCELLED') => {
    const movie = await fixtures.movie();
    const startsAt = new Date(`2026-11-05T${String(hour).padStart(2, '0')}:00:00.000Z`);
    return fixtures.showtime({
      movieId: movie.id,
      roomId,
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 2 * 3_600_000).toISOString(),
      status,
    });
  };

  it('only roles of the staff area get in', async () => {
    for (const role of [Role.USER]) {
      expect((await get(await newUser(role), '/staff/scope')).status).toBe(403);
    }
    for (const role of [
      Role.ADMIN,
      Role.STAFF,
      Role.CINEMA_MANAGER,
      Role.POS_STAFF,
      Role.TICKET_CHECKER,
    ]) {
      expect((await get(await newUser(role), '/staff/scope')).status).toBe(200);
    }
  });

  it('a scoped role sees its rooms and their scheduled showtimes; ADMIN sees every room', async () => {
    const [mine, other] = [await fixtures.room(), await fixtures.room()];
    const [kept, cancelled, elsewhere] = [
      await showtimeIn(mine.id, 8),
      await showtimeIn(mine.id, 11, 'CANCELLED'),
      await showtimeIn(other.id, 8),
    ];
    const seller = await newUser(Role.POS_STAFF, [mine.id]);

    const scope = bodyOf<StaffScope>(await get(seller, '/staff/scope'));
    expect(scope).toEqual({
      allRooms: false,
      rooms: [{ id: mine.id, name: mine.name, cinemaId: mine.cinemaId }],
    });
    const ids = bodyOf<AdminShowtime[]>(await get(seller, '/staff/showtimes?date=2026-11-05')).map(
      (showtime) => showtime.id,
    );
    expect(ids).toEqual([kept.id]);
    expect(ids).not.toContain(cancelled.id);

    const admin = await newUser(Role.ADMIN);
    expect(bodyOf<StaffScope>(await get(admin, '/staff/scope')).allRooms).toBe(true);
    const all = bodyOf<AdminShowtime[]>(await get(admin, '/staff/showtimes?date=2026-11-05'));
    expect(all.map((showtime) => showtime.id)).toEqual(
      expect.arrayContaining([kept.id, elsewhere.id]),
    );
  });

  describe('point of sale (UC-S01, S04)', () => {
    /** A showtime in a fresh room with seats A1..A{n}, all AVAILABLE at 90 000 đ. */
    const saleSetup = async (n = 6, hour = 9) => {
      const room = await fixtures.room();
      const seats = [];
      for (let i = 1; i <= n; i += 1) seats.push(await fixtures.seat(room.id, i));
      const showtime = await showtimeIn(room.id, hour);
      await db.prisma.showtimeSeat.createMany({
        data: seats.map((seat) => ({ showtimeId: showtime.id, seatId: seat.id, price: 90_000 })),
      });
      const seller = await newUser(Role.POS_STAFF, [room.id]);
      return { room, seats, showtime, seller };
    };
    const hold = (seller: Actor, showtimeId: string, seatIds: string[]) =>
      call(seller, 'post', '/staff/pos/bookings', { showtimeId, seatIds });
    const adults = (seatIds: string[]) =>
      seatIds.map((seatId) => ({ seatId, audience: Audience.ADULT, verified: false }));

    it('sells in cash with a student discount: change, tickets, CASH payment, no points', async () => {
      const { seats, showtime, seller } = await saleSetup();
      const [a1, a2] = [seats[0]!.id, seats[1]!.id];
      const held = await hold(seller, showtime.id, [a1, a2]);
      expect(held.status).toBe(201);
      const booking = bodyOf<Booking>(held);

      const body = {
        seats: [
          { seatId: a1, audience: Audience.ADULT, verified: false },
          { seatId: a2, audience: Audience.STUDENT, verified: true },
        ],
        method: 'CASH',
        cashReceived: 200_000,
      };
      const paid = await call(seller, 'post', `/staff/pos/bookings/${booking.id}/checkout`, body);
      expect(paid.status).toBe(200);
      const result = bodyOf<PosCheckoutResult>(paid);
      // 90 000 + 90 000 − 18 000 (20 % off the student seat).
      expect(result.booking).toMatchObject({
        status: 'CONFIRMED',
        discount: 18_000,
        total: 162_000,
      });
      expect(result).toMatchObject({ method: 'CASH', cashReceived: 200_000, change: 38_000 });
      expect(result.booking.seats.map((seat) => seat.audience).sort()).toEqual([
        'ADULT',
        'STUDENT',
      ]);

      const stored = await db.prisma.booking.findUniqueOrThrow({
        where: { id: booking.id },
        include: { payments: true, tickets: true },
      });
      expect(stored.channel).toBe('POS');
      expect(stored.payments).toMatchObject([
        { provider: 'CASH', status: 'SUCCESS', amount: 162_000 },
      ]);
      expect(stored.tickets).toHaveLength(2);
      expect(await db.prisma.loyaltyPointLedger.count({ where: { bookingId: booking.id } })).toBe(
        0,
      );

      // Pressed twice: same answer, nothing new.
      const again = await call(seller, 'post', `/staff/pos/bookings/${booking.id}/checkout`, body);
      expect(bodyOf<PosCheckoutResult>(again).change).toBe(38_000);
      expect(await db.prisma.payment.count({ where: { bookingId: booking.id } })).toBe(1);
    });

    it('refuses short cash, an unchecked discount, and another room', async () => {
      const { seats, showtime, seller } = await saleSetup();
      const seatIds = [seats[2]!.id, seats[3]!.id];
      const booking = bodyOf<Booking>(await hold(seller, showtime.id, seatIds));
      const checkout = (body: object) =>
        call(seller, 'post', `/staff/pos/bookings/${booking.id}/checkout`, body);

      const short = await checkout({
        seats: adults(seatIds),
        method: 'CASH',
        cashReceived: 100_000,
      });
      expect(errorOf(short)).toMatchObject({
        code: 'CASH_NOT_ENOUGH',
        details: { total: 180_000 },
      });
      const unchecked = await checkout({
        seats: [
          { seatId: seatIds[0], audience: Audience.CHILD_SENIOR, verified: false },
          adults(seatIds)[1],
        ],
        method: 'CARD_POS',
      });
      expect(errorOf(unchecked).code).toBe('AUDIENCE_NOT_VERIFIED');
      const card = await checkout({ seats: adults(seatIds), method: 'CARD_POS' });
      expect(bodyOf<PosCheckoutResult>(card)).toMatchObject({ method: 'CARD_POS', change: null });

      const other = await saleSetup(2, 12);
      const outside = await hold(seller, other.showtime.id, [other.seats[0]!.id]);
      expect(outside.status).toBe(403);
      expect(errorOf(outside).code).toBe('ROOM_OUT_OF_SCOPE');
      const checker = await newUser(Role.TICKET_CHECKER);
      expect((await hold(checker, other.showtime.id, [other.seats[0]!.id])).status).toBe(403);
    });

    it('a single empty seat needs a reason, which goes to the audit log', async () => {
      const { seats, showtime, seller } = await saleSetup(4);
      // Selling A2 + A3 leaves A1 and A4 alone.
      const seatIds = [seats[1]!.id, seats[2]!.id];
      const booking = bodyOf<Booking>(await hold(seller, showtime.id, seatIds));
      const checkout = (extra: object) =>
        call(seller, 'post', `/staff/pos/bookings/${booking.id}/checkout`, {
          seats: adults(seatIds),
          method: 'CARD_POS',
          ...extra,
        });

      const refused = await checkout({});
      expect(errorOf(refused)).toMatchObject({
        code: 'ORPHAN_SEAT',
        details: { seatLabels: ['A1', 'A4'] },
      });
      expect((await checkout({ orphanOverrideReason: 'Khách đi hai người' })).status).toBe(200);
      expect(
        await db.prisma.auditLog.findMany({
          where: { entityId: booking.id },
          select: { action: true, note: true },
        }),
      ).toEqual([{ action: 'booking.orphan_seat_override', note: 'Khách đi hai người' }]);
    });

    it('the counter and an online customer racing for one seat: exactly one gets it', async () => {
      const { seats, showtime, seller } = await saleSetup(2);
      const customer = await newUser(Role.USER);
      const seatIds = [seats[0]!.id, seats[1]!.id];
      const [counter, online] = await Promise.all([
        hold(seller, showtime.id, seatIds),
        call(customer, 'post', '/bookings', { showtimeId: showtime.id, seatIds }),
      ]);
      const statuses = [counter.status, online.status].sort();
      expect(statuses).toEqual([201, 409]);
      const loser = counter.status === 409 ? counter : online;
      expect(['SEAT_LOCKED', 'SEAT_UNAVAILABLE']).toContain(bodyOf<ApiError>(loser).code);
    });

    it('dropping the cart releases the seats', async () => {
      const { seats, showtime, seller } = await saleSetup(2);
      const booking = bodyOf<Booking>(await hold(seller, showtime.id, [seats[0]!.id]));
      expect((await call(seller, 'delete', `/staff/pos/bookings/${booking.id}`)).status).toBe(204);
      const seat = await db.prisma.showtimeSeat.findUniqueOrThrow({
        where: { showtimeId_seatId: { showtimeId: showtime.id, seatId: seats[0]!.id } },
      });
      expect(seat.status).toBe('AVAILABLE');
    });
  });

  describe('snacks, look-up and printing (UC-S02, S03)', () => {
    /** Stock is per cinema (ROADMAP C.2): `stock` units at MAIN, none anywhere else. */
    const mainCinema = () => db.prisma.cinema.findUniqueOrThrow({ where: { code: 'MAIN' } });
    const comboWithStock = async (stock: number) => {
      const cinema = await mainCinema();
      const product = await db.prisma.product.create({
        data: {
          name: `Bắp ${randomUUID().slice(0, 6)}`,
          stocks: { create: [{ cinemaId: cinema.id, quantity: stock }] },
        },
      });
      return db.prisma.combo.create({
        data: {
          name: `Combo ${randomUUID().slice(0, 6)}`,
          price: 65_000,
          items: { create: [{ productId: product.id, quantity: 1 }] },
        },
        include: { items: true },
      });
    };
    const stockOf = async (comboId: string) =>
      (
        await db.prisma.productStock.findFirstOrThrow({
          where: { product: { comboItems: { some: { comboId } } } },
        })
      ).quantity;
    /** A counter seller working in one room of MAIN. */
    const mainSeller = async () => newUser(Role.POS_STAFF, [(await fixtures.room()).id]);

    it('sells snacks on their own, takes the stock, replays the same key', async () => {
      const seller = await mainSeller();
      const combo = await comboWithStock(5);
      const body = {
        cinemaId: (await mainCinema()).id,
        items: [{ comboId: combo.id, quantity: 2 }],
        method: 'CASH',
        cashReceived: 200_000,
      };
      const key = randomUUID();
      const sell = () =>
        request(app.getHttpServer())
          .post('/staff/pos/concessions')
          .set('Authorization', `Bearer ${app.get(AccessTokenIssuer).issue(seller).token}`)
          .set('Idempotency-Key', key)
          .send(body);

      const first = bodyOf<ConcessionOrder>(await sell());
      expect(first).toMatchObject({ total: 130_000, change: 70_000, cashierName: 'Nhân viên' });
      expect(await stockOf(combo.id)).toBe(3);
      expect(bodyOf<ConcessionOrder>(await sell()).id).toBe(first.id);
      expect(await stockOf(combo.id)).toBe(3);
    });

    it('two counters racing for the last unit: one sale, the other 409, stock never negative', async () => {
      const [a, b] = [await mainSeller(), await mainSeller()];
      const combo = await comboWithStock(1);
      const body = {
        cinemaId: (await mainCinema()).id,
        items: [{ comboId: combo.id, quantity: 1 }],
        method: 'CARD_POS',
      };
      const results = await Promise.all(
        [a, b].map((user) => call(user, 'post', '/staff/pos/concessions', body)),
      );
      expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
      expect(errorOf(results.find((res) => res.status === 409)!).code).toBe('COMBO_OUT_OF_STOCK');
      expect(await stockOf(combo.id)).toBe(0);
    });

    it('sells from the stock of a cinema the seller works in, never another one', async () => {
      const combo = await comboWithStock(5);
      const other = await db.prisma.cinema.create({
        data: {
          code: `T${randomUUID().slice(0, 6).toUpperCase()}`,
          name: 'Rạp khác',
          address: '1 Đường A',
        },
      });
      const seller = await newUser(Role.POS_STAFF, [(await fixtures.room(other.id)).id]);
      const body = (cinemaId: string) => ({
        cinemaId,
        items: [{ comboId: combo.id, quantity: 1 }],
        method: 'CARD_POS',
      });

      const notMine = await call(
        seller,
        'post',
        '/staff/pos/concessions',
        body((await mainCinema()).id),
      );
      expect(notMine.status).toBe(403);
      expect(errorOf(notMine).code).toBe('ROOM_OUT_OF_SCOPE');

      const closed = await call(seller, 'post', '/staff/pos/concessions', body(other.id));
      expect(closed.status).toBe(422);
      expect(errorOf(closed).code).toBe('CINEMA_INACTIVE');

      await db.prisma.cinema.update({ where: { id: other.id }, data: { status: 'ACTIVE' } });
      const empty = await call(seller, 'post', '/staff/pos/concessions', body(other.id));
      expect(empty.status).toBe(409);
      expect(errorOf(empty).code).toBe('COMBO_OUT_OF_STOCK');
      expect(await stockOf(combo.id)).toBe(5);
    });

    it('finds bookings by code or counter phone in its rooms, prints paid ones with QR and logs it', async () => {
      const room = await fixtures.room();
      const seat = await fixtures.seat(room.id, 1);
      const showtime = await showtimeIn(room.id, 15);
      await db.prisma.showtimeSeat.create({
        data: { showtimeId: showtime.id, seatId: seat.id, price: 90_000 },
      });
      const seller = await newUser(Role.POS_STAFF, [room.id]);
      const held = bodyOf<Booking>(
        await call(seller, 'post', '/staff/pos/bookings', {
          showtimeId: showtime.id,
          seatIds: [seat.id],
          customerPhone: '0912345678',
        }),
      );
      expect((await get(seller, `/staff/bookings/${held.id}/print`)).status).toBe(404);
      await call(seller, 'post', `/staff/pos/bookings/${held.id}/checkout`, {
        seats: [{ seatId: seat.id, audience: Audience.ADULT, verified: false }],
        method: 'CARD_POS',
      });

      for (const q of [held.code, held.code.toLowerCase(), '0912 345 678']) {
        const found = bodyOf<Booking[]>(
          await get(seller, `/staff/lookup?q=${encodeURIComponent(q)}`),
        );
        expect(found.map((booking) => booking.id)).toEqual([held.id]);
      }
      const elsewhere = await newUser(Role.POS_STAFF, [(await fixtures.room()).id]);
      expect(bodyOf<Booking[]>(await get(elsewhere, `/staff/lookup?q=${held.code}`))).toEqual([]);
      expect((await get(elsewhere, `/staff/bookings/${held.id}/print`)).status).toBe(403);

      const printed = bodyOf<TicketPrint>(await get(seller, `/staff/bookings/${held.id}/print`));
      expect(printed).toMatchObject({ paidWith: 'CARD_POS', cashierName: 'Nhân viên' });
      expect(printed.tickets).toHaveLength(1);
      expect(printed.tickets[0]!.qrImage).toMatch(/^data:image\/png;base64,/);
      expect(
        await db.prisma.auditLog.count({ where: { entityId: held.id, action: 'tickets.printed' } }),
      ).toBe(1);
    });
  });

  describe('check-in at the door (UC-S05)', () => {
    it('checks in a whole booking by its code, names who scanned, counts progress', async () => {
      const room = await fixtures.room();
      const seats = [await fixtures.seat(room.id, 1), await fixtures.seat(room.id, 2)];
      const showtime = await showtimeIn(room.id, 16);
      await db.prisma.showtimeSeat.createMany({
        data: seats.map((seat) => ({ showtimeId: showtime.id, seatId: seat.id, price: 90_000 })),
      });
      const seller = await newUser(Role.POS_STAFF, [room.id]);
      const booking = bodyOf<Booking>(
        await call(seller, 'post', '/staff/pos/bookings', {
          showtimeId: showtime.id,
          seatIds: seats.map((seat) => seat.id),
          customerPhone: '0901234567',
        }),
      );
      await call(seller, 'post', `/staff/pos/bookings/${booking.id}/checkout`, {
        seats: seats.map((seat) => ({
          seatId: seat.id,
          audience: Audience.ADULT,
          verified: false,
        })),
        method: 'CARD_POS',
      });
      const checker = await newUser(Role.TICKET_CHECKER, [room.id]);
      const progress = `/staff/showtimes/${showtime.id}/check-in`;
      const list = `/staff/showtimes/${showtime.id}/tickets`;
      const listed = bodyOf<ShowtimeTicket[]>(await get(checker, list));
      expect(listed).toEqual(
        seats.map((seat): unknown =>
          expect.objectContaining({
            seatLabel: `${seat.row}${seat.number}`,
            seatType: seat.type,
            status: 'ISSUED',
            checkedInAt: null,
            bookingCode: booking.code,
          }),
        ),
      );
      // The whole room comes down at once: no name, no phone in it.
      expect(listed[0]).not.toHaveProperty('customerPhone');
      expect(listed[0]).not.toHaveProperty('customerName');

      // Without the QR: only matches come back, masked. A counter sale has a phone, no name.
      const search = (q: string, who: Actor = checker) =>
        get(who, `${list}/search?q=${encodeURIComponent(q)}`);
      const byPhone = bodyOf<DoorTicketHit[]>(await search('567'));
      expect(byPhone).toHaveLength(2);
      expect(byPhone[0]).toMatchObject({
        seatLabel: 'A1',
        customerName: null,
        customerPhone: '09•••••567',
      });
      expect(bodyOf<DoorTicketHit[]>(await search('a02')).map((hit) => hit.seatLabel)).toEqual([
        'A2',
      ]);
      expect(bodyOf<DoorTicketHit[]>(await search(booking.code.toLowerCase()))).toHaveLength(2);
      expect(bodyOf<DoorTicketHit[]>(await search('999'))).toEqual([]);
      expect((await search('%')).status).toBe(400);
      expect(bodyOf<CheckInProgress>(await get(checker, progress))).toEqual({
        tickets: 2,
        checkedIn: 0,
      });

      const scan = (code: string) =>
        call(checker, 'post', '/tickets/check-in', { code, showtimeId: showtime.id });
      // Doors open 25 minutes before the 16:00 start: earlier, nothing goes in and nothing changes,
      // whether the booking code is typed (batch) or one ticket code with no showtime picked.
      clock.set('2026-11-05T15:34:59.999Z');
      const early = bodyOf<CheckInResponse>(await scan(booking.code));
      expect(early.batch?.map((one) => one.result)).toEqual(['TOO_EARLY', 'TOO_EARLY']);
      expect(early.ticket).toMatchObject({ bookingCode: booking.code, checkedInAt: null });
      const loose = bodyOf<CheckInResponse>(
        await call(checker, 'post', '/tickets/check-in', { code: listed[0]!.code }),
      );
      expect(loose.result).toBe('TOO_EARLY');
      expect(
        bodyOf<ShowtimeTicket[]>(await get(checker, list)).map((ticket) => ticket.status),
      ).toEqual(['ISSUED', 'ISSUED']);
      clock.set('2026-11-05T15:35:00.000Z');
      const first = bodyOf<CheckInResponse>(await scan(booking.code.toLowerCase()));
      expect(first.result).toBe('OK');
      expect(first.batch?.map((one) => one.result)).toEqual(['OK', 'OK']);
      expect(first.ticket?.checkedInByName).toBe('Nhân viên');
      expect(bodyOf<CheckInProgress>(await get(checker, progress))).toEqual({
        tickets: 2,
        checkedIn: 2,
      });

      const again = bodyOf<CheckInResponse>(await scan(booking.code));
      expect(again.result).toBe('ALREADY_USED');
      expect(again.batch?.map((one) => one.result)).toEqual(['ALREADY_USED', 'ALREADY_USED']);
      expect(again.ticket).toMatchObject({ checkedInByName: 'Nhân viên' });
      expect(again.ticket?.checkedInAt).toBe(first.ticket?.checkedInAt);
      expect(
        bodyOf<ShowtimeTicket[]>(await get(checker, list)).map((ticket) => ticket.status),
      ).toEqual(['CHECKED_IN', 'CHECKED_IN']);

      const elsewhere = await newUser(Role.TICKET_CHECKER, [(await fixtures.room()).id]);
      expect((await get(elsewhere, progress)).status).toBe(403);
      expect((await get(seller, progress)).status).toBe(403);
      expect((await get(elsewhere, list)).status).toBe(403);
      expect((await search('567', elsewhere)).status).toBe(403);
      expect((await search('567', seller)).status).toBe(403);
      expect((await get(seller, list)).status).toBe(403);
    });
  });

  describe('broken seats (UC-S06)', () => {
    const scene = async () => {
      const room = await fixtures.room();
      const seats = [await fixtures.seat(room.id, 1), await fixtures.seat(room.id, 2)];
      const showtime = await showtimeIn(room.id, 18);
      await db.prisma.showtimeSeat.createMany({
        data: seats.map((seat) => ({ showtimeId: showtime.id, seatId: seat.id, price: 90_000 })),
      });
      const checker = await newUser(Role.TICKET_CHECKER, [room.id]);
      return { room, seats, showtime, checker };
    };
    const statusOf = async (showtimeId: string, seatId: string) =>
      (
        await db.prisma.showtimeSeat.findUniqueOrThrow({
          where: { showtimeId_seatId: { showtimeId, seatId } },
        })
      ).status;

    it('blocks a free seat for one showtime, refuses a hold on it, and reopens it', async () => {
      const { room, seats, showtime, checker } = await scene();
      const body = {
        roomId: room.id,
        seatIds: [seats[0]!.id],
        showtimeId: showtime.id,
        reason: 'Ghế gãy',
      };
      expect(
        (await call(checker, 'post', '/staff/incidents', { ...body, reason: ' ' })).status,
      ).toBe(400);
      const opened = bodyOf<SeatIncident[]>(await call(checker, 'post', '/staff/incidents', body));
      expect(opened).toMatchObject([
        { seatLabel: 'A1', reason: 'Ghế gãy', openedByName: 'Nhân viên' },
      ]);
      expect(await statusOf(showtime.id, seats[0]!.id)).toBe('BLOCKED');

      const customer = await newUser(Role.USER);
      const hold = await call(customer, 'post', '/bookings', {
        showtimeId: showtime.id,
        seatIds: [seats[0]!.id],
      });
      expect(hold.status).toBe(409);

      expect(
        bodyOf<SeatIncident[]>(await get(checker, '/staff/incidents')).map((one) => one.id),
      ).toEqual([opened[0]!.id]);
      expect(
        (await call(checker, 'post', `/staff/incidents/${opened[0]!.id}/resolve`)).status,
      ).toBe(204);
      expect(await statusOf(showtime.id, seats[0]!.id)).toBe('AVAILABLE');
      expect(
        (await call(checker, 'post', `/staff/incidents/${opened[0]!.id}/resolve`)).status,
      ).toBe(404);
      expect(await db.prisma.auditLog.count({ where: { entityId: opened[0]!.id } })).toBe(2);
    });

    it('refuses the lot when a seat is held, and a block racing a hold never gives both', async () => {
      const { room, seats, showtime, checker } = await scene();
      const customer = await newUser(Role.USER);
      await call(customer, 'post', '/bookings', {
        showtimeId: showtime.id,
        seatIds: [seats[1]!.id],
      });
      const refused = await call(checker, 'post', '/staff/incidents', {
        roomId: room.id,
        seatIds: seats.map((seat) => seat.id),
        showtimeId: showtime.id,
        reason: 'Hỏng',
      });
      expect(refused.status).toBe(409);
      expect(errorOf(refused)).toMatchObject({
        code: 'SEAT_NOT_BLOCKABLE',
        details: { seatLabels: ['A2'] },
      });
      expect(await statusOf(showtime.id, seats[0]!.id)).toBe('AVAILABLE');

      const other = await newUser(Role.USER);
      const [block, hold] = await Promise.all([
        call(checker, 'post', '/staff/incidents', {
          roomId: room.id,
          seatIds: [seats[0]!.id],
          showtimeId: showtime.id,
          reason: 'Hỏng',
        }),
        call(other, 'post', '/bookings', { showtimeId: showtime.id, seatIds: [seats[0]!.id] }),
      ]);
      const won = [block.status === 201, hold.status === 201].filter(Boolean);
      expect(won).toHaveLength(1);
      expect(await statusOf(showtime.id, seats[0]!.id)).toBe(
        block.status === 201 ? 'BLOCKED' : 'HELD',
      );
    });

    it('a room-wide incident blocks showtimes to come, and new ones, until it is resolved', async () => {
      const { room, seats, showtime, checker } = await scene();
      const opened = bodyOf<SeatIncident[]>(
        await call(checker, 'post', '/staff/incidents', {
          roomId: room.id,
          seatIds: [seats[0]!.id],
          reason: 'Thay ghế',
        }),
      );
      expect(opened[0]!.showtimeId).toBeNull();
      expect(await statusOf(showtime.id, seats[0]!.id)).toBe('BLOCKED');

      await db.prisma.seatPrice.createMany({
        data: Object.values(SeatType).flatMap((seatType) =>
          Object.values(DayType).map((dayType) => ({ seatType, dayType, price: 90_000 })),
        ),
        skipDuplicates: true,
      });
      const admin = await newUser(Role.ADMIN);
      const created = await call(admin, 'post', '/admin/showtimes', {
        movieId: (await fixtures.movie()).id,
        roomId: room.id,
        startsAt: '2026-11-06T12:00:00.000Z',
      });
      expect(created.status).toBe(201);
      const later = bodyOf<{ id: string }>(created).id;
      expect(await statusOf(later, seats[0]!.id)).toBe('BLOCKED');
      expect(await statusOf(later, seats[1]!.id)).toBe('AVAILABLE');

      const pos = await newUser(Role.POS_STAFF, [room.id]);
      expect((await get(pos, '/staff/incidents')).status).toBe(403);

      await call(checker, 'post', `/staff/incidents/${opened[0]!.id}/resolve`);
      expect(await statusOf(showtime.id, seats[0]!.id)).toBe('AVAILABLE');
      expect(await statusOf(later, seats[0]!.id)).toBe('AVAILABLE');
    });
  });
});
