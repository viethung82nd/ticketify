import { PosShiftErrorCode, type PosShiftView, Role } from '@ticketify/shared';
import { randomUUID } from 'node:crypto';
import { bodyOf, errorOf } from '../../support/http';
import { cinemaOpsHarness, PIN, PRICE } from './harness';

const at = (date: string, time: string) => `${date}T${time}:00+07:00`;
const SNACK = 45_000;

/** UC-M08: counter shifts, end-of-shift count and close. */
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
    const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
    const combo = await prisma().combo.create({
      data: { name: `Bắp nước ${randomUUID()}`, price: SNACK },
    });
    const snacksBy = (staffId: string, method: 'CASH' | 'CARD_POS', quantity = 1) =>
      h.as(
        staffId,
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
    const snacks = (method: 'CASH' | 'CARD_POS', quantity = 1) =>
      snacksBy(cashier.id, method, quantity);
    const openShift = (staffId: string, openingFloat: number) =>
      h.as(staffId, 'post', '/staff/pos-shifts', { cinemaId: a.cinema.id, openingFloat });
    const handOver = (staffId: string, shiftId: string, body: object) =>
      h.as(staffId, 'post', `/staff/pos-shifts/${shiftId}/request-close`, body);
    const base = `/manager/cinemas/${a.cinema.id}/pos-shifts`;
    const close = (shiftId: string, body: object) =>
      h.as(a.manager.id, 'post', `${base}/${shiftId}/close`, {
        managerEmail,
        managerPin: PIN,
        ...body,
      });
    /** One seat paid by card at the counter. */
    const cardSale = async (staffId: string, seatId: string) => {
      const hold = await h.as(
        staffId,
        'post',
        '/staff/pos/bookings',
        { showtimeId: show.id, seatIds: [seatId] },
        { 'Idempotency-Key': randomUUID() },
      );
      const id = bodyOf<{ id: string }>(hold).id;
      const paid = await h.as(staffId, 'post', `/staff/pos/bookings/${id}/checkout`, {
        method: 'CARD_POS',
      });
      expect(paid.status).toBe(200);
      return id;
    };
    return {
      ...a,
      managerEmail,
      show,
      cashier,
      snacks,
      snacksBy,
      openShift,
      handOver,
      cardSale,
      base,
      close,
    };
  }
  const mine = async (staffId: string) =>
    bodyOf<PosShiftView[]>(await h.as(staffId, 'get', '/staff/pos-shifts'));

  it('nothing sells before the shift is open; then the summary matches every sale to the đồng', async () => {
    const a = await setup();
    expect(await mine(a.cashier.id)).toEqual([]);
    const seat = a.show.seats[0]!.seatId;
    const hold = await h.as(
      a.cashier.id,
      'post',
      '/staff/pos/bookings',
      { showtimeId: a.show.id, seatIds: [seat] },
      { 'Idempotency-Key': randomUUID() },
    );
    expect(hold.status).toBe(409);
    expect(errorOf(hold).code).toBe(PosShiftErrorCode.POS_SHIFT_REQUIRED);
    const snack = await a.snacks('CASH');
    expect(errorOf(snack).code).toBe(PosShiftErrorCode.POS_SHIFT_REQUIRED);
    expect(await prisma().booking.count({ where: { userId: a.cashier.id } })).toBe(0);
    expect(await prisma().concessionOrder.count({ where: { staffId: a.cashier.id } })).toBe(0);
    expect(await mine(a.cashier.id)).toEqual([]);

    expect((await a.openShift(a.cashier.id, 300_000)).status).toBe(201);
    const cashBooking = await h.posSale(a.cashier.id, a.show.id, [seat]);
    await a.cardSale(a.cashier.id, a.show.seats[1]!.seatId);
    expect((await a.snacks('CASH', 2)).status).toBe(201);
    expect((await a.snacks('CARD_POS')).status).toBe(201);

    const [shift] = await mine(a.cashier.id);
    expect(shift).toMatchObject({
      status: 'OPEN',
      openingFloat: 300_000,
      cinemaName: a.cinema.name,
      handover: null,
      summary: {
        ticketOrders: 2,
        ticketRevenue: 2 * PRICE,
        concessionOrders: 2,
        concessionRevenue: 3 * SNACK,
        cashSales: PRICE + 2 * SNACK,
        cardSales: PRICE + SNACK,
        cashRefunds: 0,
        cashSystem: 300_000 + PRICE + 2 * SNACK,
        transactions: 4,
      },
    });
    const code = (await prisma().booking.findUniqueOrThrow({ where: { id: cashBooking } })).code;
    expect(shift!.recent).toHaveLength(4);
    expect(shift!.recent).toContainEqual(
      expect.objectContaining({
        kind: 'TICKET',
        code,
        roomName: a.room.name,
        amount: PRICE,
        method: 'CASH',
      }),
    );
    const snackSales = shift!.recent.filter((sale) => sale.kind === 'CONCESSION');
    expect(snackSales).toHaveLength(2);
    expect(snackSales).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ roomName: null, amount: SNACK, method: 'CARD_POS' }),
        expect.objectContaining({ roomName: null, amount: 2 * SNACK, method: 'CASH' }),
      ]),
    );
  });

  it('one open shift per person (database), and a seller of another cinema cannot open here', async () => {
    const a = await setup();
    expect((await a.openShift(a.cashier.id, 500_000)).status).toBe(201);
    const again = await a.openShift(a.cashier.id, 0);
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe(PosShiftErrorCode.POS_SHIFT_ALREADY_OPEN);
    const b = await h.cinemaWithManager();
    await expect(
      prisma().posShift.create({
        data: {
          cinemaId: b.cinema.id,
          staffId: a.cashier.id,
          openedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      }),
    ).rejects.toThrow();

    const stranger = await h.staffOf(b.cinema.id, Role.POS_STAFF, { shift: false });
    const refused = await a.openShift(stranger.id, 0);
    expect(refused.status).toBe(403);
    // Their own shift at their own cinema does not let them sell here either.
    await h.as(stranger.id, 'post', '/staff/pos-shifts', {
      cinemaId: b.cinema.id,
      openingFloat: 0,
    });
    expect((await a.snacksBy(stranger.id, 'CARD_POS')).status).toBe(403);
  });

  it('ending a shift keeps the count and the variance as they are, audits it, and sells nothing more into it', async () => {
    const a = await setup();
    const first = bodyOf<PosShiftView>(await a.openShift(a.cashier.id, 500_000));
    await a.snacks('CASH');
    const expected = 500_000 + SNACK;

    const handed = await a.handOver(a.cashier.id, first.id, {
      countedCash: expected - 10_000,
      note: 'Thiếu 10.000đ',
    });
    expect(handed.status).toBe(200);
    expect(bodyOf<PosShiftView>(handed)).toMatchObject({
      status: 'CLOSE_REQUESTED',
      summary: { cashSystem: expected },
      handover: {
        countedCash: expected - 10_000,
        expectedCash: expected,
        variance: -10_000,
        note: 'Thiếu 10.000đ',
      },
    });
    const audit = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'pos_shift.handed_over', entityId: first.id },
    });
    expect(audit).toMatchObject({ actorId: a.cashier.id, cinemaId: a.cinema.id });
    expect((await a.handOver(a.cashier.id, first.id, { countedCash: 0 })).status).toBe(409);

    // Nothing more goes into it: a new shift has to be opened to sell.
    expect(errorOf(await a.snacks('CASH')).code).toBe(PosShiftErrorCode.POS_SHIFT_REQUIRED);
    expect((await a.openShift(a.cashier.id, 0)).status).toBe(201);
    expect((await a.snacks('CASH')).status).toBe(201);
    const shifts = await mine(a.cashier.id);
    expect(shifts).toHaveLength(2);
    expect(shifts.find((shift) => shift.id === first.id)!.summary.cashSales).toBe(SNACK);
    expect(shifts.find((shift) => shift.id !== first.id)).toMatchObject({
      status: 'OPEN',
      summary: { cashSales: SNACK, cashSystem: SNACK },
    });
    // A matching count is no variance.
    const second = shifts.find((shift) => shift.id !== first.id)!;
    const even = await a.handOver(a.cashier.id, second.id, { countedCash: SNACK });
    expect(bodyOf<PosShiftView>(even).handover).toMatchObject({ variance: 0, note: null });
  });

  it('two sellers of one cinema each see only their own sales', async () => {
    const a = await setup();
    const other = await h.staffOf(a.cinema.id, Role.POS_STAFF);
    await a.openShift(a.cashier.id, 100_000);
    await a.snacks('CASH', 3);
    // A5, at the end of the row: no single empty seat left (S8).
    await a.cardSale(other.id, a.show.seats[4]!.seatId);
    await a.snacksBy(other.id, 'CASH');

    expect((await mine(a.cashier.id))[0]!.summary).toMatchObject({
      ticketOrders: 0,
      concessionOrders: 1,
      concessionRevenue: 3 * SNACK,
      cashSales: 3 * SNACK,
      cardSales: 0,
      cashSystem: 100_000 + 3 * SNACK,
    });
    expect((await mine(other.id))[0]!.summary).toMatchObject({
      ticketOrders: 1,
      ticketRevenue: PRICE,
      concessionOrders: 1,
      cashSales: SNACK,
      cardSales: PRICE,
      cashSystem: SNACK,
    });
  });

  it('6a: a difference needs an explanation; closing stores the count and locks the shift', async () => {
    const a = await setup();
    await a.openShift(a.cashier.id, 200_000);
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
      summary: { cashSystem: expected, cashSales: SNACK, concessionOrders: 1 },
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
    // The next sale needs a new shift.
    expect(errorOf(await a.snacks('CASH')).code).toBe(PosShiftErrorCode.POS_SHIFT_REQUIRED);

    // Another cinema's manager sees none of it.
    const b = await h.cinemaWithManager();
    expect((await h.as(b.manager.id, 'get', `${a.base}/${shift!.id}`)).status).toBe(404);
  });

  it('a counter cash refund comes out of the asking seller’s till', async () => {
    const a = await setup();
    await a.openShift(a.cashier.id, 0);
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

  it('a shift waiting for the manager does not stop the seller opening the next day’s shift', async () => {
    const a = await setup();
    const first = bodyOf<PosShiftView>(await a.openShift(a.cashier.id, 100_000));
    await a.snacks('CASH');
    await a.handOver(a.cashier.id, first.id, { countedCash: 100_000 + SNACK });

    // Next morning, the manager has not closed it yet.
    h.clock.set('2026-12-02T01:00:00.000Z');
    const next = await a.openShift(a.cashier.id, 50_000);
    expect(next.status).toBe(201);
    expect((await a.snacks('CARD_POS')).status).toBe(201);
    const second = bodyOf<PosShiftView>(next);

    // The manager closes yesterday's shift later: its figures are yesterday's alone.
    const closed = await a.close(first.id, { cashActual: 100_000 + SNACK });
    expect(bodyOf<PosShiftView>(closed)).toMatchObject({
      status: 'CLOSED',
      summary: { cashSystem: 100_000 + SNACK, cardSales: 0, concessionOrders: 1 },
    });
    const today = (await mine(a.cashier.id)).find((shift) => shift.id === second.id)!;
    expect(today).toMatchObject({
      status: 'OPEN',
      summary: { cashSystem: 50_000, cashSales: 0, cardSales: SNACK, concessionOrders: 1 },
    });
  });

  it('a counter refund after the seller ended their shift comes out of the approving manager’s till', async () => {
    const a = await setup();
    const shift = bodyOf<PosShiftView>(await a.openShift(a.cashier.id, 0));
    const bookingId = await h.posSale(a.cashier.id, a.show.id, [a.show.seats[2]!.seatId]);
    const code = (await prisma().booking.findUniqueOrThrow({ where: { id: bookingId } })).code;
    const asked = await h.as(a.cashier.id, 'post', '/staff/refund-requests', {
      bookingCode: code,
      reason: 'CUSTOMER_CANCEL',
    });
    await a.handOver(a.cashier.id, shift.id, { countedCash: PRICE });
    const approved = await h.as(
      a.manager.id,
      'post',
      `/manager/cinemas/${a.cinema.id}/refund-requests/${bodyOf<{ id: string }>(asked).id}/approve`,
      { managerEmail: a.managerEmail, managerPin: PIN },
    );
    expect(approved.status).toBe(200);

    // The seller's handed-over shift is untouched: they no longer hold that cash.
    const [seller] = await mine(a.cashier.id);
    expect(seller!.summary).toMatchObject({ cashSales: PRICE, cashRefunds: 0, cashSystem: PRICE });
    // The manager paid it out: a shift of theirs, opened with no float, owes it.
    const [managers] = await mine(a.manager.id);
    expect(managers).toMatchObject({
      status: 'OPEN',
      openingFloat: 0,
      summary: { cashRefunds: PRICE, cashSystem: -PRICE },
    });
  });
});
