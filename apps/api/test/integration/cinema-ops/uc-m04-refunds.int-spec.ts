import { randomUUID } from 'node:crypto';
import {
  ApprovalErrorCode,
  type BookingCase,
  RefundErrorCode,
  type RefundRequestView,
  Role,
} from '@ticketify/shared';
import { bookingChangedPayloadSchema } from '../../../src/infra/outbox/outbox-payloads';
import { bodyOf, errorOf } from '../../support/http';
import { cinemaOpsHarness, NOW, PIN } from './harness';

const at = (date: string, time: string) => `${date}T${time}:00+07:00`;

/** UC-M04: refunds asked at the counter and approved by the manager with their PIN. */
describe('UC-M04 refund approval (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness();
  const prisma = () => h.ctx.db.prisma;

  async function setup() {
    const a = await h.cinemaWithManager({ rows: 2, cols: 4 });
    const movie = await h.movie({ duration: 100 });
    const show = await h.showtime(a.manager.id, a.cinema.id, {
      movieId: movie.id,
      roomId: a.room.id,
      startsAt: at('2026-12-03', '19:00'),
    });
    const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF);
    const base = `/manager/cinemas/${a.cinema.id}`;
    const manager = (method: 'get' | 'post', path: string, body?: object) =>
      h.as(a.manager.id, method, `${base}${path}`, body);
    const codeOf = async (bookingId: string) =>
      (await prisma().booking.findUniqueOrThrow({ where: { id: bookingId } })).code;
    return { ...a, managerId: a.manager.id, movie, show, cashier, manager, codeOf };
  }

  it('counter booking: requested by POS, approved with the PIN → REFUNDED, tickets VOID, seats free, cash back', async () => {
    const a = await setup();
    const seats = a.show.seats.slice(0, 2).map((s) => s.seatId);
    const bookingId = await h.posSale(a.cashier.id, a.show.id, seats);
    const code = await a.codeOf(bookingId);

    const asked = await h.as(a.cashier.id, 'post', '/staff/refund-requests', {
      bookingCode: code,
      reason: 'POS_MISTAKE',
      note: 'Bấm nhầm suất',
    });
    expect(asked.status).toBe(201);
    const request = bodyOf<RefundRequestView>(asked);
    expect(request).toMatchObject({ status: 'PENDING', reason: 'POS_MISTAKE' });

    const caseRes = await a.manager('get', `/bookings/${code}`);
    expect(bodyOf<BookingCase>(caseRes).refund).toEqual({
      allowed: true,
      needsException: false,
      method: 'COUNTER',
      pendingRequestId: request.id,
    });

    const res = await a.manager('post', `/refund-requests/${request.id}/approve`, {
      managerPin: PIN,
    });
    expect(res.status).toBe(200);
    expect(bodyOf<RefundRequestView>(res)).toMatchObject({
      status: 'APPROVED',
      method: 'COUNTER',
      policyException: false,
      booking: { status: 'REFUNDED' },
    });
    const booking = await prisma().booking.findUniqueOrThrow({
      where: { id: bookingId },
      include: { tickets: true, payments: true },
    });
    expect(booking.status).toBe('REFUNDED');
    expect(booking.tickets.every((t) => t.status === 'VOID')).toBe(true);
    expect(booking.payments.map((p) => p.status)).toEqual(['REFUNDED']);
    const freed = await prisma().showtimeSeat.findMany({
      where: { showtimeId: a.show.id, seatId: { in: seats } },
    });
    expect(freed.every((s) => s.status === 'AVAILABLE' && s.bookingId === null)).toBe(true);
    // Counter bookings belong to the seller: no customer notification.
    expect(
      await prisma().outboxEvent.count({
        where: { aggregateId: bookingId, type: 'booking.changed' },
      }),
    ).toBe(0);
    const audit = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'refund.approved', entityId: request.id },
    });
    expect(audit.cinemaId).toBe(a.cinema.id);
    expect(JSON.stringify(audit)).not.toContain(PIN);

    // The voided ticket no longer enters.
    const again = await a.manager('post', `/refunds`, {
      bookingCode: code,
      reason: 'OTHER',
      managerPin: PIN,
    });
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe(RefundErrorCode.BOOKING_NOT_REFUNDABLE);
  });

  it('online booking refunded by the manager: gateway payment → REFUND_REQUIRED, points back, stock back, customer told', async () => {
    const a = await setup();
    const customer = await h.newUser(Role.USER);
    const { booking, payment } = await h.webPaidBooking(customer.id, a.show.id, [
      a.show.seats[0]!.seatId,
    ]);
    // Points the confirmation earned, partly spent since.
    await prisma().loyaltyPointLedger.create({
      data: { userId: customer.id, delta: 80, reason: 'EARN', bookingId: booking.id },
    });
    await prisma().user.update({
      where: { id: customer.id },
      data: { pointsBalance: 50, lifetimeSpend: booking.total },
    });
    // Combo units the booking consumed at this cinema.
    const product = await prisma().product.create({ data: { name: `Bắp ${randomUUID()}` } });
    await prisma().productStock.create({
      data: { productId: product.id, cinemaId: a.cinema.id, quantity: 10 },
    });
    await prisma().bookingStockReservation.create({
      data: { bookingId: booking.id, productId: product.id, quantity: 2, status: 'CONSUMED' },
    });

    const res = await a.manager('post', '/refunds', {
      bookingCode: booking.code,
      reason: 'CUSTOMER_CANCEL',
      managerPin: PIN,
    });
    expect(res.status).toBe(200);
    expect(bodyOf<RefundRequestView>(res)).toMatchObject({
      method: 'PROVIDER',
      amount: payment.amount,
      pointsReversed: 50,
      stockReturned: true,
    });
    expect((await prisma().payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe(
      'REFUND_REQUIRED',
    );
    const user = await prisma().user.findUniqueOrThrow({ where: { id: customer.id } });
    expect(user).toMatchObject({ pointsBalance: 0, lifetimeSpend: 0 });
    expect(
      (
        await prisma().productStock.findUniqueOrThrow({
          where: { productId_cinemaId: { productId: product.id, cinemaId: a.cinema.id } },
        })
      ).quantity,
    ).toBe(12);
    const event = await prisma().outboxEvent.findFirstOrThrow({
      where: { aggregateId: booking.id, type: 'booking.changed' },
    });
    expect(bookingChangedPayloadSchema.parse(event.payload)).toMatchObject({ change: 'REFUNDED' });
  });

  it('a wrong PIN changes nothing (403)', async () => {
    const a = await setup();
    const bookingId = await h.posSale(a.cashier.id, a.show.id, [a.show.seats[0]!.seatId]);
    const res = await a.manager('post', '/refunds', {
      bookingCode: await a.codeOf(bookingId),
      reason: 'OTHER',
      managerPin: '000000',
    });
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe(ApprovalErrorCode.MANAGER_PIN_INVALID);
    expect((await prisma().booking.findUniqueOrThrow({ where: { id: bookingId } })).status).toBe(
      'CONFIRMED',
    );
  });

  it('2a: after the start, refused without an exception reason; TECHNICAL_FAULT or a reason passes, flagged', async () => {
    const a = await setup();
    const b1 = await h.posSale(a.cashier.id, a.show.id, [a.show.seats[0]!.seatId]);
    const b2 = await h.posSale(a.cashier.id, a.show.id, [a.show.seats[1]!.seatId]);
    // Cash goes back from the manager's own till at a counter.
    expect((await h.openCounterTill(a.managerId, a.cinema.id)).status).toBe(201);
    h.clock.set(new Date(at('2026-12-03', '19:30')));

    const refused = await a.manager('post', '/refunds', {
      bookingCode: await a.codeOf(b1),
      reason: 'CUSTOMER_CANCEL',
      managerPin: PIN,
    });
    expect(refused.status).toBe(422);
    expect(errorOf(refused).code).toBe(RefundErrorCode.REFUND_POLICY_VIOLATION);
    // The request written in the same step rolled back with it.
    expect(await prisma().refundRequest.count({ where: { bookingId: b1 } })).toBe(0);

    const withReason = await a.manager('post', '/refunds', {
      bookingCode: await a.codeOf(b1),
      reason: 'CUSTOMER_CANCEL',
      managerPin: PIN,
      exceptionReason: 'Khách cấp cứu, có giấy viện',
    });
    expect(withReason.status).toBe(200);
    expect(bodyOf<RefundRequestView>(withReason)).toMatchObject({
      policyException: true,
      exceptionReason: 'Khách cấp cứu, có giấy viện',
    });
    const fault = await a.manager('post', '/refunds', {
      bookingCode: await a.codeOf(b2),
      reason: 'TECHNICAL_FAULT',
      managerPin: PIN,
    });
    expect(fault.status).toBe(200);
    expect(bodyOf<RefundRequestView>(fault).policyException).toBe(false);
    h.clock.set(NOW);
  });

  it('one pending request per booking; reject keeps the booking', async () => {
    const a = await setup();
    const code = await a.codeOf(
      await h.posSale(a.cashier.id, a.show.id, [a.show.seats[0]!.seatId]),
    );
    const body = { bookingCode: code, reason: 'CUSTOMER_CANCEL' };
    const first = await h.as(a.cashier.id, 'post', '/staff/refund-requests', body);
    const second = await h.as(a.cashier.id, 'post', '/staff/refund-requests', body);
    expect(second.status).toBe(409);
    expect(errorOf(second).code).toBe(RefundErrorCode.REFUND_ALREADY_REQUESTED);
    const id = bodyOf<RefundRequestView>(first).id;
    const rejected = await a.manager('post', `/refund-requests/${id}/reject`, {
      note: 'Quá hạn chính sách',
    });
    expect(bodyOf<RefundRequestView>(rejected)).toMatchObject({
      status: 'REJECTED',
      booking: { status: 'CONFIRMED' },
    });
    const list = await a.manager('get', '/refund-requests?status=REJECTED');
    expect(bodyOf<RefundRequestView[]>(list).map((r) => r.id)).toEqual([id]);
  });

  it('two approvals at once: one refund only', async () => {
    const a = await setup();
    const code = await a.codeOf(
      await h.posSale(a.cashier.id, a.show.id, [a.show.seats[0]!.seatId]),
    );
    const id = bodyOf<RefundRequestView>(
      await h.as(a.cashier.id, 'post', '/staff/refund-requests', {
        bookingCode: code,
        reason: 'OTHER',
      }),
    ).id;
    const results = await Promise.all(
      [1, 2].map(() => a.manager('post', `/refund-requests/${id}/approve`, { managerPin: PIN })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
    expect(await prisma().refundRequest.count({ where: { status: 'APPROVED' } })).toBeGreaterThan(
      0,
    );
  });

  it('scope: staff of another cinema, the manager of another cinema and customers are kept out', async () => {
    const a = await setup();
    const b = await h.cinemaWithManager();
    const code = await a.codeOf(
      await h.posSale(a.cashier.id, a.show.id, [a.show.seats[0]!.seatId]),
    );
    const otherCashier = await h.staffOf(b.cinema.id, Role.POS_STAFF);
    const staff = await h.as(otherCashier.id, 'post', '/staff/refund-requests', {
      bookingCode: code,
      reason: 'OTHER',
    });
    expect([403, 404]).toContain(staff.status);

    const viaTheirs = await h.as(
      b.manager.id,
      'get',
      `/manager/cinemas/${b.cinema.id}/bookings/${code}`,
    );
    expect(viaTheirs.status).toBe(404);
    const viaOurs = await h.as(
      b.manager.id,
      'get',
      `/manager/cinemas/${a.cinema.id}/bookings/${code}`,
    );
    expect(viaOurs.status).toBe(404);
    // The other manager's PIN on our cinema is not an approval.
    const pin = await h.as(b.manager.id, 'post', `/manager/cinemas/${b.cinema.id}/refunds`, {
      bookingCode: code,
      reason: 'OTHER',
      managerPin: PIN,
    });
    expect(pin.status).toBe(404);
    const customer = await h.newUser(Role.USER);
    expect(
      (
        await h.as(customer.id, 'post', '/staff/refund-requests', {
          bookingCode: code,
          reason: 'OTHER',
        })
      ).status,
    ).toBe(403);
  });
});
