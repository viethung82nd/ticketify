import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type ApiError,
  type Booking,
  type CheckInProgress,
  type CheckInResponse,
  type ConcessionOrder,
  type DoorTicketHit,
  DayType,
  goodSeatTier,
  isGoodSeat,
  SeatType,
  type SeatIncident,
  type ShowtimeTicket,
  type PosCheckoutResult,
  type TicketPrint,
  Role,
  rowIndex,
  type StaffLookupHit,
  type StaffScope,
  type StaffShowtime,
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

/** The staff area frame (docs/product/staff.md M1): who gets in, and which rooms they see. */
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

  /**
   * A TICKET_CHECKER works in the rooms picked (`roomIds`). A POS_STAFF works at the whole cinema
   * of `roomIds[0]` (S14) and, unless `shift` is false, has its counter shift open there.
   */
  const newUser = async (role: Role, roomIds: string[] = [], { shift = true } = {}) => {
    if (role !== Role.POS_STAFF || roomIds.length === 0) {
      return db.prisma.user.create({
        data: {
          email: `s-${randomUUID()}@test.local`,
          passwordHash: 'x',
          fullName: 'Nhân viên',
          role,
          roomScopes: { create: roomIds.map((roomId) => ({ roomId })) },
        },
      });
    }
    const { cinemaId } = await db.prisma.room.findUniqueOrThrow({ where: { id: roomIds[0] } });
    return db.prisma.user.create({
      data: {
        email: `s-${randomUUID()}@test.local`,
        passwordHash: 'x',
        fullName: 'Nhân viên',
        role,
        cinemaStaff: { create: { cinemaId } },
        ...(shift ? { posShifts: { create: { cinemaId, openedAt: clock.now() } } } : {}),
      },
    });
  };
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

  it('the counter sees every room of its cinema, rooms added later too; the door its picks', async () => {
    const cinema = await fixtures.cinema();
    const [mine, sibling, other] = [
      await fixtures.room(cinema.id),
      await fixtures.room(cinema.id),
      await fixtures.room(),
    ];
    const [kept, cancelled, next, elsewhere] = [
      await showtimeIn(mine.id, 8),
      await showtimeIn(mine.id, 11, 'CANCELLED'),
      await showtimeIn(sibling.id, 8),
      await showtimeIn(other.id, 8),
    ];
    const seller = await newUser(Role.POS_STAFF, [mine.id]);
    // A room pick left over from before S14 narrows nothing for the counter.
    await db.prisma.staffRoomScope.create({ data: { userId: seller.id, roomId: mine.id } });
    const roomsOf = async (user: { id: string; role: Role }) =>
      bodyOf<StaffScope>(await get(user, '/staff/scope'))
        .rooms.map((room) => room.id)
        .sort();
    const showtimesOf = async (user: { id: string; role: Role }) =>
      bodyOf<StaffShowtime[]>(await get(user, '/staff/showtimes?date=2026-11-05')).map(
        (showtime) => showtime.id,
      );

    expect(await roomsOf(seller)).toEqual([mine.id, sibling.id].sort());
    expect(bodyOf<StaffScope>(await get(seller, '/staff/scope')).cinemas).toEqual([
      { id: cinema.id, name: cinema.name },
    ]);
    expect((await showtimesOf(seller)).sort()).toEqual([kept.id, next.id].sort());
    expect(await showtimesOf(seller)).not.toContain(cancelled.id);
    expect(await showtimesOf(seller)).not.toContain(elsewhere.id);

    const added = await fixtures.room(cinema.id);
    expect(await roomsOf(seller)).toEqual([mine.id, sibling.id, added.id].sort());

    const checker = await newUser(Role.TICKET_CHECKER, [mine.id]);
    await db.prisma.cinemaStaff.create({ data: { userId: checker.id, cinemaId: cinema.id } });
    expect(await roomsOf(checker)).toEqual([mine.id]);
    expect(await showtimesOf(checker)).toEqual([kept.id]);
    const door = `/staff/showtimes/${next.id}/tickets`;
    expect(errorOf(await get(checker, door)).code).toBe('ROOM_OUT_OF_SCOPE');

    const admin = await newUser(Role.ADMIN);
    expect(bodyOf<StaffScope>(await get(admin, '/staff/scope')).allRooms).toBe(true);
    expect(await showtimesOf(admin)).toEqual(expect.arrayContaining([kept.id, elsewhere.id]));
  });

  describe('point of sale (UC-S01)', () => {
    /** A showtime in a fresh room with seats A1..A{n}, all AVAILABLE at 90 000 đ. */
    const saleSetup = async (n = 6, hour = 9, cinemaId?: string) => {
      const room = await fixtures.room(cinemaId);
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
    it('sells in cash at the seat prices: change, tickets, CASH payment, no points', async () => {
      const { seats, showtime, seller } = await saleSetup();
      const [a1, a2] = [seats[0]!.id, seats[1]!.id];
      const held = await hold(seller, showtime.id, [a1, a2]);
      expect(held.status).toBe(201);
      const booking = bodyOf<Booking>(held);

      const body = { method: 'CASH', cashReceived: 200_000 };
      const paid = await call(seller, 'post', `/staff/pos/bookings/${booking.id}/checkout`, body);
      expect(paid.status).toBe(200);
      const result = bodyOf<PosCheckoutResult>(paid);
      expect(result.booking).toMatchObject({ status: 'CONFIRMED', discount: 0, total: 180_000 });
      expect(result).toMatchObject({ method: 'CASH', cashReceived: 200_000, change: 20_000 });
      expect(result.booking.seats.map((seat) => [seat.audience, seat.audienceDiscount])).toEqual([
        ['ADULT', 0],
        ['ADULT', 0],
      ]);

      const stored = await db.prisma.booking.findUniqueOrThrow({
        where: { id: booking.id },
        include: { payments: true, tickets: true },
      });
      expect(stored.channel).toBe('POS');
      expect(stored.payments).toMatchObject([
        { provider: 'CASH', status: 'SUCCESS', amount: 180_000 },
      ]);
      expect(stored.tickets).toHaveLength(2);
      expect(await db.prisma.loyaltyPointLedger.count({ where: { bookingId: booking.id } })).toBe(
        0,
      );

      // Pressed twice: same answer, nothing new.
      const again = await call(seller, 'post', `/staff/pos/bookings/${booking.id}/checkout`, body);
      expect(bodyOf<PosCheckoutResult>(again).change).toBe(20_000);
      expect(await db.prisma.payment.count({ where: { bookingId: booking.id } })).toBe(1);
    });

    it('refuses short cash, audiences sent by an old client, and another cinema', async () => {
      const { seats, showtime, seller } = await saleSetup();
      const seatIds = [seats[2]!.id, seats[3]!.id];
      const booking = bodyOf<Booking>(await hold(seller, showtime.id, seatIds));
      const checkout = (body: object) =>
        call(seller, 'post', `/staff/pos/bookings/${booking.id}/checkout`, body);

      const short = await checkout({ method: 'CASH', cashReceived: 100_000 });
      expect(errorOf(short)).toMatchObject({
        code: 'CASH_NOT_ENOUGH',
        details: { total: 180_000 },
      });
      // UC-S04 is gone: an audience or a verified flag is refused, it never lowers the price.
      const audiences = await checkout({
        seats: [{ seatId: seatIds[0], audience: 'CHILD_SENIOR', verified: true }],
        method: 'CARD_POS',
      });
      expect(errorOf(audiences).code).toBe('VALIDATION_FAILED');
      const card = await checkout({ method: 'CARD_POS' });
      expect(bodyOf<PosCheckoutResult>(card)).toMatchObject({ method: 'CARD_POS', change: null });
      expect(bodyOf<PosCheckoutResult>(card).booking).toMatchObject({
        discount: 0,
        total: 180_000,
      });

      const other = await saleSetup(2, 12, (await fixtures.cinema()).id);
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
        method: 'CARD_POS',
      });

      for (const q of [held.code, held.code.toLowerCase(), '0912 345 678']) {
        const res = await get(seller, `/staff/lookup?q=${encodeURIComponent(q)}`);
        const found = bodyOf<StaffLookupHit[]>(res);
        expect(found.map((booking) => booking.id)).toEqual([held.id]);
        // Masked by the API: the whole number never reaches the browser.
        expect(found[0]!.customerPhone).toBe('09•••••678');
        expect(JSON.stringify(res.body)).not.toContain('0912345678');
      }
      // Another cinema's counter finds nothing and prints nothing (another room of MAIN would).
      const elsewhere = await newUser(Role.POS_STAFF, [
        (await fixtures.room((await fixtures.cinema()).id)).id,
      ]);
      expect(
        bodyOf<StaffLookupHit[]>(await get(elsewhere, `/staff/lookup?q=${held.code}`)),
      ).toEqual([]);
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

  describe('one film at one time in two rooms (UC-S01)', () => {
    /** A rows×cols room of its own cinema, every seat on sale at 90 000 đ for a 14:00 showtime. */
    const roomWithShowtime = async (
      cinemaId: string,
      movieId: string,
      rows: number,
      cols: number,
    ) => {
      const room = await db.prisma.room.create({
        data: { cinemaId, name: `Phòng ${randomUUID().slice(0, 6)}`, rows, cols },
      });
      await db.prisma.seat.createMany({
        data: Array.from({ length: rows * cols }, (_, i) => ({
          roomId: room.id,
          row: String.fromCharCode(65 + Math.floor(i / cols)),
          number: (i % cols) + 1,
        })),
      });
      const seats = await db.prisma.seat.findMany({ where: { roomId: room.id } });
      const showtime = await fixtures.showtime({
        movieId,
        roomId: room.id,
        startsAt: '2026-11-05T07:00:00.000Z',
        endsAt: '2026-11-05T09:00:00.000Z',
      });
      await db.prisma.showtimeSeat.createMany({
        data: seats.map((seat) => ({ showtimeId: showtime.id, seatId: seat.id, price: 90_000 })),
      });
      return { room, seats, showtime };
    };

    it('lists both rooms with their good seats left, and each sale prints its own room', async () => {
      const cinema = await fixtures.cinema();
      const movie = await fixtures.movie();
      const roomy = await roomWithShowtime(cinema.id, movie.id, 4, 6);
      const front = await roomWithShowtime(cinema.id, movie.id, 8, 10);
      // The second room's middle is gone: only its front, back and sides are left.
      const good = (seats: typeof front.seats, room: { rows: number; cols: number }) =>
        seats.filter((seat) => isGoodSeat(rowIndex(seat.row), seat.number - 1, room));
      const middle = good(front.seats, front.room);
      await db.prisma.showtimeSeat.updateMany({
        where: { showtimeId: front.showtime.id, seatId: { in: middle.map((seat) => seat.id) } },
        data: { status: 'BLOCKED' },
      });
      const seller = await newUser(Role.POS_STAFF, [roomy.room.id]);

      const listed = bodyOf<StaffShowtime[]>(await get(seller, '/staff/showtimes?date=2026-11-05'));
      const of = (id: string) => listed.find((showtime) => showtime.id === id)!;
      // 4×6: rows B–C, seats 2–5 (8 seats); 8×10: rows C–F, seats 3–8 (24 seats).
      expect(of(roomy.showtime.id)).toMatchObject({
        room: { id: roomy.room.id },
        seatsLeft: 24,
        goodSeatCount: 8,
        goodSeatsLeft: 8,
      });
      expect(good(roomy.seats, roomy.room)).toHaveLength(8);
      expect(of(front.showtime.id)).toMatchObject({
        room: { id: front.room.id },
        // BLOCKED seats are not on sale: 80 − 24 left, though none of them is sold.
        seatsLeft: 56,
        soldCount: 0,
        goodSeatCount: 24,
        goodSeatsLeft: 0,
      });
      expect(middle).toHaveLength(24);
      expect(goodSeatTier(8, 8)).toBe('MANY');
      expect(goodSeatTier(0, 24)).toBe('FEW');

      for (const { room, seats, showtime } of [roomy, front]) {
        const seat = seats.find((s) => s.row === 'A' && s.number === 1)!;
        const held = bodyOf<Booking>(
          await call(seller, 'post', '/staff/pos/bookings', {
            showtimeId: showtime.id,
            seatIds: [seat.id],
          }),
        );
        const paid = await call(seller, 'post', `/staff/pos/bookings/${held.id}/checkout`, {
          method: 'CARD_POS',
        });
        expect(bodyOf<PosCheckoutResult>(paid).booking.room).toEqual({
          id: room.id,
          name: room.name,
        });
        const sheet = bodyOf<TicketPrint>(await get(seller, `/staff/bookings/${held.id}/print`));
        expect(sheet.booking.room.id).toBe(room.id);
        expect(sheet.tickets).toHaveLength(1);
      }
    });

    it('a ticket sold with an audience discount before keeps the amount paid when reprinted', async () => {
      const { seats, showtime } = await roomWithShowtime(
        (await fixtures.cinema()).id,
        (await fixtures.movie()).id,
        1,
        3,
      );
      const seller = await newUser(Role.POS_STAFF, [showtime.roomId]);
      const held = bodyOf<Booking>(
        await call(seller, 'post', '/staff/pos/bookings', {
          showtimeId: showtime.id,
          seatIds: [seats[0]!.id],
        }),
      );
      await call(seller, 'post', `/staff/pos/bookings/${held.id}/checkout`, {
        method: 'CASH',
        cashReceived: 90_000,
      });
      // As UC-S04 left it before 12/2026: STUDENT, 18 000 đ off, 72 000 đ paid.
      await db.prisma.bookingSeat.updateMany({
        where: { bookingId: held.id },
        data: { audience: 'STUDENT', audienceDiscount: 18_000 },
      });
      await db.prisma.booking.update({
        where: { id: held.id },
        data: { discount: 18_000, total: 72_000 },
      });
      await db.prisma.payment.updateMany({
        where: { bookingId: held.id },
        data: { amount: 72_000 },
      });

      const sheet = bodyOf<TicketPrint>(await get(seller, `/staff/bookings/${held.id}/print`));
      expect(sheet.booking).toMatchObject({ discount: 18_000, total: 72_000 });
      expect(sheet.booking.seats).toEqual([
        expect.objectContaining({ price: 90_000, audience: 'STUDENT', audienceDiscount: 18_000 }),
      ]);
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
