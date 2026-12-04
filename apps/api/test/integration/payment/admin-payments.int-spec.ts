import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type AdminBooking,
  type AdminPayment,
  type AdminRoom,
  type Booking,
  type CreatedMomoPayment,
  createdMomoPaymentSchema,
  type CreatedShowtime,
  DayType,
  type Page,
  type RecheckResult,
  type ReconciliationDetail,
  Role,
  SeatType,
} from '@ticketify/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { FakeClock } from '../../../src/infra/clock/testing/fake-clock';
import { AccessTokenIssuer } from '../../../src/modules/auth/tokens/access-token.issuer';
import { REALTIME_CHANNEL_KEY } from '../../../src/modules/realtime/realtime-redis';
import { appTestEnv } from '../../support/app-env';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { FakeMomo } from '../../support/fake-momo';
import { createFixtures, type Fixtures } from '../../support/fixtures';
import { bodyOf, errorOf } from '../../support/http';
import { NO_PAYMENT_VIOLATIONS, paymentViolations } from '../../support/payment-invariants';
import { createTestRedis, type TestRedis } from '../../support/redis';

/** 17:00 Sunday 2026-11-01 in Vietnam. */
const NOW = '2026-11-01T10:00:00.000Z';
const HOLD_TTL_SECONDS = 600;
const PAYMENT_GRACE_SECONDS = 300;
const HOLD_MINUTES = (HOLD_TTL_SECONDS + PAYMENT_GRACE_SECONDS) / 60;
const SEAT_PRICE = 90_000;
/** Test-only merchant settings; never real ones. */
const MOMO = {
  partnerCode: 'MOMOTKFTEST',
  accessKey: 'integrationTestAccessKey',
  secretKey: 'integration-test-momo-secret-key-0123456789',
} as const;
const RACERS = 5;

const vn = (date: string, time: string): string => `${date}T${time}:00+07:00`;

/** Transactions for the admin (UC-A09): search, recheck, mark refunded, reconciliation. */
describe('Admin transactions and reconciliation (real Postgres + Redis, fake MoMo over HTTP)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let app: INestApplication<App>;
  let fixtures: Fixtures;
  let adminId: string;
  const clock = new FakeClock(NOW);
  const momo = new FakeMomo(MOMO);

  beforeAll(async () => {
    await momo.start();
    [db, redis] = await Promise.all([createTestDatabase(), createTestRedis()]);
    Object.assign(
      process.env,
      appTestEnv(
        { databaseUrl: db.url, redisUrl: redis.url },
        {
          HOLD_TTL_SECONDS: String(HOLD_TTL_SECONDS),
          PAYMENT_GRACE_SECONDS: String(PAYMENT_GRACE_SECONDS),
          PAYMENT_RATE_LIMIT_MAX: '1000',
          MOMO_PARTNER_CODE: MOMO.partnerCode,
          MOMO_ACCESS_KEY: MOMO.accessKey,
          MOMO_SECRET_KEY: MOMO.secretKey,
          MOMO_ENDPOINT: momo.url,
          MOMO_REDIRECT_URL: 'http://localhost:5173/payment/result/momo',
          MOMO_IPN_URL: 'https://api.example.test/payments/momo/ipn',
          MOMO_REQUEST_TIMEOUT_MS: '1000',
          MOMO_QUERY_TIMEOUT_MS: '1000',
        },
      ),
    );
    fixtures = createFixtures(db.prisma);
    const { AppModule } = await import('../../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .overrideProvider(REALTIME_CHANNEL_KEY)
      .useValue(`ticketify-test:${randomUUID()}`)
      .compile();
    app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
    await app.init();
    adminId = (
      await db.prisma.user.create({
        data: {
          email: `admin-${randomUUID()}@test.local`,
          passwordHash: 'not-a-real-hash',
          fullName: 'Kế toán',
          role: Role.ADMIN,
        },
      })
    ).id;
    await db.prisma.seatPrice.createMany({
      data: Object.values(SeatType).flatMap((seatType) =>
        Object.values(DayType).map((dayType) => ({ seatType, dayType, price: SEAT_PRICE })),
      ),
    });
  });

  afterAll(async () => {
    await app?.close();
    await momo.stop();
    await Promise.all([db?.drop(), redis?.close()]);
  });

  beforeEach(() => {
    clock.set(NOW);
    momo.reset();
  });

  // ─── Helpers ───

  const http = () => request(app.getHttpServer());
  const tokenOf = (id: string, role: Role) => app.get(AccessTokenIssuer).issue({ id, role }).token;
  const as = (id: string, role: Role, method: 'get' | 'post', path: string, body?: object) => {
    const req = http()
      [method](path)
      .set('Authorization', `Bearer ${tokenOf(id, role)}`);
    return body === undefined ? req : req.send(body);
  };
  const asAdmin = (method: 'get' | 'post', path: string, body?: object) =>
    as(adminId, Role.ADMIN, method, path, body);

  async function newUser(phone?: string) {
    return db.prisma.user.create({
      data: {
        email: `pay-${randomUUID()}@test.local`,
        passwordHash: 'not-a-real-hash',
        fullName: 'Khách',
        phone,
      },
    });
  }

  let movieId: string | undefined;
  let counter = 0;
  /** A user with a fresh PENDING booking of two seats, held through the API. */
  async function pendingBooking() {
    counter += 1;
    const roomRes = await asAdmin('post', '/admin/rooms', {
      name: `Phòng đối soát ${counter}`,
      rows: 1,
      cols: 4,
    });
    expect(roomRes.status).toBe(201);
    const room = bodyOf<AdminRoom>(roomRes);
    movieId ??= (await fixtures.movie()).id;
    const showtimeRes = await asAdmin('post', '/admin/showtimes', {
      movieId,
      roomId: room.id,
      startsAt: vn('2026-11-02', '19:00'),
    });
    expect(showtimeRes.status).toBe(201);
    const showtime = bodyOf<CreatedShowtime>(showtimeRes);
    const user = await newUser();
    const res = await http()
      .post('/bookings')
      .set('Authorization', `Bearer ${tokenOf(user.id, Role.USER)}`)
      .set('Idempotency-Key', randomUUID())
      .send({ showtimeId: showtime.id, seatIds: room.seats.slice(0, 2).map((s) => s.id) });
    expect(res.status).toBe(201);
    return { user, booking: bodyOf<Booking>(res) };
  }

  async function momoPayment(userId: string, bookingId: string): Promise<CreatedMomoPayment> {
    const res = await http()
      .post('/payments/momo')
      .set('Authorization', `Bearer ${tokenOf(userId, Role.USER)}`)
      .send({ bookingId });
    expect(res.status).toBe(201);
    return createdMomoPaymentSchema.parse(res.body);
  }

  const recheck = (paymentId: string) => asAdmin('post', `/admin/payments/${paymentId}/recheck`);

  let showtimeId: string | undefined;
  /** A payment row written directly (no flow), on its own booking. */
  async function paymentRow(input: {
    provider?: 'MOMO' | 'SEPAY' | 'VNPAY';
    status: 'SUCCESS' | 'FAILED' | 'REFUND_REQUIRED' | 'PENDING';
    providerTransactionId?: string;
    processedAt?: string;
    amount?: number;
    phone?: string;
  }) {
    if (!showtimeId) {
      const [movie, room] = await Promise.all([fixtures.movie(), fixtures.room()]);
      showtimeId = (
        await fixtures.showtime({
          movieId: movie.id,
          roomId: room.id,
          startsAt: '2026-12-01T12:00:00Z',
          endsAt: '2026-12-01T14:00:00Z',
        })
      ).id;
    }
    const user = await newUser(input.phone);
    const booking = await fixtures.booking(user.id, showtimeId);
    const payment = await db.prisma.payment.create({
      data: {
        bookingId: booking.id,
        provider: input.provider ?? 'SEPAY',
        txnRef: `TKF${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
        amount: input.amount ?? 90_000,
        status: input.status,
        providerTransactionId: input.providerTransactionId,
        // payments_momo_request_id_check: a MoMo attempt always has its requestId.
        providerRequestId: input.provider === 'MOMO' ? randomUUID() : null,
        processedAt: input.processedAt ? new Date(input.processedAt) : null,
      },
    });
    return { user, booking, payment };
  }

  // ─── Recheck (first: the suites below write rows the payment invariants would flag) ───

  describe('POST /admin/payments/:id/recheck', () => {
    it('does nothing while the hold runs, then confirms exactly once under concurrent rechecks', async () => {
      const { user, booking } = await pendingBooking();
      const payment = await momoPayment(user.id, booking.id);

      const early = await recheck(payment.paymentId);
      expect(early.status).toBe(200);
      expect(bodyOf<RecheckResult>(early)).toMatchObject({
        outcome: 'early',
        payment: { status: 'PENDING' },
      });

      momo.queryResults.set(payment.orderId, {
        resultCode: 0,
        amount: booking.total,
        transId: 4_088_879_001,
        payType: 'qr',
        message: 'Thành công.',
      });
      clock.advance({ minutes: HOLD_MINUTES });
      const results = await Promise.all(
        Array.from({ length: RACERS }, () => recheck(payment.paymentId)),
      );

      const outcomes = results.map((res) =>
        res.status === 200 ? bodyOf<RecheckResult>(res).outcome : errorOf(res).code,
      );
      expect(outcomes.filter((outcome) => outcome === 'paid')).toHaveLength(1);
      for (const outcome of outcomes) {
        expect(['paid', 'skipped', 'noop', 'PAYMENT_NOT_PENDING']).toContain(outcome);
      }
      const after = await db.prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
      expect(after.status).toBe('CONFIRMED');
      expect(await db.prisma.ticket.count({ where: { bookingId: booking.id } })).toBe(2);
      expect(await paymentViolations(db.prisma)).toEqual(NO_PAYMENT_VIOLATIONS);

      const again = await recheck(payment.paymentId);
      expect(again.status).toBe(409);
      expect(errorOf(again).code).toBe('PAYMENT_NOT_PENDING');
    });

    it('expires the booking when the gateway says not paid and the hold is over', async () => {
      const { user, booking } = await pendingBooking();
      const payment = await momoPayment(user.id, booking.id);
      clock.advance({ minutes: HOLD_MINUTES });

      const res = await recheck(payment.paymentId);

      expect(res.status).toBe(200);
      expect(bodyOf<RecheckResult>(res).outcome).toBe('expired');
      const after = await db.prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
      expect(after.status).toBe('EXPIRED');
      expect(await paymentViolations(db.prisma)).toEqual(NO_PAYMENT_VIOLATIONS);
    });

    it('404 for an unknown payment, 403 for a customer', async () => {
      expect((await recheck(randomUUID())).status).toBe(404);
      const user = await newUser();
      const res = await as(user.id, Role.USER, 'post', `/admin/payments/${randomUUID()}/recheck`);
      expect(res.status).toBe(403);
    });
  });

  // ─── Search ───

  describe('GET /admin/bookings search (UC-A09)', () => {
    it('finds a booking by txnRef, gateway transaction id, phone and payment status', async () => {
      const { booking, payment } = await paymentRow({
        status: 'REFUND_REQUIRED',
        providerTransactionId: 'PT-SEARCH-1',
        phone: '0909555123',
      });
      const ids = async (query: string) =>
        bodyOf<Page<AdminBooking>>(await asAdmin('get', `/admin/bookings?${query}`)).items.map(
          (item) => item.id,
        );

      expect(await ids(`q=${payment.txnRef}`)).toEqual([booking.id]);
      expect(await ids('q=PT-SEARCH-1')).toEqual([booking.id]);
      expect(await ids('q=0909555')).toEqual([booking.id]);
      expect(await ids('paymentStatus=REFUND_REQUIRED')).toContain(booking.id);
      expect(await ids('paymentStatus=SUCCESS')).not.toContain(booking.id);

      const list = await asAdmin('get', `/admin/payments?bookingId=${booking.id}`);
      expect(bodyOf<AdminPayment[]>(list).map((p) => p.id)).toEqual([payment.id]);
    });
  });

  // ─── Mark refunded (D2) ───

  describe('POST /admin/payments/:id/mark-refunded', () => {
    const mark = (id: string, body: object = { note: 'Đã chuyển khoản hoàn lại, mã GD 123' }) =>
      asAdmin('post', `/admin/payments/${id}/mark-refunded`, body);

    it('REFUND_REQUIRED → REFUNDED once, with one audit entry, under concurrent clicks', async () => {
      const { payment } = await paymentRow({
        status: 'REFUND_REQUIRED',
        provider: 'MOMO',
        providerTransactionId: '4088879555',
      });

      const results = await Promise.all(Array.from({ length: RACERS }, () => mark(payment.id)));

      expect(results.filter((res) => res.status === 200)).toHaveLength(1);
      for (const res of results.filter((r) => r.status !== 200)) {
        expect(res.status).toBe(409);
        expect(errorOf(res).code).toBe('PAYMENT_NOT_REFUND_REQUIRED');
      }
      const row = await db.prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
      expect(row.status).toBe('REFUNDED');
      const audit = await db.prisma.auditLog.findMany({ where: { entityId: payment.id } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        action: 'payment.refunded',
        entityType: 'payment',
        actorId: adminId,
        note: 'Đã chuyển khoản hoàn lại, mã GD 123',
      });
    });

    it('refuses a SUCCESS payment, a missing note and an unknown payment', async () => {
      const { payment } = await paymentRow({ status: 'SUCCESS', providerTransactionId: 'S-OK-1' });
      const wrong = await mark(payment.id);
      expect(wrong.status).toBe(409);
      expect(errorOf(wrong).code).toBe('PAYMENT_NOT_REFUND_REQUIRED');
      expect((await mark(payment.id, { note: '   ' })).status).toBe(400);
      expect((await mark(randomUUID())).status).toBe(404);
    });
  });

  // ─── Reconciliation ───

  describe('POST /admin/reconciliation', () => {
    const importCsv = (csv: string, provider = 'SEPAY') =>
      asAdmin('post', '/admin/reconciliation', { provider, fileName: 'sao-ke.csv', csv });

    it('gives each line its verdict, and the same file twice gives the same result', async () => {
      const ok = await paymentRow({
        status: 'SUCCESS',
        providerTransactionId: 'R-1',
        processedAt: '2026-12-01T03:00:05Z',
      });
      const short = await paymentRow({
        status: 'SUCCESS',
        providerTransactionId: 'R-2',
        processedAt: '2026-12-01T03:10:05Z',
      });
      const absent = await paymentRow({
        status: 'SUCCESS',
        providerTransactionId: 'R-3',
        processedAt: '2026-12-01T03:20:05Z',
      });
      const failed = await paymentRow({ status: 'FAILED', providerTransactionId: 'R-4' });
      const csv = [
        'transaction_id,amount,paid_at',
        'R-1,90000,2026-12-01T10:00:00+07:00',
        'R-2,80000,2026-12-01T10:10:00+07:00',
        '',
        'R-4,90000,2026-12-01T10:30:00+07:00',
        '"R-404",50000,2026-12-01T10:40:00+07:00',
      ].join('\n');

      const first = await importCsv(csv);

      expect(first.status).toBe(201);
      const detail = bodyOf<ReconciliationDetail>(first);
      expect(detail).toMatchObject({
        alreadyImported: false,
        lineCount: 5,
        reconciledCount: 1,
        amountMismatchCount: 1,
        missingInStatementCount: 1,
        missingInSystemCount: 2,
        periodFrom: '2026-12-01T03:00:00.000Z',
        periodTo: '2026-12-01T03:40:00.000Z',
        importedBy: { id: adminId },
      });
      const verdict = (status: string) =>
        detail.lines.filter((line) => line.status === status).map((line) => line.paymentId);
      expect(verdict('RECONCILED')).toEqual([ok.payment.id]);
      expect(verdict('AMOUNT_MISMATCH')).toEqual([short.payment.id]);
      expect(verdict('MISSING_IN_STATEMENT')).toEqual([absent.payment.id]);
      expect(verdict('MISSING_IN_SYSTEM')).toEqual([failed.payment.id, null]);
      expect(detail.lines[0]?.status).not.toBe('RECONCILED');

      const reconciledAt = async (id: string) =>
        (await db.prisma.payment.findUniqueOrThrow({ where: { id } })).reconciledAt;
      const stamped = await reconciledAt(ok.payment.id);
      expect(stamped?.toISOString()).toBe(NOW);
      expect(await reconciledAt(short.payment.id)).toBeNull();

      // Same file, saved on Windows (CRLF) and imported a day later: the first result, unchanged.
      clock.advance({ hours: 24 });
      const second = await importCsv(csv.replace(/\n/g, '\r\n'));
      expect(second.status).toBe(200);
      const again = bodyOf<ReconciliationDetail>(second);
      expect(again.alreadyImported).toBe(true);
      expect({ ...again, alreadyImported: false }).toEqual(detail);
      expect(await reconciledAt(ok.payment.id)).toEqual(stamped);
    });

    it('concurrent imports of one file make one batch', async () => {
      const csv = 'paid_at,amount,transaction_id\n2026-12-02T09:00:00+07:00,90000,R-RACE\n';

      const results = await Promise.all(Array.from({ length: RACERS }, () => importCsv(csv)));

      expect(results.map((res) => res.status).sort()).toEqual([200, 200, 200, 200, 201]);
      const ids = new Set(results.map((res) => bodyOf<ReconciliationDetail>(res).id));
      expect(ids.size).toBe(1);
      // The same text as another provider's statement is another reconciliation.
      expect((await importCsv(csv, 'MOMO')).status).toBe(201);
    });

    it('400 STATEMENT_INVALID names the bad lines; 404 for an unknown batch', async () => {
      const res = await importCsv(
        'transaction_id,amount,paid_at\nX-1,90.000,2026-12-01T10:00:00+07:00\nX-1,1,yesterday\n',
      );
      expect(res.status).toBe(400);
      const error = errorOf(res);
      expect(error.code).toBe('STATEMENT_INVALID');
      expect(error.details).toMatchObject({
        errorCount: 2,
        errors: [{ lineNo: 1 }, { lineNo: 2 }],
      });
      expect((await importCsv('id,amount\n1,2')).status).toBe(400);
      expect((await asAdmin('get', `/admin/reconciliation/${randomUUID()}`)).status).toBe(404);

      const list = bodyOf<Page<{ id: string }>>(await asAdmin('get', '/admin/reconciliation'));
      expect(list.total).toBeGreaterThanOrEqual(1);
    });
  });
});
