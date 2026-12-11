import { PosShiftErrorCode, type PosShiftView, Role } from '@ticketify/shared';
import { randomUUID } from 'node:crypto';
import { bodyOf, errorOf } from '../../support/http';
import { cinemaOpsHarness, PIN, PRICE } from './harness';

const at = (date: string, time: string) => `${date}T${time}:00+07:00`;
const SNACK = 45_000;

/** UC-M08: counter shifts, end-of-day count and close. */
describe('UC-M08 POS shifts and cash reconciliation (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness();
  const prisma = () => h.ctx.db.prisma;

  async function setup() {
    const a = await h.cinemaWithManager({ rows: 2, cols: 5 });
    const managerEmail = (await prisma().user.findUniqueOrThrow({ where: { id: a.manager.id } }))
      .email;
    const movie = await h.movie({ duration: 100 });
    const show = await h.showtime(a.manager.id, a.cinema.id, {
      movieId: movie.id,
      roomId: a.room.id,
      startsAt: at('2026-12-03', '19:00'),
    });
    const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF);
    const combo = await prisma().combo.create({
      data: { name: `Bắp nước ${randomUUID()}`, price: SNACK },
    });
    const snacks = (method: 'CASH' | 'CARD_POS', quantity = 1) =>
      h.as(
        cashier.id,
        'post',
        '/staff/pos/concessions',
        {
          cinemaId: a.cinema.id,
          items: [{ comboId: combo.id, quantity }],
          method,
          ...(method === 'CASH' ? { cashReceived: 1_000_000 } : {}),
        },
        { 'Idempotency-Key': randomUUID() },
      );
    const base = `/manager/cinemas/${a.cinema.id}/pos-shifts`;
    const close = (shiftId: string, body: object) =>
      h.as(a.manager.id, 'post', `${base}/${shiftId}/close`, {
        managerEmail,
        managerPin: PIN,
        ...body,
      });
    return { ...a, managerEmail, show, cashier, snacks, base, close };
  }
  const mine = async (staffId: string) =>
    bodyOf<PosShiftView[]>(await h.as(staffId, 'get', '/staff/pos-shifts'));

  it('the first sale opens a shift; every counter sale of the day lands in it with live totals', async () => {
    const a = await setup();
    expect(await mine(a.cashier.id)).toEqual([]);
    await h.posSale(a.cashier.id, a.show.id, [a.show.seats[0]!.seatId]);
    expect((await a.snacks('CASH', 2)).status).toBe(201);
    expect((await a.snacks('CARD_POS')).status).toBe(201);

    const [shift] = await mine(a.cashier.id);
    expect(shift).toMatchObject({
      status: 'OPEN',
      openingFloat: 0,
      summary: {
        cashSales: PRICE + 2 * SNACK,
        cardSales: SNACK,
        cashRefunds: 0,
        cashSystem: PRICE + 2 * SNACK,
        transactions: 3,
      },
    });
  });

  it('an explicit float, one open shift at a time, and a handed-over shift takes nothing new', async () => {
    const a = await setup();
    const opened = await h.as(a.cashier.id, 'post', '/staff/pos-shifts', {
      cinemaId: a.cinema.id,
      openingFloat: 500_000,
    });
    expect(opened.status).toBe(201);
    const first = bodyOf<PosShiftView>(opened);
    const again = await h.as(a.cashier.id, 'post', '/staff/pos-shifts', {
      cinemaId: a.cinema.id,
      openingFloat: 0,
    });
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe(PosShiftErrorCode.POS_SHIFT_ALREADY_OPEN);

    await a.snacks('CASH');
    const handed = await h.as(a.cashier.id, 'post', `/staff/pos-shifts/${first.id}/request-close`);
    expect(bodyOf<PosShiftView>(handed)).toMatchObject({
      status: 'CLOSE_REQUESTED',
      summary: { cashSystem: 500_000 + SNACK },
    });
    await a.snacks('CASH');
    const shifts = await mine(a.cashier.id);
    expect(shifts).toHaveLength(2);
    const next = shifts.find((shift) => shift.id !== first.id)!;
    expect(next).toMatchObject({ status: 'OPEN', summary: { cashSales: SNACK } });
    expect(shifts.find((shift) => shift.id === first.id)!.summary.cashSales).toBe(SNACK);

    // A seller of another cinema cannot open a till here.
    const b = await h.cinemaWithManager();
    const stranger = await h.staffOf(b.cinema.id, Role.POS_STAFF);
    const refused = await h.as(stranger.id, 'post', '/staff/pos-shifts', {
      cinemaId: a.cinema.id,
      openingFloat: 0,
    });
    expect(refused.status).toBe(403);
  });

  it('6a: a difference needs an explanation; closing stores the count and locks the shift', async () => {
    const a = await setup();
    await h.as(a.cashier.id, 'post', '/staff/pos-shifts', {
      cinemaId: a.cinema.id,
      openingFloat: 200_000,
    });
    await a.snacks('CASH');
    const [shift] = await mine(a.cashier.id);
    const expected = 200_000 + SNACK;

    const unexplained = await a.close(shift!.id, { cashActual: expected - 5_000 });
    expect(unexplained.status).toBe(422);
    expect(errorOf(unexplained)).toMatchObject({
      code: PosShiftErrorCode.POS_SHIFT_DIFF_NEEDS_EXPLANATION,
      details: { diff: -5_000, cashSystem: expected },
    });
    const badPin = await a.close(shift!.id, {
      cashActual: expected,
      managerPin: '000000',
    });
    expect(badPin.status).toBe(403);
    const badNotes = await a.close(shift!.id, {
      cashActual: expected,
      denominations: { '100000': 2 },
    });
    expect(badNotes.status).toBe(400);
    expect(errorOf(badNotes).code).toBe(PosShiftErrorCode.POS_SHIFT_DENOMINATIONS_MISMATCH);

    const closed = await a.close(shift!.id, {
      cashActual: expected - 5_000,
      explanation: 'Thối nhầm cho khách 5.000đ',
    });
    expect(closed.status).toBe(200);
    expect(bodyOf<PosShiftView>(closed)).toMatchObject({
      status: 'CLOSED',
      cashActual: expected - 5_000,
      diff: -5_000,
      explanation: 'Thối nhầm cho khách 5.000đ',
      summary: { cashSystem: expected, cashSales: SNACK },
    });
    const audit = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'pos_shift.closed', entityId: shift!.id },
    });
    expect(audit.cinemaId).toBe(a.cinema.id);
    expect(JSON.stringify(audit)).not.toContain(PIN);

    expect((await a.close(shift!.id, { cashActual: expected })).status).toBe(409);
    // Its transactions are locked: nothing can be moved in or out of it.
    const order = await prisma().concessionOrder.findFirstOrThrow({
      where: { posShiftId: shift!.id },
    });
    await expect(
      prisma().concessionOrder.update({ where: { id: order.id }, data: { posShiftId: null } }),
    ).rejects.toThrow(/closed/);
    // The next sale goes into a new shift.
    await a.snacks('CASH');
    const open = (await mine(a.cashier.id)).filter((s) => s.status === 'OPEN');
    expect(open).toHaveLength(1);
    expect(open[0]!.id).not.toBe(shift!.id);

    // Another cinema's manager sees none of it.
    const b = await h.cinemaWithManager();
    expect((await h.as(b.manager.id, 'get', `${a.base}/${shift!.id}`)).status).toBe(404);
  });

  it('a counter cash refund comes out of the asking seller’s till', async () => {
    const a = await setup();
    const bookingId = await h.posSale(a.cashier.id, a.show.id, [a.show.seats[2]!.seatId]);
    const code = (await prisma().booking.findUniqueOrThrow({ where: { id: bookingId } })).code;
    const asked = await h.as(a.cashier.id, 'post', '/staff/refund-requests', {
      bookingCode: code,
      reason: 'CUSTOMER_CANCEL',
    });
    expect(asked.status).toBe(201);
    const approved = await h.as(
      a.manager.id,
      'post',
      `/manager/cinemas/${a.cinema.id}/refund-requests/${bodyOf<{ id: string }>(asked).id}/approve`,
      { managerEmail: a.managerEmail, managerPin: PIN },
    );
    expect(approved.status).toBe(200);
    const [shift] = await mine(a.cashier.id);
    expect(shift!.summary).toMatchObject({
      cashSales: PRICE,
      cashRefunds: PRICE,
      cashSystem: 0,
      transactions: 2,
    });
    // The manager has no till of their own from it.
    expect(await prisma().posShift.count({ where: { staffId: a.manager.id } })).toBe(0);
  });
});
