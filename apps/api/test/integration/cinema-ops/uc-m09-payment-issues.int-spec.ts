import {
  type BookingCase,
  PaymentIssueErrorCode,
  type PaymentIssue,
  type PaymentQueryResult,
  Role,
} from '@ticketify/shared';
import { randomUUID } from 'node:crypto';
import { bodyOf, errorOf } from '../../support/http';
import {
  deliverSepayWebhook,
  SEPAY_TEST,
  SEPAY_TEST_ENV,
  sepayTransfer,
} from '../../support/sepay';
import { cinemaOpsHarness, NOW, PIN } from './harness';

const at = (date: string, time: string) => `${date}T${time}:00+07:00`;

/**
 * UC-M09: payments that did not finish, for the cinema manager. SePay has no status query: a
 * transfer is recorded by its webhook only, so asking the gateway is refused for an open attempt.
 */
describe('UC-M09 payment issues (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness({ env: () => Promise.resolve({ ...SEPAY_TEST_ENV }) });
  const prisma = () => h.ctx.db.prisma;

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
  async function expiredOnlineBooking(show: {
    id: string;
    seats: { seatId: string; price: number }[];
  }) {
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
        provider: 'SEPAY',
        // A SePay payment code: prefix + 8 digits, as the webhook reads it.
        txnRef: `${SEPAY_TEST.prefix}${String(Math.floor(Math.random() * 100_000_000)).padStart(8, '0')}`,
        amount: total,
        status: 'EXPIRED',
        createdAt: now,
      },
    });
    return { user, phone, booking, payment, seats, total };
  }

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

  it('a settled payment answers what was recorded, audited', async () => {
    const a = await setup();
    const issue = await expiredOnlineBooking(a.show);
    await prisma().payment.update({
      where: { id: issue.payment.id },
      data: { status: 'REFUND_REQUIRED' },
    });

    const res = await h.as(
      a.manager.id,
      'post',
      `/manager/cinemas/${a.cinema.id}/payment-issues/${issue.payment.id}/query`,
    );
    expect(res.status).toBe(200);
    expect(bodyOf<PaymentQueryResult>(res)).toMatchObject({
      outcome: 'already_settled',
      receipt: { provider: 'SEPAY' },
      payment: { status: 'REFUND_REQUIRED' },
    });
    const audit = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'payment.queried', entityId: issue.payment.id },
    });
    expect(audit).toMatchObject({ cinemaId: a.cinema.id, actorId: a.manager.id });
  });

  it('a late transfer after the seats were sold: review, then the manager refunds it (UC-M04)', async () => {
    const a = await setup();
    const issue = await expiredOnlineBooking(a.show);
    const other = await h.newUser(Role.USER);
    await h.webPaidBooking(other.id, a.show.id, [issue.seats[0]!.seatId]);

    const webhook = await deliverSepayWebhook(
      h.ctx.app.getHttpServer(),
      sepayTransfer({ transferContent: issue.payment.txnRef, amount: issue.total }),
      h.clock.now(),
    );
    expect(webhook.status).toBe(200);
    const list = await h.as(
      a.manager.id,
      'get',
      `/manager/cinemas/${a.cinema.id}/payment-issues?q=${issue.payment.txnRef}`,
    );
    expect(bodyOf<PaymentIssue[]>(list)).toMatchObject([
      { paymentId: issue.payment.id, status: 'SUCCESS', booking: { status: 'NEEDS_REVIEW' } },
    ]);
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

  it('an open attempt: SePay has no status query, 422', async () => {
    const a = await setup();
    const issue = await expiredOnlineBooking(a.show);
    const res = await h.as(
      a.manager.id,
      'post',
      `/manager/cinemas/${a.cinema.id}/payment-issues/${issue.payment.id}/query`,
    );
    expect(res.status).toBe(422);
    expect(errorOf(res).code).toBe(PaymentIssueErrorCode.GATEWAY_QUERY_UNSUPPORTED);
  });
});
