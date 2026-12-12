import {
  type BookingCase,
  PaymentIssueErrorCode,
  type PaymentIssue,
  type PaymentQueryResult,
  Role,
} from '@ticketify/shared';
import { randomUUID } from 'node:crypto';
import { FakeMomo } from '../../support/fake-momo';
import { bodyOf, errorOf } from '../../support/http';
import { NO_PAYMENT_VIOLATIONS, paymentViolations } from '../../support/payment-invariants';
import { cinemaOpsHarness, NOW, PIN } from './harness';

/** Test-only merchant settings; never real ones. */
const MOMO = {
  partnerCode: 'MOMOTKFTEST',
  accessKey: 'integrationTestAccessKey',
  secretKey: 'integration-test-momo-secret-key-0123456789',
} as const;
const at = (date: string, time: string) => `${date}T${time}:00+07:00`;

/** UC-M09: payments that did not finish, asked again at the gateway by the cinema manager. */
describe('UC-M09 payment issues (real Postgres + Redis, fake MoMo over HTTP)', () => {
  const momo = new FakeMomo(MOMO);
  const h = cinemaOpsHarness({
    env: async () => {
      await momo.start();
      return {
        MOMO_PARTNER_CODE: MOMO.partnerCode,
        MOMO_ACCESS_KEY: MOMO.accessKey,
        MOMO_SECRET_KEY: MOMO.secretKey,
        MOMO_ENDPOINT: momo.url,
        MOMO_REDIRECT_URL: 'http://localhost:5173/payment/result/momo',
        MOMO_IPN_URL: 'https://api.example.test/payments/momo/ipn',
        MOMO_REQUEST_TIMEOUT_MS: '1000',
        MOMO_QUERY_TIMEOUT_MS: '1000',
      };
    },
  });
  const prisma = () => h.ctx.db.prisma;

  afterAll(() => momo.stop());
  beforeEach(() => momo.reset());

  async function setup() {
    const a = await h.cinemaWithManager({ rows: 1, cols: 4 });
    const movie = await h.movie({ duration: 100 });
    const show = await h.showtime(a.manager.id, a.cinema.id, {
      movieId: movie.id,
      roomId: a.room.id,
      startsAt: at('2026-12-03', '19:00'),
    });
    return { ...a, show };
  }

  /** A booking whose hold ran out before the gateway answered: EXPIRED, seats given back. */
  async function expiredOnlineBooking(
    show: { id: string; seats: { seatId: string; price: number }[] },
    provider: 'MOMO' | 'SEPAY' = 'MOMO',
  ) {
    const phone = `09${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
    const user = await h.newUser(Role.USER);
    await prisma().user.update({ where: { id: user.id }, data: { phone } });
    const seats = show.seats.slice(0, 2);
    const total = seats.reduce((sum, seat) => sum + seat.price, 0);
    const now = new Date(NOW);
    const booking = await prisma().booking.create({
      data: {
        code: `BK${randomUUID().slice(0, 8).toUpperCase()}`,
        userId: user.id,
        showtimeId: show.id,
        status: 'EXPIRED',
        subtotal: total,
        total,
        expiresAt: now,
        holdUntil: now,
        idempotencyKey: randomUUID(),
        requestHash: 'hash',
      },
    });
    for (const seat of seats) {
      await prisma().bookingSeat.create({
        data: {
          bookingId: booking.id,
          showtimeId: show.id,
          seatId: seat.seatId,
          price: seat.price,
        },
      });
    }
    const payment = await prisma().payment.create({
      data: {
        bookingId: booking.id,
        provider,
        txnRef: `TKF${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
        amount: total,
        status: 'EXPIRED',
        createdAt: now,
        providerRequestId: provider === 'MOMO' ? randomUUID() : null,
      },
    });
    return { user, phone, booking, payment, seats, total };
  }

  const paid = (orderId: string, amount: number) =>
    momo.queryResults.set(orderId, {
      resultCode: 0,
      amount,
      transId: 4_088_000_000 + Math.floor(Math.random() * 999_999),
      payType: 'qr',
      message: 'Thành công.',
    });

  it('lists the cinema’s unfinished payments, searchable by reference, phone or booking code', async () => {
    const a = await setup();
    const b = await setup();
    const mine = await expiredOnlineBooking(a.show);
    await expiredOnlineBooking(b.show);
    const base = `/manager/cinemas/${a.cinema.id}/payment-issues`;

    const all = bodyOf<PaymentIssue[]>(await h.as(a.manager.id, 'get', base));
    expect(all.map((row) => row.paymentId)).toEqual([mine.payment.id]);
    for (const q of [mine.payment.txnRef, mine.phone, mine.booking.code.toLowerCase()]) {
      const res = await h.as(a.manager.id, 'get', `${base}?q=${encodeURIComponent(q)}`);
      expect(bodyOf<PaymentIssue[]>(res).map((row) => row.paymentId)).toEqual([mine.payment.id]);
    }
    const none = await h.as(a.manager.id, 'get', `${base}?q=0000000000`);
    expect(bodyOf<PaymentIssue[]>(none)).toEqual([]);
    const later = await h.as(
      a.manager.id,
      'get',
      `${base}?from=${encodeURIComponent('2026-12-02T00:00:00+07:00')}`,
    );
    expect(bodyOf<PaymentIssue[]>(later)).toEqual([]);

    // Another cinema's manager sees neither the list nor the payment.
    expect((await h.as(b.manager.id, 'get', base)).status).toBe(404);
    const cross = await h.as(
      b.manager.id,
      'post',
      `/manager/cinemas/${b.cinema.id}/payment-issues/${mine.payment.id}/query`,
    );
    expect(cross.status).toBe(404);
  });

  it('gateway says paid and the seats are free: tickets issued through the verified path, audited', async () => {
    const a = await setup();
    const issue = await expiredOnlineBooking(a.show);
    paid(issue.payment.txnRef, issue.total);

    const res = await h.as(
      a.manager.id,
      'post',
      `/manager/cinemas/${a.cinema.id}/payment-issues/${issue.payment.id}/query`,
    );
    expect(res.status).toBe(200);
    const result = bodyOf<PaymentQueryResult>(res);
    expect(result).toMatchObject({
      outcome: 'confirmed',
      receipt: { provider: 'MOMO', resultCode: '0' },
      payment: { status: 'SUCCESS', booking: { status: 'CONFIRMED' } },
    });
    expect(await prisma().ticket.count({ where: { bookingId: issue.booking.id } })).toBe(2);
    const seats = await prisma().showtimeSeat.findMany({
      where: { showtimeId: a.show.id, seatId: { in: issue.seats.map((s) => s.seatId) } },
    });
    expect(seats.every((s) => s.status === 'SOLD' && s.bookingId === issue.booking.id)).toBe(true);
    // The QR goes out the usual way: the confirmation event of the outbox.
    expect(
      await prisma().outboxEvent.count({
        where: { aggregateId: issue.booking.id, type: 'booking.confirmed' },
      }),
    ).toBe(1);
    const audit = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'payment.queried', entityId: issue.payment.id },
    });
    expect(audit).toMatchObject({ cinemaId: a.cinema.id, actorId: a.manager.id });
    expect(await paymentViolations(prisma())).toEqual(NO_PAYMENT_VIOLATIONS);

    // Asking again changes nothing.
    const again = await h.as(
      a.manager.id,
      'post',
      `/manager/cinemas/${a.cinema.id}/payment-issues/${issue.payment.id}/query`,
    );
    expect(bodyOf<PaymentQueryResult>(again).outcome).toBe('already_settled');
    expect(await prisma().ticket.count({ where: { bookingId: issue.booking.id } })).toBe(2);
  });

  it('paid but the seats were sold meanwhile: review, then the manager refunds it (UC-M04)', async () => {
    const a = await setup();
    const issue = await expiredOnlineBooking(a.show);
    const other = await h.newUser(Role.USER);
    await h.webPaidBooking(other.id, a.show.id, [issue.seats[0]!.seatId]);
    paid(issue.payment.txnRef, issue.total);

    const res = await h.as(
      a.manager.id,
      'post',
      `/manager/cinemas/${a.cinema.id}/payment-issues/${issue.payment.id}/query`,
    );
    expect(bodyOf<PaymentQueryResult>(res)).toMatchObject({
      outcome: 'needs_review',
      payment: { status: 'SUCCESS', booking: { status: 'NEEDS_REVIEW' } },
    });
    expect(await prisma().ticket.count({ where: { bookingId: issue.booking.id } })).toBe(0);

    const caseView = await h.as(
      a.manager.id,
      'get',
      `/manager/cinemas/${a.cinema.id}/bookings/${issue.booking.code}`,
    );
    expect(bodyOf<BookingCase>(caseView).refund).toMatchObject({
      allowed: true,
      method: 'PROVIDER',
    });
    const managerEmail = (await prisma().user.findUniqueOrThrow({ where: { id: a.manager.id } }))
      .email;
    const refund = await h.as(a.manager.id, 'post', `/manager/cinemas/${a.cinema.id}/refunds`, {
      bookingCode: issue.booking.code,
      reason: 'TECHNICAL_FAULT',
      managerEmail,
      managerPin: PIN,
    });
    expect(refund.status).toBe(200);
    const booking = await prisma().booking.findUniqueOrThrow({ where: { id: issue.booking.id } });
    expect(booking.status).toBe('REFUNDED');
    const payment = await prisma().payment.findUniqueOrThrow({ where: { id: issue.payment.id } });
    expect(payment.status).toBe('REFUND_REQUIRED');
    // The other customer's seat is untouched.
    const taken = await prisma().showtimeSeat.findUniqueOrThrow({
      where: {
        showtimeId_seatId: { showtimeId: a.show.id, seatId: issue.seats[0]!.seatId },
      },
    });
    expect(taken.status).toBe('SOLD');
  });

  it('4a: gateway says not paid: the receipt comes back and nothing changes', async () => {
    const a = await setup();
    const issue = await expiredOnlineBooking(a.show);
    momo.queryResults.set(issue.payment.txnRef, {
      resultCode: 1006,
      message: 'Người dùng từ chối.',
    });

    const res = await h.as(
      a.manager.id,
      'post',
      `/manager/cinemas/${a.cinema.id}/payment-issues/${issue.payment.id}/query`,
    );
    expect(res.status).toBe(200);
    expect(bodyOf<PaymentQueryResult>(res)).toMatchObject({
      outcome: 'not_paid',
      receipt: { provider: 'MOMO', resultCode: '1006' },
      payment: { status: 'EXPIRED', booking: { status: 'EXPIRED' } },
    });
    expect(await prisma().ticket.count({ where: { bookingId: issue.booking.id } })).toBe(0);
  });

  it('SePay has no status query: 422, nothing asked', async () => {
    const a = await setup();
    const issue = await expiredOnlineBooking(a.show, 'SEPAY');
    const res = await h.as(
      a.manager.id,
      'post',
      `/manager/cinemas/${a.cinema.id}/payment-issues/${issue.payment.id}/query`,
    );
    expect(res.status).toBe(422);
    expect(errorOf(res).code).toBe(PaymentIssueErrorCode.GATEWAY_QUERY_UNSUPPORTED);
    expect(momo.calls('/v2/gateway/api/query')).toHaveLength(0);
  });
});
