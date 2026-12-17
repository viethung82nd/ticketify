import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import {
  type AdminMovie,
  type AdminRoom,
  type Booking,
  type CreatedShowtime,
  DayType,
  type PriceRule,
  Role,
  SeatType,
  type ShowtimePreview,
  type ShowtimeSeatMap,
} from '@ticketify/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { FakeClock } from '../../../src/infra/clock/testing/fake-clock';
import { appTestEnv } from '../../support/app-env';
import { accessTokenFor } from '../../support/auth';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { createFixtures, type Fixtures } from '../../support/fixtures';
import { bodyOf, errorOf } from '../../support/http';
import { createTestRedis, type TestRedis } from '../../support/redis';

type Method = 'get' | 'post' | 'patch' | 'delete';

/** 17:00 Sunday 2026-11-01 in Vietnam. */
const NOW = '2026-11-01T10:00:00.000Z';
const vn = (date: string, time: string): string => `${date}T${time}:00+07:00`;

/** Table prices: what a seat costs when no rule matches. */
const TABLE: Record<SeatType, Record<DayType, number>> = {
  STANDARD: { WEEKDAY: 75_000, WEEKEND: 90_000, HOLIDAY: 110_000 },
  VIP: { WEEKDAY: 95_000, WEEKEND: 115_000, HOLIDAY: 135_000 },
  COUPLE: { WEEKDAY: 100_000, WEEKEND: 120_000, HOLIDAY: 145_000 },
};

describe('Price rules (UC-A06, real Postgres + Redis)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let fixtures: Fixtures;
  let app: INestApplication<App>;
  let adminToken: string;
  let userToken: string;
  let mainId: string;
  const clock = new FakeClock(NOW);

  beforeAll(async () => {
    [db, redis] = await Promise.all([createTestDatabase(), createTestRedis()]);
    Object.assign(process.env, appTestEnv({ databaseUrl: db.url, redisUrl: redis.url }));
    const { AppModule } = await import('../../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .compile();
    app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
    await app.listen(0, '127.0.0.1');
    fixtures = createFixtures(db.prisma);
    mainId = (await db.prisma.cinema.findUniqueOrThrow({ where: { code: 'MAIN' } })).id;
    [adminToken, userToken] = await Promise.all([
      accessTokenFor(app, db.prisma, Role.ADMIN),
      accessTokenFor(app, db.prisma, Role.USER),
    ]);
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all([db?.drop(), redis?.close()]);
  });

  beforeEach(async () => {
    clock.set(NOW);
    await db.prisma.priceRule.deleteMany();
    await db.prisma.seatPrice.deleteMany();
    await db.prisma.seatPrice.createMany({
      data: Object.values(SeatType).flatMap((seatType) =>
        Object.values(DayType).map((dayType) => ({
          seatType,
          dayType,
          price: TABLE[seatType][dayType],
        })),
      ),
    });
  });

  const http = () => request(app.getHttpServer());
  const as = (token: string, method: Method, path: string, body?: object) => {
    const req = http()[method](path).set('Authorization', `Bearer ${token}`);
    return body === undefined ? req : req.send(body);
  };
  const admin = (method: Method, path: string, body?: object) => as(adminToken, method, path, body);

  const rule = (overrides: Partial<PriceRule> = {}) => ({
    name: 'Luật thử',
    roomFormat: null,
    seatType: null,
    dayType: null,
    timeSlot: null,
    price: 150_000,
    priority: 0,
    validFrom: '2026-11-01',
    validTo: null,
    isActive: true,
    ...overrides,
  });

  async function createRule(overrides: Partial<PriceRule> = {}): Promise<PriceRule> {
    const res = await admin('post', '/admin/price-rules', rule(overrides));
    expect(res.status).toBe(201);
    return bodyOf<PriceRule>(res);
  }

  let roomCounter = 0;
  /** A 1 × 2 room: seat 1 STANDARD, seat 2 VIP. */
  async function createRoom(format = 'F2D', cinemaId = mainId): Promise<AdminRoom> {
    roomCounter += 1;
    const res = await admin('post', '/admin/rooms', {
      name: `Phòng giá ${roomCounter}`,
      rows: 1,
      cols: 2,
      format,
      cinemaId,
    });
    expect(res.status).toBe(201);
    const room = bodyOf<AdminRoom>(res);
    const vip = await admin('patch', `/admin/rooms/${room.id}/seats`, {
      changes: [{ seatId: room.seats[1]!.id, type: 'VIP' }],
    });
    expect(vip.status).toBe(200);
    return bodyOf<AdminRoom>(vip);
  }

  async function showtime(roomId: string, startsAt: string): Promise<CreatedShowtime> {
    const movie = await fixtures.movie();
    const res = await admin('post', '/admin/showtimes', { movieId: movie.id, roomId, startsAt });
    expect(res.status).toBe(201);
    return bodyOf<CreatedShowtime>(res);
  }
  const pricesOf = (created: CreatedShowtime) => created.seats.map((seat) => seat.price);

  it('is admin only', async () => {
    expect((await as(userToken, 'get', '/admin/price-rules')).status).toBe(403);
    expect((await as(userToken, 'post', '/admin/price-rules', rule())).status).toBe(403);
  });

  it('creates, lists, updates and deletes a rule', async () => {
    const created = await createRule({
      name: '  IMAX tối ',
      roomFormat: 'IMAX',
      timeSlot: 'PRIME',
    });
    expect(created).toMatchObject({ name: 'IMAX tối', roomFormat: 'IMAX', timeSlot: 'PRIME' });

    const list = bodyOf<PriceRule[]>(await admin('get', '/admin/price-rules'));
    expect(list.map((r) => r.id)).toEqual([created.id]);

    const updated = await admin('patch', `/admin/price-rules/${created.id}`, {
      price: 160_000,
      validTo: '2026-12-31',
    });
    expect(updated.status).toBe(200);
    expect(bodyOf<PriceRule>(updated)).toMatchObject({ price: 160_000, validTo: '2026-12-31' });

    expect((await admin('delete', `/admin/price-rules/${created.id}`)).status).toBe(204);
    expect((await admin('delete', `/admin/price-rules/${created.id}`)).status).toBe(404);
  });

  it('validates: 400 for a bad price or enum, 422 for an inverted date range', async () => {
    expect((await admin('post', '/admin/price-rules', rule({ price: 0 }))).status).toBe(400);
    const badEnum = await admin('post', '/admin/price-rules', { ...rule(), timeSlot: 'NOON' });
    expect(badEnum.status).toBe(400);
    const inverted = await admin(
      'post',
      '/admin/price-rules',
      rule({ validFrom: '2026-12-10', validTo: '2026-12-01' }),
    );
    expect(inverted.status).toBe(422);
    expect(errorOf(inverted).code).toBe('INVALID_DATE_RANGE');

    const saved = await createRule({ validTo: '2026-12-31' });
    const moved = await admin('patch', `/admin/price-rules/${saved.id}`, {
      validFrom: '2027-01-05',
    });
    expect(moved.status).toBe(422);
  });

  it('409 PRICE_RULE_CONFLICT when the same conditions and priority overlap in dates', async () => {
    await createRule({ seatType: 'VIP', validFrom: '2026-11-01', validTo: '2026-11-30' });

    const overlapping = await admin(
      'post',
      '/admin/price-rules',
      rule({ seatType: 'VIP', validFrom: '2026-11-30', validTo: null }),
    );
    expect(overlapping.status).toBe(409);
    expect(errorOf(overlapping).code).toBe('PRICE_RULE_CONFLICT');

    // A different priority, other dates, other conditions, or an inactive rule are all fine.
    await createRule({ seatType: 'VIP', priority: 1 });
    await createRule({ seatType: 'VIP', validFrom: '2026-12-01' });
    await createRule({ seatType: 'COUPLE' });
    await createRule({ seatType: 'VIP', isActive: false });

    // Re-activating the inactive one would tie again.
    const inactive = bodyOf<PriceRule[]>(await admin('get', '/admin/price-rules')).find(
      (r) => !r.isActive,
    )!;
    const reactivated = await admin('patch', `/admin/price-rules/${inactive.id}`, {
      isActive: true,
    });
    expect(reactivated.status).toBe(409);
  });

  it('concurrent creates of the same tie: exactly one wins, no 5xx', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        admin('post', '/admin/price-rules', rule({ dayType: 'WEEKEND' })),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, ...Array<number>(7).fill(409)]);
  });

  it('prices a new showtime by the winning rule; no match falls back to the table', async () => {
    const room = await createRoom('IMAX');
    // Monday 2026-11-02 19:00 = WEEKDAY, PRIME.
    const plain = await showtime(room.id, vn('2026-11-02', '10:00'));
    expect(pricesOf(plain)).toEqual([TABLE.STANDARD.WEEKDAY, TABLE.VIP.WEEKDAY]);

    await createRule({ name: 'IMAX', roomFormat: 'IMAX', price: 130_000 });
    await createRule({
      name: 'IMAX VIP giờ vàng',
      roomFormat: 'IMAX',
      seatType: 'VIP',
      timeSlot: 'PRIME',
      price: 200_000,
    });
    await createRule({ name: '2D', roomFormat: 'F2D', price: 50_000 });

    const prime = await showtime(room.id, vn('2026-11-02', '19:00'));
    // More specific wins at equal priority.
    expect(pricesOf(prime)).toEqual([130_000, 200_000]);

    // A higher priority beats a more specific rule.
    await createRule({ name: 'Khuyến mãi', priority: 5, price: 60_000, validTo: '2026-11-03' });
    const promo = await showtime(room.id, vn('2026-11-03', '19:00'));
    expect(pricesOf(promo)).toEqual([60_000, 60_000]);
    // …only while it is valid.
    const after = await showtime(room.id, vn('2026-11-04', '19:00'));
    expect(pricesOf(after)).toEqual([130_000, 200_000]);
  });

  it('rules for one cinema and one day of the week (ROADMAP C.3)', async () => {
    const other = (
      await db.prisma.cinema.create({
        data: { code: 'GIA-B', name: 'Rạp giá B', address: '2 Đường B', status: 'ACTIVE' },
      })
    ).id;
    const mainRoom = await createRoom('F2D');
    const otherRoom = await createRoom('F2D', other);

    const monday = await createRule({ name: 'Thứ Hai', dayOfWeek: 1, price: 45_000 });
    expect(monday).toMatchObject({ cinemaId: null, dayOfWeek: 1 });
    const local = await createRule({ name: 'Rạp B', cinemaId: other, price: 80_000 });

    // Same conditions at another cinema, or on another weekday, do not tie.
    await createRule({ name: 'Thứ Hai rạp B', dayOfWeek: 1, cinemaId: other, price: 40_000 });
    await createRule({ name: 'Thứ Ba', dayOfWeek: 2, price: 55_000 });
    const tie = await admin('post', '/admin/price-rules', rule({ cinemaId: other }));
    expect(tie.status).toBe(409);

    // 2026-11-02 is a Monday, 2026-11-04 a Wednesday.
    expect(pricesOf(await showtime(mainRoom.id, vn('2026-11-02', '19:00')))).toEqual([
      45_000, 45_000,
    ]);
    expect(pricesOf(await showtime(otherRoom.id, vn('2026-11-02', '19:00')))).toEqual([
      40_000, 40_000,
    ]);
    expect(pricesOf(await showtime(otherRoom.id, vn('2026-11-04', '19:00')))).toEqual([
      80_000, 80_000,
    ]);
    expect(pricesOf(await showtime(mainRoom.id, vn('2026-11-04', '19:00')))).toEqual([
      TABLE.STANDARD.WEEKDAY,
      TABLE.VIP.WEEKDAY,
    ]);

    // A partial update keeps both conditions; null clears one.
    const renamed = await admin('patch', `/admin/price-rules/${local.id}`, { name: 'Rạp B mới' });
    expect(bodyOf<PriceRule>(renamed)).toMatchObject({ cinemaId: other, dayOfWeek: null });
    const cleared = await admin('patch', `/admin/price-rules/${monday.id}`, { dayOfWeek: null });
    expect(bodyOf<PriceRule>(cleared).dayOfWeek).toBeNull();

    const unknown = await admin(
      'post',
      '/admin/price-rules',
      rule({ cinemaId: '00000000-0000-7000-8000-000000000bad' }),
    );
    expect(unknown.status).toBe(404);
    expect(errorOf(unknown).code).toBe('CINEMA_NOT_FOUND');
    const badDay = await admin('post', '/admin/price-rules', rule({ dayOfWeek: 7 }));
    expect(badDay.status).toBe(400);
  });

  it('members-only rules set the online price; the counter keeps the general one (C.3b)', async () => {
    const room = await createRoom('F2D');
    await createRule({ name: 'Thứ Tư', dayOfWeek: 3, price: 70_000 });
    await createRule({ name: 'Thứ Tư thành viên', dayOfWeek: 3, membersOnly: true, price: 45_000 });
    // Same conditions with and without members only do not tie; twice members only does.
    const tie = await admin(
      'post',
      '/admin/price-rules',
      rule({ dayOfWeek: 3, membersOnly: true }),
    );
    expect(tie.status).toBe(409);

    // 2026-11-04 is a Wednesday, 2026-11-05 a Thursday.
    const wednesday = await showtime(room.id, vn('2026-11-04', '19:00'));
    expect(wednesday.seats.map((s) => [s.price, s.memberPrice])).toEqual([
      [70_000, 45_000],
      [70_000, 45_000],
    ]);
    const thursday = await showtime(room.id, vn('2026-11-05', '19:00'));
    expect(thursday.seats.map((s) => s.memberPrice)).toEqual([null, null]);

    const preview = await admin(
      'get',
      `/admin/showtimes/preview?roomId=${room.id}&movieId=${(await fixtures.movie()).id}&startsAt=${encodeURIComponent(vn('2026-11-11', '19:00'))}`,
    );
    expect(bodyOf<ShowtimePreview>(preview).prices[0]).toMatchObject({
      price: 70_000,
      ruleName: 'Thứ Tư',
      memberPrice: 45_000,
      memberRuleName: 'Thứ Tư thành viên',
    });

    const map = bodyOf<ShowtimeSeatMap>(await http().get(`/showtimes/${wednesday.id}/seats`));
    expect(map.seats.map((s) => [s.price, s.memberPrice])).toEqual([
      [70_000, 45_000],
      [70_000, 45_000],
    ]);

    const [first, second] = wednesday.seats.map((s) => s.seatId) as [string, string];
    const online = await http()
      .post('/bookings')
      .set('Authorization', `Bearer ${userToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ showtimeId: wednesday.id, seatIds: [first] });
    expect(online.status).toBe(201);
    expect(bodyOf<Booking>(online).total).toBe(45_000);
    // The counter sells inside an open shift (UC-M08), an admin's too.
    const till = await db.prisma.counter.findFirstOrThrow({
      where: { cinemaId: wednesday.cinema.id, code: 'Q01' },
    });
    await admin('post', '/staff/pos-shifts', {
      cinemaId: wednesday.cinema.id,
      counterId: till.id,
      openingFloat: 0,
    });
    const counter = await admin('post', '/staff/pos/bookings', {
      showtimeId: wednesday.id,
      seatIds: [second],
    }).set('Idempotency-Key', randomUUID());
    expect(counter.status).toBe(201);
    expect(bodyOf<Booking>(counter).total).toBe(70_000);
  });

  it("a movie's surcharge is added to both prices and locked in (C.3c)", async () => {
    const room = await createRoom('F2D');
    await createRule({ name: 'Thứ Tư thành viên', dayOfWeek: 3, membersOnly: true, price: 45_000 });
    const movie = await fixtures.movie();
    const patched = await admin('patch', `/admin/movies/${movie.id}`, { ticketSurcharge: 5_000 });
    expect(patched.status).toBe(200);
    expect(bodyOf<AdminMovie>(patched).ticketSurcharge).toBe(5_000);
    const tooMuch = await admin('patch', `/admin/movies/${movie.id}`, { ticketSurcharge: -1 });
    expect(tooMuch.status).toBe(400);

    const startsAt = vn('2026-11-04', '19:00'); // a Wednesday
    const preview = bodyOf<ShowtimePreview>(
      await admin(
        'get',
        `/admin/showtimes/preview?roomId=${room.id}&movieId=${movie.id}&startsAt=${encodeURIComponent(startsAt)}`,
      ),
    );
    expect(preview.ticketSurcharge).toBe(5_000);
    expect(preview.prices[0]).toMatchObject({
      price: TABLE.STANDARD.WEEKDAY + 5_000,
      memberPrice: 50_000,
    });

    const created = await admin('post', '/admin/showtimes', {
      movieId: movie.id,
      roomId: room.id,
      startsAt,
    });
    expect(created.status).toBe(201);
    const seats = bodyOf<CreatedShowtime>(created).seats;
    expect(seats.map((seat) => [seat.price, seat.memberPrice])).toEqual([
      [TABLE.STANDARD.WEEKDAY + 5_000, 50_000],
      [TABLE.VIP.WEEKDAY + 5_000, 50_000],
    ]);

    // Changing the surcharge later does not reprice the showtime.
    await admin('patch', `/admin/movies/${movie.id}`, { ticketSurcharge: 0 });
    const stored = await db.prisma.showtimeSeat.findMany({
      where: { showtimeId: bodyOf<CreatedShowtime>(created).id },
      select: { price: true },
    });
    expect(stored.map((seat) => seat.price).sort()).toEqual(
      [TABLE.STANDARD.WEEKDAY + 5_000, TABLE.VIP.WEEKDAY + 5_000].sort(),
    );
  });

  it('a special showtime locks no member price and takes no voucher (C.3d)', async () => {
    const room = await createRoom('F2D');
    await createRule({ name: 'Thứ Tư thành viên', dayOfWeek: 3, membersOnly: true, price: 45_000 });
    const movie = await fixtures.movie();
    const startsAt = vn('2026-11-04', '19:00'); // a Wednesday

    const preview = bodyOf<ShowtimePreview>(
      await admin(
        'get',
        `/admin/showtimes/preview?roomId=${room.id}&movieId=${movie.id}&isSpecial=true&startsAt=${encodeURIComponent(startsAt)}`,
      ),
    );
    expect(preview.prices[0]).toMatchObject({
      price: TABLE.STANDARD.WEEKDAY,
      memberPrice: null,
      memberRuleName: null,
    });

    const res = await admin('post', '/admin/showtimes', {
      movieId: movie.id,
      roomId: room.id,
      startsAt,
      isSpecial: true,
    });
    expect(res.status).toBe(201);
    const special = bodyOf<CreatedShowtime>(res);
    expect(special.isSpecial).toBe(true);
    expect(special.seats.map((seat) => seat.memberPrice)).toEqual([null, null]);
    const map = bodyOf<ShowtimeSeatMap>(await http().get(`/showtimes/${special.id}/seats`));
    expect(map.showtime.isSpecial).toBe(true);

    const hold = (body: object) =>
      http()
        .post('/bookings')
        .set('Authorization', `Bearer ${userToken}`)
        .set('Idempotency-Key', randomUUID())
        .send({ showtimeId: special.id, seatIds: [special.seats[0]!.seatId], ...body });
    const withVoucher = await hold({ voucherCode: 'GIAM10' });
    expect(withVoucher.status).toBe(422);
    expect(errorOf(withVoucher).code).toBe('VOUCHER_NOT_FOR_SPECIAL_SHOWTIME');
    const plain = await hold({});
    expect(plain.status).toBe(201);
    expect(bodyOf<Booking>(plain).total).toBe(TABLE.STANDARD.WEEKDAY);
  });

  it('preview names the time slot and the rule behind each price', async () => {
    const room = await createRoom('F3D');
    const r = await createRule({
      name: '3D đêm',
      roomFormat: 'F3D',
      timeSlot: 'LATE_NIGHT',
      price: 70_000,
    });
    const res = await admin(
      'get',
      `/admin/showtimes/preview?roomId=${room.id}&movieId=${(await fixtures.movie()).id}&startsAt=${encodeURIComponent(vn('2026-11-02', '23:15'))}`,
    );
    expect(res.status).toBe(200);
    const preview = bodyOf<ShowtimePreview>(res);
    expect(preview.timeSlot).toBe('LATE_NIGHT');
    expect(preview.prices).toEqual([
      {
        seatType: 'STANDARD',
        price: 70_000,
        ruleId: r.id,
        ruleName: '3D đêm',
        memberPrice: null,
        memberRuleName: null,
      },
      {
        seatType: 'VIP',
        price: 70_000,
        ruleId: r.id,
        ruleName: '3D đêm',
        memberPrice: null,
        memberRuleName: null,
      },
    ]);
  });

  it('editing or deleting a rule never reprices an existing showtime', async () => {
    const room = await createRoom();
    const r = await createRule({ price: 99_000 });
    const before = await showtime(room.id, vn('2026-11-05', '10:00'));
    expect(pricesOf(before)).toEqual([99_000, 99_000]);

    await admin('patch', `/admin/price-rules/${r.id}`, { price: 300_000 });
    await admin('delete', `/admin/price-rules/${r.id}`);

    const rows = await db.prisma.showtimeSeat.findMany({
      where: { showtimeId: before.id },
      select: { price: true },
    });
    expect(rows.map((row) => row.price)).toEqual([99_000, 99_000]);
  });
});
