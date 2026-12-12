import {
  ApprovalErrorCode,
  type BookingCase,
  type PosCheckoutResult,
  type PosShiftView,
  ReprintErrorCode,
  Role,
  StaffErrorCode,
  type TicketPrint,
} from '@ticketify/shared';
import { randomUUID } from 'node:crypto';
import { bodyOf, errorOf } from '../../support/http';
import { cinemaOpsHarness, PIN, PRICE } from './harness';

const at = (date: string, time: string) => `${date}T${time}:00+07:00`;

/** UC-M06: reprints and special discounts approved by the manager at the counter. */
describe('UC-M06 reprint and exception approval (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness();
  const prisma = () => h.ctx.db.prisma;

  async function setup() {
    const a = await h.cinemaWithManager({ rows: 2, cols: 4 });
    const managerEmail = (await prisma().user.findUniqueOrThrow({ where: { id: a.manager.id } }))
      .email;
    const movie = await h.movie({ duration: 100 });
    const show = await h.showtime(a.manager.id, a.cinema.id, {
      movieId: movie.id,
      roomId: a.room.id,
      startsAt: at('2026-12-03', '19:00'),
    });
    const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF);
    const bookingId = await h.posSale(cashier.id, show.id, [
      show.seats[0]!.seatId,
      show.seats[1]!.seatId,
    ]);
    return { ...a, managerEmail, show, cashier, bookingId };
  }

  it('first print is free and counted; a second needs the manager; the approved copy is counted and recorded', async () => {
    const a = await setup();
    const first = await h.as(a.cashier.id, 'get', `/staff/bookings/${a.bookingId}/print`);
    expect(first.status).toBe(200);
    const again = await h.as(a.cashier.id, 'get', `/staff/bookings/${a.bookingId}/print`);
    expect(again.status).toBe(409);
    expect(errorOf(again)).toMatchObject({
      code: ReprintErrorCode.REPRINT_NEEDS_APPROVAL,
      details: { printCount: 1 },
    });

    const wrong = await h.as(a.cashier.id, 'post', `/staff/bookings/${a.bookingId}/reprint`, {
      managerEmail: a.managerEmail,
      managerPin: '000000',
      reason: 'Máy in kẹt giấy',
    });
    expect(wrong.status).toBe(403);
    expect(errorOf(wrong).code).toBe(ApprovalErrorCode.MANAGER_PIN_INVALID);

    const ok = await h.as(a.cashier.id, 'post', `/staff/bookings/${a.bookingId}/reprint`, {
      managerEmail: a.managerEmail,
      managerPin: PIN,
      reason: 'Máy in kẹt giấy',
    });
    expect(ok.status).toBe(200);
    const sheet = bodyOf<TicketPrint>(ok);
    // Same tickets, same QR payload: the copy is not a new ticket.
    const original = bodyOf<TicketPrint>(first);
    expect(sheet.tickets.map((t) => t.code)).toEqual(original.tickets.map((t) => t.code));

    const tickets = await prisma().ticket.findMany({ where: { bookingId: a.bookingId } });
    expect(tickets.every((t) => t.printCount === 2)).toBe(true);
    const reprints = await prisma().ticketReprint.findMany({ where: { bookingId: a.bookingId } });
    expect(reprints).toHaveLength(2);
    expect(
      reprints.every((r) => r.approvedById === a.manager.id && r.requestedById === a.cashier.id),
    ).toBe(true);
    expect(reprints[0]!.reason).toBe('Máy in kẹt giấy');
    const audit = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'tickets.reprinted', entityId: a.bookingId },
    });
    expect(audit.cinemaId).toBe(a.cinema.id);
    expect(JSON.stringify(audit)).not.toContain(PIN);

    const caseView = await h.as(
      a.manager.id,
      'get',
      `/manager/cinemas/${a.cinema.id}/bookings/${(await prisma().booking.findUniqueOrThrow({ where: { id: a.bookingId } })).code}`,
    );
    expect(bodyOf<BookingCase>(caseView).tickets.map((t) => t.printCount)).toEqual([2, 2]);
  });

  it('3a: a checked-in ticket is never reprinted; the warning carries the time', async () => {
    const a = await setup();
    await h.as(a.cashier.id, 'get', `/staff/bookings/${a.bookingId}/print`);
    const scannedAt = new Date(at('2026-12-03', '18:50'));
    const ticket = await prisma().ticket.findFirstOrThrow({ where: { bookingId: a.bookingId } });
    await prisma().ticket.update({
      where: { id: ticket.id },
      data: { status: 'CHECKED_IN', checkedInAt: scannedAt },
    });
    const res = await h.as(a.cashier.id, 'post', `/staff/bookings/${a.bookingId}/reprint`, {
      managerEmail: a.managerEmail,
      managerPin: PIN,
      reason: 'Khách làm mất vé',
    });
    expect(res.status).toBe(409);
    expect(errorOf(res)).toMatchObject({
      code: ReprintErrorCode.TICKET_CHECKED_IN,
      details: { checkedInAt: scannedAt.toISOString(), ticketCodes: [ticket.code] },
    });
    expect(await prisma().ticketReprint.count({ where: { bookingId: a.bookingId } })).toBe(0);
  });

  it('the manager of another cinema cannot approve; a cashier of another cinema cannot ask', async () => {
    const a = await setup();
    const b = await h.cinemaWithManager();
    const otherEmail = (await prisma().user.findUniqueOrThrow({ where: { id: b.manager.id } }))
      .email;
    await h.as(a.cashier.id, 'get', `/staff/bookings/${a.bookingId}/print`);
    const res = await h.as(a.cashier.id, 'post', `/staff/bookings/${a.bookingId}/reprint`, {
      managerEmail: otherEmail,
      managerPin: PIN,
      reason: 'Thử duyệt chéo',
    });
    expect(res.status).toBe(403);
    const cashierB = await h.staffOf(b.cinema.id, Role.POS_STAFF);
    const cross = await h.as(cashierB.id, 'post', `/staff/bookings/${a.bookingId}/reprint`, {
      managerEmail: a.managerEmail,
      managerPin: PIN,
      reason: 'Thử in chéo',
    });
    expect(cross.status).toBe(403);
  });

  describe('special discount at the counter', () => {
    async function hold(a: Awaited<ReturnType<typeof setup>>) {
      const res = await h.as(
        a.cashier.id,
        'post',
        '/staff/pos/bookings',
        { showtimeId: a.show.id, seatIds: [a.show.seats[4]!.seatId] },
        { 'Idempotency-Key': randomUUID() },
      );
      return bodyOf<{ id: string }>(res).id;
    }
    const checkout = (a: Awaited<ReturnType<typeof setup>>, id: string, extra: object) =>
      h.as(a.cashier.id, 'post', `/staff/pos/bookings/${id}/checkout`, {
        method: 'CASH',
        cashReceived: 500_000,
        ...extra,
      });

    it('applied with the manager PIN, audited; refused when larger than the total or with a wrong PIN', async () => {
      const a = await setup();
      const id = await hold(a);
      const tooMuch = await checkout(a, id, {
        managerDiscount: {
          amount: PRICE + 1,
          reason: 'Khiếu nại',
          managerEmail: a.managerEmail,
          managerPin: PIN,
        },
      });
      expect(tooMuch.status).toBe(422);
      expect(errorOf(tooMuch).code).toBe(StaffErrorCode.DISCOUNT_TOO_LARGE);
      const badPin = await checkout(a, id, {
        managerDiscount: {
          amount: 20_000,
          reason: 'Khiếu nại',
          managerEmail: a.managerEmail,
          managerPin: '999999',
        },
      });
      expect(badPin.status).toBe(403);

      const ok = await checkout(a, id, {
        managerDiscount: {
          amount: 20_000,
          reason: 'Khiếu nại suất trước',
          managerEmail: a.managerEmail,
          managerPin: PIN,
        },
      });
      expect(ok.status).toBe(200);
      const result = bodyOf<PosCheckoutResult>(ok);
      expect(result.booking.total).toBe(PRICE - 20_000);
      expect(result.change).toBe(500_000 - (PRICE - 20_000));
      const audit = await prisma().auditLog.findFirstOrThrow({
        where: { action: 'pos.discount_approved', entityId: id },
      });
      expect(audit.after).toMatchObject({ discount: 20_000, approverId: a.manager.id });
      expect(audit.note).toBe('Khiếu nại suất trước');
    });

    it('up to 100% with a reason and the PIN of this cinema’s manager; the shift shows it', async () => {
      const a = await setup();
      const id = await hold(a);
      const approval = { managerEmail: a.managerEmail, managerPin: PIN, amount: PRICE };

      // The reason is checked by the server: missing or blank is a 400, nothing is sold.
      for (const reason of [undefined, '   ']) {
        const refused = await checkout(a, id, { managerDiscount: { ...approval, reason } });
        expect(refused.status).toBe(400);
        expect(errorOf(refused).code).toBe('VALIDATION_FAILED');
      }
      // Another cinema's manager cannot approve it.
      const b = await h.cinemaWithManager();
      const otherEmail = (await prisma().user.findUniqueOrThrow({ where: { id: b.manager.id } }))
        .email;
      const stranger = await checkout(a, id, {
        managerDiscount: { ...approval, managerEmail: otherEmail, reason: 'Khách quen' },
      });
      expect(stranger.status).toBe(403);
      expect((await prisma().booking.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');

      const free = await checkout(a, id, {
        managerDiscount: { ...approval, reason: 'Bù suất chiếu lỗi hôm qua' },
      });
      expect(free.status).toBe(200);
      const result = bodyOf<PosCheckoutResult>(free);
      expect(result.booking).toMatchObject({ status: 'CONFIRMED', discount: PRICE, total: 0 });
      expect(result.change).toBe(500_000);
      expect(await prisma().payment.findFirstOrThrow({ where: { bookingId: id } })).toMatchObject({
        amount: 0,
        status: 'SUCCESS',
      });
      const audit = await prisma().auditLog.findFirstOrThrow({
        where: { action: 'pos.discount_approved', entityId: id },
      });
      expect(audit).toMatchObject({
        note: 'Bù suất chiếu lỗi hôm qua',
        before: { total: PRICE },
        after: { total: 0, discount: PRICE, approverId: a.manager.id },
      });

      // The shift: the earlier full-price sale and this one, PRICE given away on one order.
      const [shift] = bodyOf<PosShiftView[]>(await h.as(a.cashier.id, 'get', '/staff/pos-shifts'));
      expect(shift!.summary).toMatchObject({
        ticketOrders: 2,
        ticketRevenue: 2 * PRICE,
        managerDiscount: PRICE,
        managerDiscountOrders: 1,
      });
      const code = (await prisma().booking.findUniqueOrThrow({ where: { id } })).code;
      expect(shift!.recent.find((sale) => sale.code === code)).toMatchObject({
        amount: 0,
        managerDiscount: PRICE,
      });
      expect(shift!.recent.find((sale) => sale.code !== code)).toMatchObject({
        managerDiscount: 0,
      });
    });
  });
});
