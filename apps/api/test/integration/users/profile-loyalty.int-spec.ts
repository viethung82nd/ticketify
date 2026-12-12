import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type AdminRoom,
  type Booking,
  type CreatedShowtime,
  type CreatedVnpayPayment,
  DayType,
  type EmailOtpSent,
  type PointsSummary,
  type Profile,
  Role,
  SeatType,
} from '@ticketify/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { FakeClock } from '../../../src/infra/clock/testing/fake-clock';
import { Mailer } from '../../../src/infra/mailer/mailer';
import { FakeMailer } from '../../../src/infra/mailer/testing/fake-mailer';
import { PasswordHasher } from '../../../src/modules/auth/password/password-hasher';
import { AccessTokenIssuer } from '../../../src/modules/auth/tokens/access-token.issuer';
import { RefreshTokenService } from '../../../src/modules/auth/tokens/refresh-token.service';
import { VnpayService } from '../../../src/modules/payment/vnpay/vnpay.service';
import { awardPoints } from '../../../src/modules/users/loyalty';
import { appTestEnv } from '../../support/app-env';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { bodyOf, errorOf } from '../../support/http';
import { NO_PAYMENT_VIOLATIONS, paymentViolations } from '../../support/payment-invariants';
import { createTestRedis, type TestRedis } from '../../support/redis';

const NOW = '2026-11-01T10:00:00.000Z';
const SEAT_PRICE = 90_000;
const PASSWORD = 'mat-khau-cu-123';
const VNPAY_ENV = {
  VNPAY_TMN_CODE: 'TKFTEST1',
  VNPAY_HASH_SECRET: 'integration-test-vnpay-hash-secret',
  VNPAY_PAYMENT_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
  VNPAY_RETURN_URL: 'http://localhost:5173/payment/result',
} as const;
const vn = (date: string, time: string): string => `${date}T${time}:00+07:00`;

/**
 * The user's own account (UC-C02): profile, password, email change by OTP, and points earned
 * when a booking is confirmed (once per booking, tier never down).
 */
describe('Profile, password, email OTP and loyalty points (real Postgres + Redis)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let app: INestApplication<App>;
  let adminId: string;
  let movieId: string;
  let passwordHash: string;
  const clock = new FakeClock(NOW);
  const mailer = new FakeMailer();
  const vnpay = new VnpayService();

  beforeAll(async () => {
    [db, redis] = await Promise.all([createTestDatabase(), createTestRedis()]);
    Object.assign(
      process.env,
      appTestEnv(
        { databaseUrl: db.url, redisUrl: redis.url },
        { BOOKING_RATE_LIMIT_MAX: '1000', PAYMENT_RATE_LIMIT_MAX: '100', ...VNPAY_ENV },
      ),
    );
    const { AppModule } = await import('../../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .overrideProvider(Mailer)
      .useValue(mailer)
      .compile();
    app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
    await app.init();
    passwordHash = await new PasswordHasher().hash(PASSWORD);
    adminId = (
      await db.prisma.user.create({
        data: {
          email: `admin-${randomUUID()}@test.local`,
          passwordHash: 'not-a-real-hash',
          fullName: 'Loyalty Admin',
          role: Role.ADMIN,
        },
      })
    ).id;
    await db.prisma.seatPrice.createMany({
      data: Object.values(SeatType).flatMap((seatType) =>
        Object.values(DayType).map((dayType) => ({ seatType, dayType, price: SEAT_PRICE })),
      ),
    });
    movieId = (
      await db.prisma.movie.create({
        data: {
          scheduleOpen: true,
          title: 'Loyalty Movie',
          slug: `loyalty-movie-${randomUUID()}`,
          duration: 100,
          ageRating: 'P',
          releaseDate: new FakeClock('2026-10-01').now(),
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
    mailer.clear();
    await redis.client.flushdb();
  });
  afterEach(async () => {
    expect(await paymentViolations(db.prisma)).toEqual(NO_PAYMENT_VIOLATIONS);
  });

  // ─── Helpers ───

  const http = () => request(app.getHttpServer());
  const tokenOf = (id: string, role: Role = Role.USER) =>
    app.get(AccessTokenIssuer).issue({ id, role }).token;
  const as = (userId: string, method: 'get' | 'post' | 'patch', path: string, body?: object) => {
    const req = http()
      [method](path)
      .set('Authorization', `Bearer ${tokenOf(userId)}`);
    return body === undefined ? req : req.send(body);
  };

  async function newUser(extra: { phone?: string } = {}) {
    return db.prisma.user.create({
      data: {
        email: `member-${randomUUID()}@test.local`,
        passwordHash,
        fullName: 'Thành viên',
        ...extra,
      },
    });
  }

  let counter = 0;
  /** A CONFIRMED booking of `seats` seats (90 000 ₫ each) for `userId`, paid through the IPN. */
  async function paidBooking(userId: string, seats = 2) {
    counter += 1;
    const admin = (path: string, body: object) =>
      http()
        .post(path)
        .set('Authorization', `Bearer ${tokenOf(adminId, Role.ADMIN)}`)
        .send(body);
    const room = bodyOf<AdminRoom>(
      await admin('/admin/rooms', { name: `Phòng Điểm ${counter}`, rows: 1, cols: 8 }),
    );
    const showtime = bodyOf<CreatedShowtime>(
      await admin('/admin/showtimes', {
        movieId,
        roomId: room.id,
        startsAt: vn('2026-11-02', '19:00'),
      }),
    );
    const held = await http()
      .post('/bookings')
      .set('Authorization', `Bearer ${tokenOf(userId)}`)
      .set('Idempotency-Key', randomUUID())
      .send({ showtimeId: showtime.id, seatIds: room.seats.slice(0, seats).map((s) => s.id) });
    expect(held.status).toBe(201);
    const booking = bodyOf<Booking>(held);
    const created = await http()
      .post('/payments/vnpay')
      .set('Authorization', `Bearer ${tokenOf(userId)}`)
      .send({ bookingId: booking.id });
    const payment = bodyOf<CreatedVnpayPayment>(created);
    const ipn = () =>
      http()
        .get('/payments/vnpay/ipn')
        .query(
          Object.fromEntries(
            new URLSearchParams(
              vnpay.buildSignedQuery(
                {
                  vnp_Amount: String(booking.total * 100),
                  vnp_BankCode: 'NCB',
                  vnp_OrderInfo: `Thanh toan ve ${booking.code}`,
                  vnp_PayDate: '20261101170500',
                  vnp_ResponseCode: '00',
                  vnp_TmnCode: VNPAY_ENV.VNPAY_TMN_CODE,
                  vnp_TransactionNo: String(40_000_000 + counter),
                  vnp_TransactionStatus: '00',
                  vnp_TxnRef: payment.txnRef,
                },
                VNPAY_ENV.VNPAY_HASH_SECRET,
              ),
            ),
          ),
        );
    expect((await ipn()).status).toBe(200);
    return { booking, ipn };
  }

  const earnRows = (userId: string) =>
    db.prisma.loyaltyPointLedger.findMany({ where: { userId, reason: 'EARN' } });

  // ─── Profile ───

  describe('PATCH /me', () => {
    it('name and date of birth change freely; GET /me/profile shows them', async () => {
      const user = await newUser();
      const res = await as(user.id, 'patch', '/me', {
        fullName: '  Nguyễn Thị Hoa ',
        dateOfBirth: '1998-05-20',
      });
      expect(res.status).toBe(200);
      expect(bodyOf<Profile>(res)).toMatchObject({
        fullName: 'Nguyễn Thị Hoa',
        dateOfBirth: '1998-05-20',
        tier: 'MEMBER',
        pointsBalance: 0,
      });
      const cleared = await as(user.id, 'patch', '/me', { dateOfBirth: null });
      expect(bodyOf<Profile>(cleared).dateOfBirth).toBeNull();
      expect((await as(user.id, 'patch', '/me', { dateOfBirth: '20/05/1998' })).status).toBe(400);
    });

    it('a favourite cinema must be ACTIVE; null clears it', async () => {
      const user = await newUser();
      const cinema = await db.prisma.cinema.create({
        data: {
          code: 'FAV-' + randomUUID().slice(0, 6).toUpperCase(),
          name: 'Yêu thích',
          address: '1 A',
          status: 'ACTIVE',
        },
      });
      const hidden = await db.prisma.cinema.create({
        data: { code: 'HID-' + randomUUID().slice(0, 6).toUpperCase(), name: 'Ẩn', address: '1 B' },
      });
      const ok = await as(user.id, 'patch', '/me', { favoriteCinemaId: cinema.id });
      expect(bodyOf<Profile>(ok).favoriteCinemaId).toBe(cinema.id);
      const refused = await as(user.id, 'patch', '/me', { favoriteCinemaId: hidden.id });
      expect(refused.status).toBe(404);
      expect(errorOf(refused).code).toBe('CINEMA_NOT_FOUND');
      const cleared = await as(user.id, 'patch', '/me', { favoriteCinemaId: null });
      expect(bodyOf<Profile>(cleared).favoriteCinemaId).toBeNull();
      // Other tests create rooms without naming a cinema, which needs exactly one ACTIVE cinema.
      await db.prisma.cinema.deleteMany({ where: { id: { in: [cinema.id, hidden.id] } } });
    });

    it('a new phone needs the current password: 422 PASSWORD_REQUIRED, WRONG_PASSWORD, then 200', async () => {
      const user = await newUser({ phone: '0912345678' });
      const none = await as(user.id, 'patch', '/me', { phone: '0987654321' });
      expect(errorOf(none).code).toBe('PASSWORD_REQUIRED');
      const wrong = await as(user.id, 'patch', '/me', {
        phone: '0987654321',
        currentPassword: 'sai-mat-khau',
      });
      expect(errorOf(wrong).code).toBe('WRONG_PASSWORD');
      const ok = await as(user.id, 'patch', '/me', {
        phone: '0987654321',
        currentPassword: PASSWORD,
      });
      expect(bodyOf<Profile>(ok).phone).toBe('0987654321');
      // The same phone again is not a change: no password needed.
      expect((await as(user.id, 'patch', '/me', { phone: '0987654321' })).status).toBe(200);
    });
  });

  describe('POST /me/password', () => {
    it('wrong current password is 422; the right one changes it and signs out every session', async () => {
      const user = await newUser();
      const sessions = app.get(RefreshTokenService);
      await sessions.issue(user.id);
      await sessions.issue(user.id);
      const wrong = await as(user.id, 'post', '/me/password', {
        currentPassword: 'sai-mat-khau',
        newPassword: 'mat-khau-moi-456',
      });
      expect(errorOf(wrong).code).toBe('WRONG_PASSWORD');
      const ok = await as(user.id, 'post', '/me/password', {
        currentPassword: PASSWORD,
        newPassword: 'mat-khau-moi-456',
      });
      expect(ok.status).toBe(204);
      expect(
        await db.prisma.refreshToken.count({ where: { userId: user.id, revokedAt: null } }),
      ).toBe(0);
      const login = await http()
        .post('/auth/login')
        .send({ email: user.email, password: 'mat-khau-moi-456' });
      expect(login.status).toBe(200);
    });
  });

  describe('email change by OTP (D3)', () => {
    const codeIn = (to: string) => {
      const [message] = mailer.to(to);
      const code = /[0-9]{6}/.exec(message?.text ?? '')?.[0];
      if (!code) throw new Error(`No code mailed to ${to}`);
      return code;
    };

    it('a code mailed to the new address changes the email; it works once', async () => {
      const user = await newUser();
      const newEmail = `moi-${randomUUID()}@test.local`;
      const sent = await as(user.id, 'post', '/me/email/otp', {
        newEmail: newEmail.toUpperCase(),
        currentPassword: PASSWORD,
      });
      expect(sent.status).toBe(200);
      expect(bodyOf<EmailOtpSent>(sent).expiresAt).toBe('2026-11-01T10:10:00.000Z');
      const code = codeIn(newEmail);
      const ok = await as(user.id, 'post', '/me/email/verify', { code });
      expect(bodyOf<Profile>(ok).email).toBe(newEmail);
      const again = await as(user.id, 'post', '/me/email/verify', { code });
      expect(errorOf(again).code).toBe('OTP_INVALID');
    });

    it('wrong password 422, a taken email 409, an expired code 422, 5 wrong codes burn it', async () => {
      const user = await newUser();
      const other = await newUser();
      expect(
        errorOf(
          await as(user.id, 'post', '/me/email/otp', {
            newEmail: other.email,
            currentPassword: PASSWORD,
          }),
        ).code,
      ).toBe('EMAIL_TAKEN');
      expect(
        errorOf(
          await as(user.id, 'post', '/me/email/otp', {
            newEmail: `x-${randomUUID()}@test.local`,
            currentPassword: 'sai',
          }),
        ).code,
      ).toBe('WRONG_PASSWORD');

      const newEmail = `moi-${randomUUID()}@test.local`;
      await as(user.id, 'post', '/me/email/otp', { newEmail, currentPassword: PASSWORD });
      const code = codeIn(newEmail);
      const wrongCode = code === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++) {
        expect(
          errorOf(await as(user.id, 'post', '/me/email/verify', { code: wrongCode })).code,
        ).toBe('OTP_INVALID');
      }
      expect(errorOf(await as(user.id, 'post', '/me/email/verify', { code })).code).toBe(
        'OTP_INVALID',
      );

      mailer.clear();
      await as(user.id, 'post', '/me/email/otp', { newEmail, currentPassword: PASSWORD });
      const late = codeIn(newEmail);
      clock.advance({ minutes: 11 });
      expect(errorOf(await as(user.id, 'post', '/me/email/verify', { code: late })).code).toBe(
        'OTP_INVALID',
      );
    });

    it('at most 3 codes per 15 minutes: the 4th is 429 TOO_MANY_ATTEMPTS', async () => {
      const user = await newUser();
      const ask = () =>
        as(user.id, 'post', '/me/email/otp', {
          newEmail: `moi-${randomUUID()}@test.local`,
          currentPassword: PASSWORD,
        });
      for (let i = 0; i < 3; i++) expect((await ask()).status).toBe(200);
      const fourth = await ask();
      expect(fourth.status).toBe(429);
      expect(errorOf(fourth).code).toBe('TOO_MANY_ATTEMPTS');
    });
  });

  // ─── Points ───

  describe('points and tiers', () => {
    it('a confirmed booking earns ⌊total / 1 000⌋ points once, even when the IPN comes twice', async () => {
      const user = await newUser();
      const { booking, ipn } = await paidBooking(user.id, 2);
      expect(booking.total).toBe(180_000);
      expect((await ipn()).status).toBe(200);
      const summary = bodyOf<PointsSummary>(await as(user.id, 'get', '/me/points'));
      expect(summary).toMatchObject({
        balance: 180,
        tier: 'MEMBER',
        lifetimeSpend: 180_000,
        nextTier: { tier: 'VIP', threshold: 2_000_000, remaining: 1_820_000 },
      });
      expect(summary.entries).toEqual([
        expect.objectContaining({
          delta: 180,
          reason: 'EARN',
          bookingId: booking.id,
          bookingCode: booking.code,
          expiresAt: '2027-11-01T10:00:00.000Z',
        }),
      ]);
      expect(await earnRows(user.id)).toHaveLength(1);
    });

    it('crossing 2 000 000 ₫ makes the user VIP; 5 000 000 ₫ VVIP; a tier never goes down', async () => {
      const user = await newUser();
      const spend = (lifetimeSpend: number) =>
        db.prisma.user.update({ where: { id: user.id }, data: { lifetimeSpend } });
      const profile = async () => bodyOf<Profile>(await as(user.id, 'get', '/me/profile'));

      await spend(1_900_000);
      await paidBooking(user.id, 1);
      expect(await profile()).toMatchObject({ tier: 'MEMBER', lifetimeSpend: 1_990_000 });
      await paidBooking(user.id, 1);
      expect(await profile()).toMatchObject({ tier: 'VIP', lifetimeSpend: 2_080_000 });

      await spend(4_950_000);
      await paidBooking(user.id, 1);
      expect(await profile()).toMatchObject({ tier: 'VVIP', lifetimeSpend: 5_040_000 });
      const top = bodyOf<PointsSummary>(await as(user.id, 'get', '/me/points'));
      expect(top.nextTier).toBeNull();

      // Even if the spend were lower (an admin adjustment), the next booking keeps VVIP.
      await spend(0);
      await paidBooking(user.id, 1);
      expect(await profile()).toMatchObject({ tier: 'VVIP', lifetimeSpend: 90_000 });
    });

    it('awardPoints run twice at once for the same booking: one EARN, balance counted once', async () => {
      const user = await newUser();
      const { booking } = await paidBooking(user.id, 1);
      const before = await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      await db.prisma.loyaltyPointLedger.deleteMany({ where: { bookingId: booking.id } });
      const results = await Promise.all(
        [0, 1, 2].map(() =>
          db.prisma.$transaction((tx) => awardPoints(tx, booking.id, clock.now())),
        ),
      );
      expect(results.filter((points) => points > 0)).toEqual([90]);
      const after = await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(after.pointsBalance).toBe(before.pointsBalance + 90);
      expect(await earnRows(user.id)).toHaveLength(1);
    });

    it('the balance can never go below 0 (users_loyalty_check)', async () => {
      const user = await newUser();
      await expect(
        db.prisma.user.update({ where: { id: user.id }, data: { pointsBalance: -1 } }),
      ).rejects.toThrow();
    });
  });
});
