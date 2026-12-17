import {
  type Counter,
  type PosShiftView,
  PosShiftErrorCode,
  Role,
  type TillOptions,
} from '@ticketify/shared';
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
    await h.rosterNow(a.cinema.id, cashier.id);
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
    /** Every new cinema has counters Q01 and Q02 (trigger cinemas_default_counters). */
    const counterOf = async (code = 'Q01') =>
      (await prisma().counter.findFirstOrThrow({ where: { cinemaId: a.cinema.id, code } })).id;
    const openShift = async (staffId: string, openingFloat: number, code = 'Q01') =>
      h.as(staffId, 'post', '/staff/pos-shifts', {
        cinemaId: a.cinema.id,
        counterId: await counterOf(code),
        openingFloat,
      });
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
      counterOf,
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
    await h.rosterNow(b.cinema.id, stranger.id);
    const refused = await a.openShift(stranger.id, 0);
    expect(refused.status).toBe(403);
    // Their own shift at their own cinema does not let them sell here either.
    await h.as(stranger.id, 'post', '/staff/pos-shifts', {
      cinemaId: b.cinema.id,
      openingFloat: 0,
    });
    expect((await a.snacksBy(stranger.id, 'CARD_POS')).status).toBe(403);
  });

  it('a POS_STAFF opens a till only inside a roster assignment, which the till remembers and which then cannot be cancelled', async () => {
    const a = await setup();
    const unrostered = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
    const refused = await a.openShift(unrostered.id, 0);
    expect(refused.status).toBe(409);
    expect(errorOf(refused).code).toBe(PosShiftErrorCode.SHIFT_ASSIGNMENT_REQUIRED);

    // Rostered, but cancelled, or for a shift that has not started yet: still refused.
    const cancelled = await h.rosterNow(a.cinema.id, unrostered.id);
    await prisma().staffShift.update({
      where: { id: cancelled.id },
      data: { status: 'CANCELLED', cancelledAt: h.clock.now() },
    });
    const evening = await prisma().shiftTemplate.findFirstOrThrow({
      where: { cinemaId: a.cinema.id, name: 'Tối' },
    });
    await prisma().staffShift.create({
      data: {
        cinemaId: a.cinema.id,
        userId: unrostered.id,
        shiftId: evening.id,
        date: new Date('2026-12-01'),
        startAt: new Date('2026-12-01T11:00:00.000Z'),
        endAt: new Date('2026-12-01T18:00:00.000Z'),
      },
    });
    expect(errorOf(await a.openShift(unrostered.id, 0)).code).toBe(
      PosShiftErrorCode.SHIFT_ASSIGNMENT_REQUIRED,
    );
    expect(await prisma().posShift.count({ where: { staffId: unrostered.id } })).toBe(0);

    const assignment = await h.rosterNow(a.cinema.id, unrostered.id);
    const opened = await a.openShift(unrostered.id, 0);
    expect(opened.status).toBe(201);
    const till = await prisma().posShift.findUniqueOrThrow({
      where: { id: bodyOf<PosShiftView>(opened).id },
    });
    expect(till.shiftAssignmentId).toBe(assignment.id);

    const cancel = await h.as(a.manager.id, 'patch', `/manager/cinemas/${a.cinema.id}/shifts`, {
      weekStart: '2026-11-30',
      add: [],
      cancel: [{ userId: unrostered.id, date: '2026-12-01', shiftId: assignment.shiftId }],
    });
    expect(cancel.status).toBe(422);
    expect(errorOf(cancel).details).toEqual({
      errors: [expect.objectContaining({ action: 'cancel', reason: 'IN_USE' })],
    });
    expect(
      (await prisma().staffShift.findUniqueOrThrow({ where: { id: assignment.id } })).status,
    ).toBe('ACTIVE');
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
    // Q01 keeps the handed-over cash until a manager closes it: the new shift opens at Q02.
    expect((await a.openShift(a.cashier.id, 0, 'Q02')).status).toBe(201);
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
    await h.rosterNow(a.cinema.id, a.cashier.id, '2026-12-02');
    const next = await a.openShift(a.cashier.id, 50_000, 'Q02');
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

  it('a cash refund after the seller ended their shift needs the manager’s own till at a counter', async () => {
    const a = await setup();
    const shift = bodyOf<PosShiftView>(await a.openShift(a.cashier.id, 0));
    const bookingId = await h.posSale(a.cashier.id, a.show.id, [a.show.seats[2]!.seatId]);
    const code = (await prisma().booking.findUniqueOrThrow({ where: { id: bookingId } })).code;
    const asked = await h.as(a.cashier.id, 'post', '/staff/refund-requests', {
      bookingCode: code,
      reason: 'CUSTOMER_CANCEL',
    });
    await a.handOver(a.cashier.id, shift.id, { countedCash: PRICE });
    const approve = () =>
      h.as(
        a.manager.id,
        'post',
        `/manager/cinemas/${a.cinema.id}/refund-requests/${bodyOf<{ id: string }>(asked).id}/approve`,
        { managerEmail: a.managerEmail, managerPin: PIN },
      );

    // Nobody has a till at a counter: refused, no till opened for it, nothing changed.
    const refused = await approve();
    expect(refused.status).toBe(409);
    expect(errorOf(refused)).toMatchObject({
      code: PosShiftErrorCode.CASH_TILL_REQUIRED,
      message: 'Hoàn tiền mặt cần một ca quầy đang mở. Hãy mở ca tại một quầy rồi duyệt lại.',
    });
    expect(await prisma().posShift.count({ where: { staffId: a.manager.id } })).toBe(0);
    expect((await prisma().booking.findUniqueOrThrow({ where: { id: bookingId } })).status).toBe(
      'CONFIRMED',
    );

    // The manager opens a till at a counter (Q01 still holds the seller's handed-over cash).
    expect((await a.openShift(a.manager.id, 0, 'Q02')).status).toBe(201);
    expect((await approve()).status).toBe(200);

    // The seller's handed-over shift is untouched: they no longer hold that cash.
    const [seller] = await mine(a.cashier.id);
    expect(seller!.summary).toMatchObject({ cashSales: PRICE, cashRefunds: 0, cashSystem: PRICE });
    // The manager paid it out of the drawer of Q02.
    const [managers] = await mine(a.manager.id);
    expect(managers).toMatchObject({
      status: 'OPEN',
      counter: { code: 'Q02' },
      summary: { cashRefunds: PRICE, cashSystem: -PRICE },
    });
  });

  it('a card refund with no till anywhere still opens the manager’s till by itself, without a counter; cash then needs a counter', async () => {
    const a = await setup();
    await a.openShift(a.cashier.id, 0);
    const card = await a.cardSale(a.cashier.id, a.show.seats[4]!.seatId);
    const cash = await h.posSale(a.cashier.id, a.show.id, [a.show.seats[3]!.seatId]);
    const codeOf = async (id: string) =>
      (await prisma().booking.findUniqueOrThrow({ where: { id } })).code;
    const [till] = await mine(a.cashier.id);
    await a.close(till!.id, { cashActual: PRICE });
    const refundNow = async (bookingId: string) =>
      h.as(a.manager.id, 'post', `/manager/cinemas/${a.cinema.id}/refunds`, {
        bookingCode: await codeOf(bookingId),
        reason: 'CUSTOMER_CANCEL',
        managerEmail: a.managerEmail,
        managerPin: PIN,
      });

    expect((await refundNow(card)).status).toBe(200);
    const [managers] = await mine(a.manager.id);
    expect(managers).toMatchObject({
      status: 'OPEN',
      openingFloat: 0,
      // Opened by itself for the manager: no counter, no roster assignment, no overtime limit.
      counter: null,
      assignment: null,
      sellUntil: null,
    });
    // That till has no drawer: cash is not paid out of it.
    const refused = await refundNow(cash);
    expect(errorOf(refused).code).toBe(PosShiftErrorCode.CASH_TILL_REQUIRED);
    expect((await prisma().booking.findUniqueOrThrow({ where: { id: cash } })).status).toBe(
      'CONFIRMED',
    );
  });

  describe('counters', () => {
    const options = async (staffId: string, cinemaId: string) =>
      bodyOf<TillOptions>(
        await h.as(staffId, 'get', `/staff/pos-shifts/options?cinemaId=${cinemaId}`),
      );

    it('a till opens at an active, free counter of its cinema; the form shows the assignment and who holds each counter', async () => {
      const a = await setup();
      const before = await options(a.cashier.id, a.cinema.id);
      expect(before.assignment).toMatchObject({
        shiftName: 'Sáng',
        date: '2026-12-01',
        startAt: '2026-12-01T01:00:00.000Z',
        endAt: '2026-12-01T07:00:00.000Z',
      });
      expect(before.counters.map((c) => [c.code, c.name, c.heldBy])).toEqual([
        ['Q01', 'Quầy 1', null],
        ['Q02', 'Quầy 2', null],
      ]);

      const opened = await a.openShift(a.cashier.id, 0);
      expect(opened.status).toBe(201);
      expect(bodyOf<PosShiftView>(opened)).toMatchObject({
        counter: { code: 'Q01', name: 'Quầy 1' },
        assignment: { shiftName: 'Sáng', endAt: '2026-12-01T07:00:00.000Z' },
        // end 14:00 + 30 min of grace (cinemas.overtime_grace_minutes default).
        sellUntil: '2026-12-01T07:30:00.000Z',
      });

      const other = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
      await h.rosterNow(a.cinema.id, other.id);
      const taken = await a.openShift(other.id, 0, 'Q01');
      expect(taken.status).toBe(409);
      expect(errorOf(taken)).toMatchObject({
        code: PosShiftErrorCode.COUNTER_BUSY,
        details: { heldBy: a.cashier.fullName },
      });
      expect((await options(other.id, a.cinema.id)).counters[0]!.heldBy).toBe(a.cashier.fullName);

      // A counter of another cinema is not one of this cinema's.
      const b = await h.cinemaWithManager();
      const foreign = await prisma().counter.findFirstOrThrow({ where: { cinemaId: b.cinema.id } });
      const wrong = await h.as(other.id, 'post', '/staff/pos-shifts', {
        cinemaId: a.cinema.id,
        counterId: foreign.id,
        openingFloat: 0,
      });
      expect(errorOf(wrong).code).toBe(PosShiftErrorCode.COUNTER_NOT_FOUND);

      // Switched off: not offered, refused; one with a till open cannot be switched off.
      const counters = `/manager/cinemas/${a.cinema.id}/counters`;
      const q01 = await a.counterOf('Q01');
      const q02 = await a.counterOf('Q02');
      const busy = await h.as(a.manager.id, 'patch', `${counters}/${q01}`, { isActive: false });
      expect(errorOf(busy).code).toBe(PosShiftErrorCode.COUNTER_IN_USE);
      expect(
        (await h.as(a.manager.id, 'patch', `${counters}/${q02}`, { isActive: false })).status,
      ).toBe(200);
      expect((await options(other.id, a.cinema.id)).counters.map((c) => c.code)).toEqual(['Q01']);
      expect(errorOf(await a.openShift(other.id, 0, 'Q02')).code).toBe(
        PosShiftErrorCode.COUNTER_INACTIVE,
      );
      await h.as(a.manager.id, 'patch', `${counters}/${q02}`, { isActive: true });
      expect(bodyOf<PosShiftView>(await a.openShift(other.id, 0, 'Q02')).counter?.code).toBe('Q02');

      // The manager's list shows the counter and filters by it.
      const listed = bodyOf<PosShiftView[]>(
        await h.as(a.manager.id, 'get', `${a.base}?counterId=${q02}`),
      );
      expect(listed.map((till) => [till.staff.id, till.counter?.code])).toEqual([
        [other.id, 'Q02'],
      ]);

      // The database keeps one OPEN till per counter even if the service were bypassed.
      const third = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
      await expect(
        prisma().posShift.create({
          data: {
            cinemaId: a.cinema.id,
            staffId: third.id,
            counterId: q01,
            openedAt: h.clock.now(),
          },
        }),
      ).rejects.toThrow();
    });

    it('a handed-over till keeps its counter until a manager closes it', async () => {
      const a = await setup();
      const first = bodyOf<PosShiftView>(await a.openShift(a.cashier.id, 0));
      await a.snacks('CASH');
      expect((await a.handOver(a.cashier.id, first.id, { countedCash: SNACK })).status).toBe(200);

      // Its cash is still in the drawer of Q01: nobody else opens there.
      const other = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
      await h.rosterNow(a.cinema.id, other.id);
      const taken = await a.openShift(other.id, 0, 'Q01');
      expect(taken.status).toBe(409);
      expect(errorOf(taken)).toMatchObject({
        code: PosShiftErrorCode.COUNTER_BUSY,
        message: `Quầy Q01 đang chờ quản lý chốt ca của ${a.cashier.fullName}. Chọn quầy khác.`,
        details: { heldBy: a.cashier.fullName, awaitingClose: true },
      });
      expect((await options(other.id, a.cinema.id)).counters[0]).toMatchObject({
        code: 'Q01',
        heldBy: a.cashier.fullName,
        awaitingClose: true,
      });
      // Not switched off either, and the database refuses a second till there.
      const q01 = await a.counterOf('Q01');
      const off = await h.as(
        a.manager.id,
        'patch',
        `/manager/cinemas/${a.cinema.id}/counters/${q01}`,
        {
          isActive: false,
        },
      );
      expect(errorOf(off)).toMatchObject({
        code: PosShiftErrorCode.COUNTER_IN_USE,
        message: 'Quầy đang có ca chưa chốt. Chốt hoặc đóng hộ ca đó trước khi tắt quầy.',
      });
      await expect(
        prisma().posShift.create({
          data: {
            cinemaId: a.cinema.id,
            staffId: other.id,
            counterId: q01,
            openedAt: h.clock.now(),
          },
        }),
      ).rejects.toThrow();

      // Closed by the manager: Q01 is free again.
      expect((await a.close(first.id, { cashActual: SNACK })).status).toBe(200);
      expect((await options(other.id, a.cinema.id)).counters[0]).toMatchObject({
        heldBy: null,
        awaitingClose: false,
      });
      expect(bodyOf<PosShiftView>(await a.openShift(other.id, 0, 'Q01')).counter?.code).toBe('Q01');
    });

    it('two cashiers picking the same counter at once: one till opens, the other is told who has it', async () => {
      const a = await setup();
      const other = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
      await h.rosterNow(a.cinema.id, other.id);
      const results = await Promise.all([
        a.openShift(a.cashier.id, 0, 'Q02'),
        a.openShift(other.id, 0, 'Q02'),
      ]);
      expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
      expect(errorOf(results.find((res) => res.status === 409)!).code).toBe(
        PosShiftErrorCode.COUNTER_BUSY,
      );
      expect(
        await prisma().posShift.count({
          where: { counterId: await a.counterOf('Q02'), status: 'OPEN' },
        }),
      ).toBe(1);
    });

    it('the manager adds, renames, switches counters; codes are unique in the cinema; staff cannot', async () => {
      const a = await setup();
      const path = `/manager/cinemas/${a.cinema.id}/counters`;
      const added = await h.as(a.manager.id, 'post', path, { code: ' q03 ', name: 'Quầy VIP' });
      expect(added.status).toBe(201);
      expect(bodyOf<Counter[]>(added).map((c) => c.code)).toEqual(['Q01', 'Q02', 'Q03']);
      const dup = await h.as(a.manager.id, 'post', path, { code: 'Q01', name: 'Lại Q01' });
      expect([dup.status, errorOf(dup).code]).toEqual([409, PosShiftErrorCode.COUNTER_CODE_TAKEN]);
      expect((await h.as(a.manager.id, 'post', path, { code: 'Q 4', name: 'x' })).status).toBe(400);

      const q03 = bodyOf<Counter[]>(added).find((c) => c.code === 'Q03')!;
      const renamed = await h.as(a.manager.id, 'patch', `${path}/${q03.id}`, { name: 'Quầy 3' });
      expect(bodyOf<Counter[]>(renamed).find((c) => c.id === q03.id)).toMatchObject({
        code: 'Q03',
        name: 'Quầy 3',
        isActive: true,
      });
      // Another cinema's counter, through this cinema's path: not found.
      const b = await h.cinemaWithManager();
      const foreign = await prisma().counter.findFirstOrThrow({ where: { cinemaId: b.cinema.id } });
      const cross = await h.as(a.manager.id, 'patch', `${path}/${foreign.id}`, { name: 'x' });
      expect(errorOf(cross).code).toBe(PosShiftErrorCode.COUNTER_NOT_FOUND);
      expect((await h.as(a.cashier.id, 'get', path)).status).toBe(403);
    });
  });

  describe('a till past the end of its shift', () => {
    /** One cash snack sale by the cashier at the clock's time. */
    const sells = async (a: Awaited<ReturnType<typeof setup>>) => (await a.snacks('CASH')).status;

    it('sells until the end, with a warning through the grace, then only hands over (Sáng ends 14:00, grace 30 min)', async () => {
      const a = await setup();
      const till = bodyOf<PosShiftView>(await a.openShift(a.cashier.id, 0));
      h.clock.set('2026-12-01T06:59:00.000Z');
      expect(await sells(a)).toBe(201);
      // 14:10: in the grace (the counter screen warns), still selling.
      h.clock.set('2026-12-01T07:10:00.000Z');
      expect(await sells(a)).toBe(201);
      const cashBooking = await h.posSale(a.cashier.id, a.show.id, [a.show.seats[0]!.seatId]);
      const code = (await prisma().booking.findUniqueOrThrow({ where: { id: cashBooking } })).code;
      const asked = await h.as(a.cashier.id, 'post', '/staff/refund-requests', {
        bookingCode: code,
        reason: 'CUSTOMER_CANCEL',
      });
      const held = await h.as(
        a.cashier.id,
        'post',
        '/staff/pos/bookings',
        { showtimeId: a.show.id, seatIds: [a.show.seats[1]!.seatId] },
        { 'Idempotency-Key': randomUUID() },
      );
      expect(held.status).toBe(201);
      // 14:30 sharp is the last moment.
      h.clock.set('2026-12-01T07:30:00.000Z');
      expect(await sells(a)).toBe(201);

      h.clock.set('2026-12-01T07:30:01.000Z');
      const refused = await a.snacks('CASH');
      expect(refused.status).toBe(409);
      expect(errorOf(refused)).toMatchObject({
        code: PosShiftErrorCode.POS_SHIFT_OVERTIME,
        message:
          'Ca của bạn hết giờ lúc 14:00, đã khóa bán từ 14:30. Hãy kết ca hoặc nhờ quản lý gia hạn.',
        details: { sellUntil: '2026-12-01T07:30:00.000Z', endAt: '2026-12-01T07:00:00.000Z' },
      });
      const hold = await h.as(
        a.cashier.id,
        'post',
        '/staff/pos/bookings',
        { showtimeId: a.show.id, seatIds: [a.show.seats[2]!.seatId] },
        { 'Idempotency-Key': randomUUID() },
      );
      expect(errorOf(hold).code).toBe(PosShiftErrorCode.POS_SHIFT_OVERTIME);
      const checkout = await h.as(
        a.cashier.id,
        'post',
        `/staff/pos/bookings/${bodyOf<{ id: string }>(held).id}/checkout`,
        { method: 'CARD_POS' },
      );
      expect(errorOf(checkout).code).toBe(PosShiftErrorCode.POS_SHIFT_OVERTIME);
      // The refund would come out of this till: refused too, nothing changed.
      const approve = () =>
        h.as(
          a.manager.id,
          'post',
          `/manager/cinemas/${a.cinema.id}/refund-requests/${bodyOf<{ id: string }>(asked).id}/approve`,
          { managerEmail: a.managerEmail, managerPin: PIN },
        );
      const late = await approve();
      const name = (await prisma().user.findUniqueOrThrow({ where: { id: a.cashier.id } }))
        .fullName;
      expect(late.status).toBe(409);
      expect(errorOf(late)).toMatchObject({
        code: PosShiftErrorCode.POS_SHIFT_OVERTIME,
        message:
          `Ca quầy của ${name} tại Q01 hết giờ lúc 14:00, đã khóa bán từ 14:30. ` +
          'Hãy gia hạn ca hoặc yêu cầu nhân viên kết ca trước khi duyệt.',
        details: {
          sellUntil: '2026-12-01T07:30:00.000Z',
          endAt: '2026-12-01T07:00:00.000Z',
          assignmentId: till.assignment!.id,
          staffName: name,
          counterCode: 'Q01',
        },
      });
      expect(
        (await prisma().booking.findUniqueOrThrow({ where: { id: cashBooking } })).status,
      ).toBe('CONFIRMED');

      // Handing over is always allowed, however late.
      h.clock.set('2026-12-01T12:00:00.000Z');
      const [open] = await mine(a.cashier.id);
      const handed = await a.handOver(a.cashier.id, till.id, {
        countedCash: open!.summary.cashSystem,
      });
      expect(handed.status).toBe(200);
      // Then the refund comes out of the manager's own till at a free counter.
      expect((await a.openShift(a.manager.id, 0, 'Q02')).status).toBe(201);
      expect((await approve()).status).toBe(200);
    });

    it('a manager extends the assignment under way: the till sells again until the new end', async () => {
      const a = await setup();
      const till = bodyOf<PosShiftView>(await a.openShift(a.cashier.id, 0));
      const extend = (actorId: string, assignmentId: string, endAt: string) =>
        h.as(actorId, 'patch', `/manager/cinemas/${a.cinema.id}/shifts/${assignmentId}`, { endAt });
      h.clock.set('2026-12-01T07:40:00.000Z');
      expect(await sells(a)).toBe(409);

      const id = till.assignment!.id;
      // Only later than now and than the current end; an admin only reads the roster.
      expect(errorOf(await extend(a.manager.id, id, '2026-12-01T06:00:00.000Z')).code).toBe(
        'SHIFT_EXTENSION_REFUSED',
      );
      expect(errorOf(await extend(a.manager.id, id, '2026-12-01T07:35:00.000Z')).code).toBe(
        'SHIFT_EXTENSION_REFUSED',
      );
      expect((await extend(h.ctx.admin, id, '2026-12-01T09:00:00.000Z')).status).toBe(403);
      expect((await extend(a.manager.id, randomUUID(), '2026-12-01T09:00:00.000Z')).status).toBe(
        404,
      );
      // Never over another shift of the cashier (Chiều 14:00–20:00 today).
      const afternoon = await prisma().shiftTemplate.findFirstOrThrow({
        where: { cinemaId: a.cinema.id, name: 'Chiều' },
      });
      const later = await prisma().staffShift.create({
        data: {
          cinemaId: a.cinema.id,
          userId: a.cashier.id,
          shiftId: afternoon.id,
          date: new Date('2026-12-01'),
          startAt: new Date('2026-12-01T08:30:00.000Z'),
          endAt: new Date('2026-12-01T13:00:00.000Z'),
        },
      });
      const overlap = await extend(a.manager.id, id, '2026-12-01T09:00:00.000Z');
      expect(errorOf(overlap).code).toBe('SHIFT_EXTENSION_REFUSED');
      expect(errorOf(overlap).message).toContain('Trùng giờ với ca Chiều');
      // A shift not started yet cannot be extended.
      expect(errorOf(await extend(a.manager.id, later.id, '2026-12-01T14:00:00.000Z')).code).toBe(
        'SHIFT_EXTENSION_REFUSED',
      );

      const ok = await extend(a.manager.id, id, '2026-12-01T08:30:00.000Z');
      expect(ok.status).toBe(200);
      expect(bodyOf<{ endAt: string; userId: string }>(ok)).toMatchObject({
        endAt: '2026-12-01T08:30:00.000Z',
        userId: a.cashier.id,
      });
      expect(await sells(a)).toBe(201);
      const [open] = await mine(a.cashier.id);
      // Extended to 15:30, it now runs straight into the 15:30–20:00 shift: the till sells on with it.
      expect(open).toMatchObject({
        shiftEnd: { id: later.id, endAt: '2026-12-01T13:00:00.000Z' },
        sellUntil: '2026-12-01T13:30:00.000Z',
      });
      expect(
        await prisma().auditLog.count({
          where: { action: 'staff.shifts_set', note: `extend ${id}` },
        }),
      ).toBe(1);
    });

    it('Tối 18:00–01:00 ends at 01:00 the next day: warning from 01:00, refused after 01:30', async () => {
      const a = await setup();
      const evening = await prisma().shiftTemplate.findFirstOrThrow({
        where: { cinemaId: a.cinema.id, name: 'Tối' },
      });
      const night = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
      // Planned through the roster, which works out the hours from the template.
      const planned = await h.as(a.manager.id, 'patch', `/manager/cinemas/${a.cinema.id}/shifts`, {
        weekStart: '2026-11-30',
        add: [{ userId: night.id, date: '2026-12-01', shiftId: evening.id }],
        cancel: [],
      });
      expect(planned.status).toBe(200);
      h.clock.set('2026-12-01T17:30:00.000Z'); // 00:30 on 02/12
      const till = bodyOf<PosShiftView>(await a.openShift(night.id, 0, 'Q02'));
      expect(till.assignment).toMatchObject({
        shiftName: 'Tối',
        date: '2026-12-01',
        startAt: '2026-12-01T11:00:00.000Z',
        endAt: '2026-12-01T18:00:00.000Z',
      });
      expect(till.sellUntil).toBe('2026-12-01T18:30:00.000Z');
      const sale = async () => (await a.snacksBy(night.id, 'CARD_POS')).status;
      h.clock.set('2026-12-01T18:00:00.000Z'); // 01:00
      expect(await sale()).toBe(201);
      h.clock.set('2026-12-01T18:30:00.000Z'); // 01:30
      expect(await sale()).toBe(201);
      h.clock.set('2026-12-01T18:31:00.000Z');
      const refused = await a.snacksBy(night.id, 'CARD_POS');
      expect(errorOf(refused)).toMatchObject({
        code: PosShiftErrorCode.POS_SHIFT_OVERTIME,
        message:
          'Ca của bạn hết giờ lúc 01:00, đã khóa bán từ 01:30. Hãy kết ca hoặc nhờ quản lý gia hạn.',
      });
    });

    describe('back-to-back assignments: the shift ends with the last one, read at each check', () => {
      /** An ACTIVE assignment of `userId` on 01/12 from `from` to `to` (UTC). */
      const assign = async (
        a: Awaited<ReturnType<typeof setup>>,
        userId: string,
        name: string,
        from: string,
        to: string,
      ) =>
        prisma().staffShift.create({
          data: {
            cinemaId: a.cinema.id,
            userId,
            shiftId: (
              await prisma().shiftTemplate.findFirstOrThrow({
                where: { cinemaId: a.cinema.id, name },
              })
            ).id,
            date: new Date('2026-12-01'),
            startAt: new Date(`2026-12-01T${from}:00.000Z`),
            endAt: new Date(`2026-12-01T${to}:00.000Z`),
          },
        });
      const refusedAt = async (a: Awaited<ReturnType<typeof setup>>) => {
        const refused = await a.snacks('CASH');
        expect(refused.status).toBe(409);
        return errorOf(refused);
      };

      it('Sáng 08–14 then Chiều 14–20: not locked at 14:30, locked after 20:30', async () => {
        const a = await setup();
        const afternoon = await assign(a, a.cashier.id, 'Chiều', '07:00', '13:00');
        const till = bodyOf<PosShiftView>(await a.openShift(a.cashier.id, 0));
        // The till stays with Sáng; it ends with Chiều.
        expect(till.assignment!.shiftName).toBe('Sáng');
        expect(till.shiftEnd).toEqual({ id: afternoon.id, endAt: '2026-12-01T13:00:00.000Z' });
        expect(till.sellUntil).toBe('2026-12-01T13:30:00.000Z');
        h.clock.set('2026-12-01T07:31:00.000Z');
        expect(await sells(a)).toBe(201);
        h.clock.set('2026-12-01T13:30:00.000Z');
        expect(await sells(a)).toBe(201);
        h.clock.set('2026-12-01T13:30:01.000Z');
        expect(await refusedAt(a)).toMatchObject({
          code: PosShiftErrorCode.POS_SHIFT_OVERTIME,
          message:
            'Ca của bạn hết giờ lúc 20:00, đã khóa bán từ 20:30. Hãy kết ca hoặc nhờ quản lý gia hạn.',
          details: { sellUntil: '2026-12-01T13:30:00.000Z', endAt: '2026-12-01T13:00:00.000Z' },
        });
        expect(await prisma().posShift.findUniqueOrThrow({ where: { id: till.id } })).toMatchObject(
          { shiftAssignmentId: till.assignment!.id },
        );
      });

      it('Sáng then a 16–22 shift: the break ends the run, locked after 14:30', async () => {
        const a = await setup();
        await assign(a, a.cashier.id, 'Chiều', '09:00', '15:00');
        expect((await a.openShift(a.cashier.id, 0)).status).toBe(201);
        h.clock.set('2026-12-01T07:30:01.000Z');
        expect((await refusedAt(a)).message).toContain('hết giờ lúc 14:00, đã khóa bán từ 14:30');
      });

      it('Chiều 14–20 then 20–01 across midnight: locked after 01:30', async () => {
        const a = await setup();
        const seller = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
        await assign(a, seller.id, 'Chiều', '07:00', '13:00');
        await assign(a, seller.id, 'Tối', '13:00', '18:00');
        h.clock.set('2026-12-01T08:00:00.000Z'); // 15:00
        expect((await a.openShift(seller.id, 0, 'Q02')).status).toBe(201);
        const sale = () => a.snacksBy(seller.id, 'CARD_POS');
        h.clock.set('2026-12-01T18:30:00.000Z'); // 01:30 on 02/12
        expect((await sale()).status).toBe(201);
        h.clock.set('2026-12-01T18:30:01.000Z');
        expect(errorOf(await sale()).message).toContain('hết giờ lúc 01:00, đã khóa bán từ 01:30');
      });

      it('Chiều cancelled before 14:00 cuts the run: locked after 14:30', async () => {
        const a = await setup();
        const afternoon = await assign(a, a.cashier.id, 'Chiều', '07:00', '13:00');
        expect((await a.openShift(a.cashier.id, 0)).status).toBe(201);
        const cancelled = await h.as(
          a.manager.id,
          'patch',
          `/manager/cinemas/${a.cinema.id}/shifts`,
          {
            weekStart: '2026-11-30',
            add: [],
            cancel: [{ userId: a.cashier.id, date: '2026-12-01', shiftId: afternoon.shiftId }],
          },
        );
        expect(cancelled.status).toBe(200);
        const [open] = await mine(a.cashier.id);
        expect(open!.sellUntil).toBe('2026-12-01T07:30:00.000Z');
        h.clock.set('2026-12-01T07:30:01.000Z');
        expect((await refusedAt(a)).message).toContain('hết giờ lúc 14:00, đã khóa bán từ 14:30');
      });

      it('extending inside the run lengthens its last assignment', async () => {
        const a = await setup();
        const afternoon = await assign(a, a.cashier.id, 'Chiều', '07:00', '13:00');
        const till = bodyOf<PosShiftView>(await a.openShift(a.cashier.id, 0));
        h.clock.set('2026-12-01T12:50:00.000Z'); // 19:50
        const extended = await h.as(
          a.manager.id,
          'patch',
          `/manager/cinemas/${a.cinema.id}/shifts/${till.shiftEnd!.id}`,
          { endAt: '2026-12-01T14:00:00.000Z' },
        );
        expect(extended.status).toBe(200);
        expect(
          (await prisma().staffShift.findUniqueOrThrow({ where: { id: afternoon.id } })).endAt,
        ).toEqual(new Date('2026-12-01T14:00:00.000Z'));
        h.clock.set('2026-12-01T14:20:00.000Z'); // 21:20, past 20:30
        expect(await sells(a)).toBe(201);
        const [open] = await mine(a.cashier.id);
        expect(open).toMatchObject({
          assignment: { id: till.assignment!.id, endAt: '2026-12-01T07:00:00.000Z' },
          shiftEnd: { id: afternoon.id, endAt: '2026-12-01T14:00:00.000Z' },
          sellUntil: '2026-12-01T14:30:00.000Z',
        });
      });
    });

    it('a till with no assignment (opened before the roster had hours) is never blocked', async () => {
      const a = await setup();
      // Opened before counters and roster hours existed: no counter, no assignment.
      const old = await h.staffOf(a.cinema.id, Role.POS_STAFF, { shift: false });
      await prisma().posShift.create({
        data: { cinemaId: a.cinema.id, staffId: old.id, openedAt: h.clock.now() },
      });
      h.clock.set('2026-12-02T20:00:00.000Z');
      expect((await a.snacksBy(old.id, 'CARD_POS')).status).toBe(201);
      const [till] = await mine(old.id);
      expect(till).toMatchObject({ assignment: null, sellUntil: null, counter: null });
    });
  });
});
