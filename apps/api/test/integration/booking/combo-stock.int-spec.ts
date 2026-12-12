import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  type AdminCombo,
  type AdminRoom,
  type Booking,
  type Combo,
  type CreatedShowtime,
  type CreatedVnpayPayment,
  DayType,
  type Product,
  Role,
  SeatType,
} from '@ticketify/shared';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { FakeClock } from '../../../src/infra/clock/testing/fake-clock';
import { AccessTokenIssuer } from '../../../src/modules/auth/tokens/access-token.issuer';
import { SWEEP_INTERVAL_MS } from '../../../src/modules/bookings/booking-expiry.processor';
import { BookingExpiryService } from '../../../src/modules/bookings/booking-expiry.service';
import { VnpayService } from '../../../src/modules/payment/vnpay/vnpay.service';
import { REALTIME_CHANNEL_KEY } from '../../../src/modules/realtime/realtime-redis';
import { appTestEnv } from '../../support/app-env';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { bodyOf, errorOf } from '../../support/http';
import { NO_PAYMENT_VIOLATIONS, paymentViolations } from '../../support/payment-invariants';
import { createTestRedis, type TestRedis } from '../../support/redis';
import { captureServerErrors, formatServerErrors } from '../../support/server-errors';

/** 17:00 Sunday 2026-11-01 in Vietnam. */
const NOW = '2026-11-01T10:00:00.000Z';
const HOLD_TTL_SECONDS = 600;
const PAYMENT_GRACE_SECONDS = 300;
const HOLD_MINUTES = (HOLD_TTL_SECONDS + PAYMENT_GRACE_SECONDS) / 60;
const SEAT_PRICE = 90_000;
/** Test-only merchant settings; never a real secret. */
const VNPAY_ENV = {
  VNPAY_TMN_CODE: 'TKFTEST1',
  VNPAY_HASH_SECRET: 'integration-test-vnpay-hash-secret',
  VNPAY_PAYMENT_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
  VNPAY_RETURN_URL: 'http://localhost:5173/payment/result',
} as const;

const vn = (date: string, time: string): string => `${date}T${time}:00+07:00`;
const instant = (value: string): Date => new FakeClock(value).now();

function tally(responses: readonly Response[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const res of responses) {
    const key = res.status === 201 ? '201' : `${res.status} ${errorOf(res).code}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/**
 * Combo stock (UC-A04): products, the units a combo uses, units taken at hold time and given
 * back exactly once on expiry or cancel, consumed on payment. Whatever happens, for every product
 * stock + RESERVED + CONSUMED units = what the admin put in.
 */
describe('Combo stock — products, holds racing for the last units, give-back (real Postgres + Redis)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let app: INestApplication<App>;
  let workerRef: TestingModule;
  let expiry: BookingExpiryService;
  let adminId: string;
  let movieId: string;
  /** The multi-cinema migration's cinema: rooms made without a cinema go there. */
  let mainId: string;
  const clock = new FakeClock(NOW);
  const vnpay = new VnpayService();
  const channelKey = `ticketify-test:${randomUUID()}`;
  let serverErrors: ReturnType<typeof captureServerErrors>;

  beforeAll(async () => {
    [db, redis] = await Promise.all([createTestDatabase(), createTestRedis()]);
    Object.assign(
      process.env,
      appTestEnv(
        { databaseUrl: db.url, redisUrl: redis.url },
        {
          HOLD_TTL_SECONDS: String(HOLD_TTL_SECONDS),
          PAYMENT_GRACE_SECONDS: String(PAYMENT_GRACE_SECONDS),
          BOOKING_RATE_LIMIT_MAX: '1000',
          PAYMENT_RATE_LIMIT_MAX: '100',
          ...VNPAY_ENV,
        },
      ),
    );
    const { AppModule } = await import('../../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .overrideProvider(REALTIME_CHANNEL_KEY)
      .useValue(channelKey)
      .compile();
    app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
    await app.init();
    adminId = (
      await db.prisma.user.create({
        data: {
          email: `admin-${randomUUID()}@test.local`,
          passwordHash: 'not-a-real-hash',
          fullName: 'Stock Admin',
          role: Role.ADMIN,
        },
      })
    ).id;
    mainId = (await db.prisma.cinema.findUniqueOrThrow({ where: { code: 'MAIN' } })).id;
    await db.prisma.seatPrice.createMany({
      data: Object.values(SeatType).flatMap((seatType) =>
        Object.values(DayType).map((dayType) => ({ seatType, dayType, price: SEAT_PRICE })),
      ),
    });
    movieId = (
      await db.prisma.movie.create({
        data: {
          scheduleOpen: true,
          title: 'Combo Stock Movie',
          slug: `combo-stock-movie-${randomUUID()}`,
          duration: 100,
          ageRating: 'P',
          releaseDate: instant('2026-10-01'),
        },
      })
    ).id;

    const { WorkerModule } = await import('../../../src/worker.module.js');
    workerRef = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .overrideProvider(SWEEP_INTERVAL_MS)
      .useValue(0)
      .overrideProvider(REALTIME_CHANNEL_KEY)
      .useValue(channelKey)
      .compile();
    expiry = workerRef.get(BookingExpiryService);
  });

  afterAll(async () => {
    await workerRef?.close();
    await app?.close();
    await Promise.all([db?.drop(), redis?.close()]);
  });

  beforeEach(() => {
    clock.set(NOW);
    serverErrors = captureServerErrors();
  });
  afterEach(async () => {
    serverErrors.restore();
    expect(formatServerErrors(serverErrors.errors)).toBe('');
    expect(await paymentViolations(db.prisma)).toEqual(NO_PAYMENT_VIOLATIONS);
  });

  // ─── Helpers ───

  const http = () => request(app.getHttpServer());
  const tokenOf = (id: string, role: Role = Role.USER) =>
    app.get(AccessTokenIssuer).issue({ id, role }).token;
  const asAdmin = (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) => {
    const req = http()
      [method](path)
      .set('Authorization', `Bearer ${tokenOf(adminId, Role.ADMIN)}`);
    return body === undefined ? req : req.send(body);
  };

  async function newUsers(count: number): Promise<string[]> {
    const emails = Array.from({ length: count }, () => `stock-${randomUUID()}@test.local`);
    await db.prisma.user.createMany({
      data: emails.map((email) => ({ email, passwordHash: 'not-a-real-hash', fullName: 'Stock' })),
    });
    const users = await db.prisma.user.findMany({
      where: { email: { in: emails } },
      select: { id: true },
    });
    return users.map((user) => user.id);
  }

  /** `/admin/products…` at MAIN: stock is per cinema (ROADMAP C.2). */
  const atMain = (path: string, cinemaId = mainId) => `${path}?cinemaId=${cinemaId}`;

  let counter = 0;
  /** Fresh `rows × 10` room with one upcoming showtime; `seats[i]` are its seat ids. */
  async function scene(rows = 1, cinemaId = mainId) {
    counter += 1;
    const roomRes = await asAdmin('post', '/admin/rooms', {
      name: `Phòng Kho ${counter}`,
      rows,
      cols: 10,
      cinemaId,
    });
    expect(roomRes.status).toBe(201);
    const room = bodyOf<AdminRoom>(roomRes);
    const showtimeRes = await asAdmin('post', '/admin/showtimes', {
      movieId,
      roomId: room.id,
      startsAt: vn('2026-11-02', '19:00'),
    });
    expect(showtimeRes.status).toBe(201);
    return { showtime: bodyOf<CreatedShowtime>(showtimeRes), seats: room.seats.map((s) => s.id) };
  }

  async function product(stockQuantity: number): Promise<Product> {
    counter += 1;
    const res = await asAdmin('post', atMain('/admin/products'), {
      name: `Bắp ${counter} ${randomUUID().slice(0, 6)}`,
      stockQuantity,
    });
    expect(res.status).toBe(201);
    return bodyOf<Product>(res);
  }

  async function combo(items: { productId: string; quantity: number }[]): Promise<AdminCombo> {
    counter += 1;
    const res = await asAdmin('post', '/admin/combos', {
      name: `Combo kho ${counter} ${randomUUID().slice(0, 6)}`,
      price: 50_000,
      items,
    });
    expect(res.status).toBe(201);
    return bodyOf<AdminCombo>(res);
  }

  const hold = (userId: string, body: object, key: string = randomUUID()) =>
    http()
      .post('/bookings')
      .set('Authorization', `Bearer ${tokenOf(userId)}`)
      .set('Idempotency-Key', key)
      .send(body);

  async function held(userId: string, body: object): Promise<Booking> {
    const res = await hold(userId, body);
    expect(res.status).toBe(201);
    return bodyOf<Booking>(res);
  }

  const stockOf = async (productId: string, cinemaId = mainId) =>
    (
      await db.prisma.productStock.findUnique({
        where: { productId_cinemaId: { productId, cinemaId } },
      })
    )?.quantity ?? 0;
  const reservationsOf = (bookingId: string) =>
    db.prisma.bookingStockReservation.findMany({
      where: { bookingId },
      select: { productId: true, quantity: true, status: true },
      orderBy: { productId: 'asc' },
    });
  /** stock + units RESERVED or CONSUMED: never changes except by an admin delta. */
  async function balanceOf(productId: string): Promise<number> {
    const held = await db.prisma.bookingStockReservation.aggregate({
      where: { productId, status: { in: ['RESERVED', 'CONSUMED'] } },
      _sum: { quantity: true },
    });
    return (await stockOf(productId)) + (held._sum.quantity ?? 0);
  }

  let transactionNo = 25_326_000;
  async function pay(userId: string, booking: Booking) {
    const created = await http()
      .post('/payments/vnpay')
      .set('Authorization', `Bearer ${tokenOf(userId)}`)
      .send({ bookingId: booking.id });
    expect(created.status).toBe(201);
    const payment = bodyOf<CreatedVnpayPayment>(created);
    transactionNo += 1;
    const query = vnpay.buildSignedQuery(
      {
        vnp_Amount: String(booking.total * 100),
        vnp_BankCode: 'NCB',
        vnp_OrderInfo: `Thanh toan ve ${booking.code}`,
        vnp_PayDate: '20261101170500',
        vnp_ResponseCode: '00',
        vnp_TmnCode: VNPAY_ENV.VNPAY_TMN_CODE,
        vnp_TransactionNo: String(transactionNo),
        vnp_TransactionStatus: '00',
        vnp_TxnRef: payment.txnRef,
      },
      VNPAY_ENV.VNPAY_HASH_SECRET,
    );
    return http()
      .get('/payments/vnpay/ipn')
      .query(Object.fromEntries(new URLSearchParams(query)));
  }

  // ─── Admin ───

  describe('products and combo items (admin)', () => {
    it('create, rename clash, delta in and out, never below 0', async () => {
      const p = await product(5);
      expect(p).toMatchObject({ stockQuantity: 5, reservedQuantity: 0, isActive: true });
      const clash = await asAdmin('post', atMain('/admin/products'), {
        name: p.name,
        stockQuantity: 1,
      });
      expect(clash.status).toBe(409);
      expect(errorOf(clash).code).toBe('PRODUCT_NAME_TAKEN');

      const plus = await asAdmin('patch', atMain(`/admin/products/${p.id}`), { stockDelta: 45 });
      expect(bodyOf<Product>(plus).stockQuantity).toBe(50);
      const minus = await asAdmin('patch', atMain(`/admin/products/${p.id}`), { stockDelta: -51 });
      expect(minus.status).toBe(422);
      expect(errorOf(minus)).toMatchObject({
        code: 'STOCK_NEGATIVE',
        details: { stockQuantity: 50 },
      });
      const exact = await asAdmin('patch', atMain(`/admin/products/${p.id}`), { stockDelta: -50 });
      expect(bodyOf<Product>(exact).stockQuantity).toBe(0);
      const missing = await asAdmin('patch', atMain(`/admin/products/${randomUUID()}`), {
        stockDelta: 1,
      });
      expect(errorOf(missing).code).toBe('PRODUCT_NOT_FOUND');
      const absolute = await asAdmin('patch', atMain(`/admin/products/${p.id}`), {
        stockQuantity: 9,
      });
      expect(absolute.status).toBe(400);
    });

    it('combo items: unknown product 422, a product twice 400, inStock follows stock and isActive', async () => {
      const unknown = await asAdmin('post', '/admin/combos', {
        name: `Combo lạ ${randomUUID().slice(0, 6)}`,
        price: 50_000,
        items: [{ productId: randomUUID(), quantity: 1 }],
      });
      expect(unknown.status).toBe(422);
      expect(errorOf(unknown).code).toBe('INVALID_ITEMS');

      const popcorn = await product(1);
      const twice = await asAdmin('post', '/admin/combos', {
        name: `Combo đôi ${randomUUID().slice(0, 6)}`,
        price: 50_000,
        items: [
          { productId: popcorn.id, quantity: 1 },
          { productId: popcorn.id, quantity: 1 },
        ],
      });
      expect(twice.status).toBe(400);

      const c = await combo([{ productId: popcorn.id, quantity: 2 }]);
      expect(c).toMatchObject({
        items: [{ productId: popcorn.id, productName: popcorn.name, quantity: 2 }],
      });
      // inStock is about one cinema's stock: MAIN has 1 popcorn, the combo needs 2.
      const pub = async () =>
        bodyOf<Combo[]>(await http().get(atMain('/combos'))).find((x) => x.id === c.id);
      expect(await pub()).toMatchObject({ inStock: false });
      await asAdmin('patch', atMain(`/admin/products/${popcorn.id}`), { stockDelta: 1 });
      expect(await pub()).toMatchObject({ inStock: true });
      await asAdmin('patch', atMain(`/admin/products/${popcorn.id}`), { isActive: false });
      expect(await pub()).toMatchObject({ inStock: false });

      // Replacing the list with [] removes the limit.
      const cleared = await asAdmin('patch', `/admin/combos/${c.id}`, { items: [] });
      expect(bodyOf<AdminCombo>(cleared)).toMatchObject({ inStock: true, items: [] });
    });

    it('a product in a combo or a booking cannot be deleted (409 PRODUCT_IN_USE); a free one can', async () => {
      const used = await product(3);
      await combo([{ productId: used.id, quantity: 1 }]);
      const refused = await asAdmin('delete', `/admin/products/${used.id}`);
      expect(refused.status).toBe(409);
      expect(errorOf(refused).code).toBe('PRODUCT_IN_USE');
      const free = await product(3);
      expect((await asAdmin('delete', `/admin/products/${free.id}`)).status).toBe(204);
    });
  });

  // ─── Holds ───

  describe('holds take stock', () => {
    it('50 holds at once for the last 10 units: exactly 10 win, 40 × 409 COMBO_OUT_OF_STOCK, stock 0', async () => {
      const { showtime, seats } = await scene(5);
      const p = await product(10);
      const c = await combo([{ productId: p.id, quantity: 1 }]);
      const users = await newUsers(50);
      const responses = await Promise.all(
        users.map((userId, i) =>
          hold(userId, {
            showtimeId: showtime.id,
            seatIds: [seats[i]],
            comboItems: [{ comboId: c.id, quantity: 1 }],
          }),
        ),
      );
      expect(tally(responses)).toEqual({ '201': 10, '409 COMBO_OUT_OF_STOCK': 40 });
      expect(await stockOf(p.id)).toBe(0);
      expect(await balanceOf(p.id)).toBe(10);
      // A refused hold left nothing behind: no booking, no seat taken.
      const bookings = await db.prisma.booking.count({ where: { showtimeId: showtime.id } });
      expect(bookings).toBe(10);
      const loser = responses.find((res) => res.status === 409);
      expect(errorOf(loser as Response).details).toEqual({ productIds: [p.id] });
    }, 60_000);

    it('units per combo × combo quantity, summed over lines sharing a product', async () => {
      const { showtime, seats } = await scene();
      const popcorn = await product(20);
      const soda = await product(20);
      const big = await combo([
        { productId: popcorn.id, quantity: 2 },
        { productId: soda.id, quantity: 2 },
      ]);
      const small = await combo([{ productId: popcorn.id, quantity: 1 }]);
      const [userId] = await newUsers(1);
      const booking = await held(userId as string, {
        showtimeId: showtime.id,
        seatIds: [seats[0]],
        comboItems: [
          { comboId: big.id, quantity: 3 },
          { comboId: small.id, quantity: 2 },
        ],
      });
      expect(await stockOf(popcorn.id)).toBe(20 - 8);
      expect(await stockOf(soda.id)).toBe(20 - 6);
      expect(await reservationsOf(booking.id)).toEqual(
        expect.arrayContaining([
          { productId: popcorn.id, quantity: 8, status: 'RESERVED' },
          { productId: soda.id, quantity: 6, status: 'RESERVED' },
        ]),
      );
    });

    it('the same Idempotency-Key twice takes the units once', async () => {
      const { showtime, seats } = await scene();
      const p = await product(5);
      const c = await combo([{ productId: p.id, quantity: 1 }]);
      const [userId] = await newUsers(1);
      const body = {
        showtimeId: showtime.id,
        seatIds: [seats[0]],
        comboItems: [{ comboId: c.id, quantity: 2 }],
      };
      const key = randomUUID();
      const first = await hold(userId as string, body, key);
      const again = await hold(userId as string, body, key);
      expect(first.status).toBe(201);
      expect(bodyOf<Booking>(again).id).toBe(bodyOf<Booking>(first).id);
      expect(await stockOf(p.id)).toBe(3);
    });

    it('a combo without items has no limit and reserves nothing', async () => {
      const { showtime, seats } = await scene();
      const c = await combo([]);
      const [userId] = await newUsers(1);
      const booking = await held(userId as string, {
        showtimeId: showtime.id,
        seatIds: [seats[0]],
        comboItems: [{ comboId: c.id, quantity: 10 }],
      });
      expect(await reservationsOf(booking.id)).toEqual([]);
    });
  });

  // ─── Give-back and payment ───

  describe('expiry, cancel and payment', () => {
    it('expiry gives the units back exactly once (expire, then the sweep)', async () => {
      const { showtime, seats } = await scene();
      const p = await product(5);
      const c = await combo([{ productId: p.id, quantity: 1 }]);
      const [userId] = await newUsers(1);
      const booking = await held(userId as string, {
        showtimeId: showtime.id,
        seatIds: [seats[0]],
        comboItems: [{ comboId: c.id, quantity: 3 }],
      });
      expect(await stockOf(p.id)).toBe(2);
      clock.advance({ minutes: HOLD_MINUTES });
      const [a, b] = await Promise.all([expiry.expire(booking.id), expiry.expire(booking.id)]);
      expect([a, b].filter((r) => r.outcome === 'expired')).toHaveLength(1);
      await expiry.sweep();
      expect(await stockOf(p.id)).toBe(5);
      expect(await reservationsOf(booking.id)).toEqual([
        { productId: p.id, quantity: 3, status: 'RELEASED' },
      ]);
    });

    it('each cinema sells from its own stock; expiry gives units back to that cinema', async () => {
      const other = (
        await db.prisma.cinema.create({
          data: { code: 'KHO-B', name: 'Rạp Kho B', address: '2 Đường B', status: 'ACTIVE' },
        })
      ).id;
      const atMainScene = await scene();
      const atOther = await scene(1, other);
      const p = await product(3);
      const c = await combo([{ productId: p.id, quantity: 1 }]);
      const [userId, second] = (await newUsers(2)) as [string, string];
      const body = (sceneOf: { showtime: { id: string }; seats: string[] }) => ({
        showtimeId: sceneOf.showtime.id,
        seatIds: [sceneOf.seats[0]],
        comboItems: [{ comboId: c.id, quantity: 1 }],
      });

      // MAIN has 3, the other cinema none: its customers see the combo sold out and cannot hold it.
      const listed = async (cinemaId: string) =>
        bodyOf<Combo[]>(await http().get(atMain('/combos', cinemaId))).find((x) => x.id === c.id);
      expect((await listed(mainId))?.inStock).toBe(true);
      expect((await listed(other))?.inStock).toBe(false);
      expect(errorOf(await hold(userId, body(atOther))).code).toBe('COMBO_OUT_OF_STOCK');

      const restock = await asAdmin('patch', atMain(`/admin/products/${p.id}`, other), {
        stockDelta: 1,
      });
      expect(bodyOf<Product>(restock)).toMatchObject({ stockQuantity: 1, reservedQuantity: 0 });
      const booking = await held(userId, body(atOther));
      expect([await stockOf(p.id), await stockOf(p.id, other)]).toEqual([3, 0]);
      const otherList = bodyOf<Product[]>(await asAdmin('get', atMain('/admin/products', other)));
      expect(otherList.find((x) => x.id === p.id)).toMatchObject({
        stockQuantity: 0,
        reservedQuantity: 1,
      });
      await held(second, body(atMainScene));
      expect([await stockOf(p.id), await stockOf(p.id, other)]).toEqual([2, 0]);

      clock.advance({ minutes: HOLD_MINUTES + 1 });
      await expiry.expire(booking.id);
      expect([await stockOf(p.id), await stockOf(p.id, other)]).toEqual([2, 1]);
    });

    it('a cancel gives the units back; the next hold can take them', async () => {
      const { showtime, seats } = await scene();
      const p = await product(2);
      const c = await combo([{ productId: p.id, quantity: 2 }]);
      const [first, second] = (await newUsers(2)) as [string, string];
      const body = (seat: number) => ({
        showtimeId: showtime.id,
        seatIds: [seats[seat]],
        comboItems: [{ comboId: c.id, quantity: 1 }],
      });
      const booking = await held(first, body(0));
      expect(errorOf(await hold(second, body(1))).code).toBe('COMBO_OUT_OF_STOCK');
      const cancelled = await http()
        .delete(`/bookings/${booking.id}`)
        .set('Authorization', `Bearer ${tokenOf(first)}`);
      expect(cancelled.status).toBe(204);
      expect(await stockOf(p.id)).toBe(2);
      await held(second, body(1));
      expect(await stockOf(p.id)).toBe(0);
    });

    it('payment consumes the units; stock does not move', async () => {
      const { showtime, seats } = await scene();
      const p = await product(4);
      const c = await combo([{ productId: p.id, quantity: 1 }]);
      const [userId] = (await newUsers(1)) as [string];
      const booking = await held(userId, {
        showtimeId: showtime.id,
        seatIds: [seats[0]],
        comboItems: [{ comboId: c.id, quantity: 2 }],
      });
      const ipn = await pay(userId, booking);
      expect(ipn.status).toBe(200);
      expect(await reservationsOf(booking.id)).toEqual([
        { productId: p.id, quantity: 2, status: 'CONSUMED' },
      ]);
      expect(await stockOf(p.id)).toBe(2);
      expect(await balanceOf(p.id)).toBe(4);
      const list = bodyOf<Product[]>(await asAdmin('get', atMain('/admin/products')));
      expect(list.find((x) => x.id === p.id)).toMatchObject({
        stockQuantity: 2,
        reservedQuantity: 0,
      });
    });

    it('a late payment after expiry takes the units back, but never below 0', async () => {
      const { showtime, seats } = await scene();
      const p = await product(3);
      const c = await combo([{ productId: p.id, quantity: 1 }]);
      const [late, other] = (await newUsers(2)) as [string, string];
      const booking = await held(late, {
        showtimeId: showtime.id,
        seatIds: [seats[0]],
        comboItems: [{ comboId: c.id, quantity: 2 }],
      });
      const created = await http()
        .post('/payments/vnpay')
        .set('Authorization', `Bearer ${tokenOf(late)}`)
        .send({ bookingId: booking.id });
      expect(created.status).toBe(201);
      clock.advance({ minutes: HOLD_MINUTES });
      expect(await expiry.expire(booking.id)).toMatchObject({ outcome: 'expired' });
      expect(await stockOf(p.id)).toBe(3);
      // Someone else takes 2 of the 3 units given back; only 1 is left for the late payer's 2.
      await held(other, {
        showtimeId: showtime.id,
        seatIds: [seats[1]],
        comboItems: [{ comboId: c.id, quantity: 2 }],
      });
      const payment = bodyOf<CreatedVnpayPayment>(created);
      transactionNo += 1;
      const query = vnpay.buildSignedQuery(
        {
          vnp_Amount: String(booking.total * 100),
          vnp_BankCode: 'NCB',
          vnp_OrderInfo: `Thanh toan ve ${booking.code}`,
          vnp_PayDate: '20261101172000',
          vnp_ResponseCode: '00',
          vnp_TmnCode: VNPAY_ENV.VNPAY_TMN_CODE,
          vnp_TransactionNo: String(transactionNo),
          vnp_TransactionStatus: '00',
          vnp_TxnRef: payment.txnRef,
        },
        VNPAY_ENV.VNPAY_HASH_SECRET,
      );
      const ipn = await http()
        .get('/payments/vnpay/ipn')
        .query(Object.fromEntries(new URLSearchParams(query)));
      expect(ipn.status).toBe(200);
      const after = await db.prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
      if (after.status === 'CONFIRMED') {
        expect(await reservationsOf(booking.id)).toEqual([
          { productId: p.id, quantity: 2, status: 'CONSUMED' },
        ]);
        expect(await stockOf(p.id)).toBe(0);
      } else {
        // NEEDS_REVIEW (the seat was gone): nothing is taken back.
        expect(await reservationsOf(booking.id)).toEqual([
          { productId: p.id, quantity: 2, status: 'RELEASED' },
        ]);
        expect(await stockOf(p.id)).toBe(1);
      }
    });
  });
});
