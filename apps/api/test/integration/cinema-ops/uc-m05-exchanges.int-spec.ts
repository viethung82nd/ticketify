import { ExchangeErrorCode, type ExchangeResult, PosShiftErrorCode, Role } from '@ticketify/shared';
import { bodyOf, errorOf } from '../../support/http';
import { cinemaOpsHarness, NOW, PIN, PRICE } from './harness';

const at = (date: string, time: string) => `${date}T${time}:00+07:00`;

/** UC-M05: exchange of a paid booking (showtime and/or seats), approved by the manager. */
describe('UC-M05 exchange (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness();
  const prisma = () => h.ctx.db.prisma;

  async function setup() {
    const a = await h.cinemaWithManager({ rows: 2, cols: 6 });
    const movie = await h.movie({ duration: 100 });
    const show = (time: string, roomId = a.room.id) =>
      h.showtime(a.manager.id, a.cinema.id, {
        movieId: movie.id,
        roomId,
        startsAt: at('2026-12-03', time),
      });
    const first = await show('15:00');
    const second = await show('19:00');
    const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF);
    const exchange = (body: object, actorId = a.manager.id) =>
      h.as(actorId, 'post', `/manager/cinemas/${a.cinema.id}/exchanges`, body);
    const seat = (s: typeof first, label: string) => s.seats.find((x) => x.label === label)!.seatId;
    const codeOf = async (id: string) =>
      (await prisma().booking.findUniqueOrThrow({ where: { id } })).code;
    return { ...a, movie, first, second, cashier, exchange, seat, codeOf };
  }

  it('same price, other showtime: old EXCHANGED + VOID + freed, new CONFIRMED with new tickets, nothing collected', async () => {
    const a = await setup();
    const oldId = await h.posSale(a.cashier.id, a.first.id, [
      a.seat(a.first, 'A1'),
      a.seat(a.first, 'A2'),
    ]);
    const code = await a.codeOf(oldId);
    const oldTickets = await prisma().ticket.findMany({ where: { bookingId: oldId } });

    const dry = await a.exchange({
      bookingCode: code,
      showtimeId: a.second.id,
      seatIds: [a.seat(a.second, 'B3'), a.seat(a.second, 'B4')],
      dryRun: true,
    });
    expect(bodyOf<ExchangeResult>(dry)).toMatchObject({
      dryRun: true,
      delta: 0,
      toCollect: 0,
      newBooking: null,
    });
    expect((await prisma().booking.findUniqueOrThrow({ where: { id: oldId } })).status).toBe(
      'CONFIRMED',
    );

    const res = await a.exchange({
      bookingCode: code,
      showtimeId: a.second.id,
      seatIds: [a.seat(a.second, 'B3'), a.seat(a.second, 'B4')],
      managerPin: PIN,
    });
    expect(res.status).toBe(200);
    const result = bodyOf<ExchangeResult>(res);
    expect(result).toMatchObject({
      oldValue: 2 * PRICE,
      newValue: 2 * PRICE,
      delta: 0,
      toCollect: 0,
    });
    expect(result.ticketCodes).toHaveLength(2);
    expect(result.ticketCodes).not.toContain(oldTickets[0]!.code);

    const old = await prisma().booking.findUniqueOrThrow({
      where: { id: oldId },
      include: { tickets: true, payments: true },
    });
    expect(old.status).toBe('EXCHANGED');
    expect(old.tickets.every((t) => t.status === 'VOID')).toBe(true);
    // The old payment is untouched (history).
    expect(old.payments.map((p) => p.status)).toEqual(['SUCCESS']);
    const freed = await prisma().showtimeSeat.findMany({
      where: { showtimeId: a.first.id, bookingId: oldId },
    });
    expect(freed).toHaveLength(0);

    const fresh = await prisma().booking.findUniqueOrThrow({
      where: { id: result.newBooking!.id },
      include: { tickets: true, seats: true },
    });
    expect(fresh).toMatchObject({
      status: 'CONFIRMED',
      channel: 'POS',
      total: 0,
      showtimeId: a.second.id,
    });
    expect(fresh.tickets.map((t) => t.code).sort()).toEqual([...result.ticketCodes].sort());
    const link = await prisma().bookingExchange.findUniqueOrThrow({
      where: { oldBookingId: oldId },
    });
    expect(link).toMatchObject({ newBookingId: fresh.id, delta: 0, collected: 0, paymentId: null });
  });

  it('Δ > 0: the difference is collected in cash at the counter (payment on the new booking)', async () => {
    const a = await setup();
    // B row costs more in the second showtime.
    await prisma().showtimeSeat.updateMany({
      where: { showtimeId: a.second.id, seatId: a.seat(a.second, 'B1') },
      data: { price: PRICE + 30_000 },
    });
    const oldId = await h.posSale(a.cashier.id, a.first.id, [a.seat(a.first, 'A1')]);
    const body = {
      bookingCode: await a.codeOf(oldId),
      showtimeId: a.second.id,
      seatIds: [a.seat(a.second, 'B1')],
      managerPin: PIN,
    };
    const noPay = await a.exchange(body);
    expect(noPay.status).toBe(422);
    expect(errorOf(noPay).code).toBe(ExchangeErrorCode.PAYMENT_REQUIRED);
    expect((await prisma().booking.findUniqueOrThrow({ where: { id: oldId } })).status).toBe(
      'CONFIRMED',
    );

    // Cash goes into a drawer: the manager needs a till open at a counter.
    const noTill = await a.exchange({ ...body, paymentMethod: 'CASH', cashReceived: 50_000 });
    expect(noTill.status).toBe(409);
    expect(errorOf(noTill)).toMatchObject({
      code: PosShiftErrorCode.CASH_TILL_REQUIRED,
      message: 'Thu tiền mặt cần một ca quầy đang mở. Hãy mở ca tại một quầy rồi thử lại.',
    });
    expect((await prisma().booking.findUniqueOrThrow({ where: { id: oldId } })).status).toBe(
      'CONFIRMED',
    );
    expect(await prisma().posShift.count({ where: { staffId: a.manager.id } })).toBe(0);
    expect((await h.openCounterTill(a.manager.id, a.cinema.id)).status).toBe(201);

    const res = await a.exchange({ ...body, paymentMethod: 'CASH', cashReceived: 50_000 });
    expect(res.status).toBe(200);
    const result = bodyOf<ExchangeResult>(res);
    expect(result).toMatchObject({ delta: 30_000, toCollect: 30_000, change: 20_000 });
    const payment = await prisma().payment.findFirstOrThrow({
      where: { bookingId: result.newBooking!.id },
    });
    expect(payment).toMatchObject({ provider: 'CASH', status: 'SUCCESS', amount: 30_000 });
    // UC-M08: collected by the manager who made the exchange, into their own till at Q01,
    // never into the seller's.
    const managerShift = await prisma().posShift.findFirstOrThrow({
      where: { staffId: a.manager.id, status: 'OPEN' },
      include: { counter: true },
    });
    expect(payment.posShiftId).toBe(managerShift.id);
    expect(managerShift.counter?.code).toBe('Q01');
    expect(
      await prisma().payment.count({
        where: { posShift: { staffId: a.cashier.id }, bookingId: result.newBooking!.id },
      }),
    ).toBe(0);

    // MC-14: revenue = the old payment + the difference, never twice the seats.
    const report = await h.as(
      a.manager.id,
      'get',
      `/manager/cinemas/${a.cinema.id}/reports?from=2026-12-03&to=2026-12-03`,
    );
    expect(report.body).toMatchObject({ revenue: PRICE + 30_000, confirmedBookings: 1 });
  });

  it('Δ > 0 by card: into the manager’s till, opened by itself without a counter', async () => {
    const a = await setup();
    await prisma().showtimeSeat.updateMany({
      where: { showtimeId: a.second.id, seatId: a.seat(a.second, 'B1') },
      data: { price: PRICE + 30_000 },
    });
    const oldId = await h.posSale(a.cashier.id, a.first.id, [a.seat(a.first, 'A1')]);
    const res = await a.exchange({
      bookingCode: await a.codeOf(oldId),
      showtimeId: a.second.id,
      seatIds: [a.seat(a.second, 'B1')],
      managerPin: PIN,
      paymentMethod: 'CARD_POS',
    });
    expect(res.status).toBe(200);
    const payment = await prisma().payment.findFirstOrThrow({
      where: { bookingId: bodyOf<ExchangeResult>(res).newBooking!.id },
      include: { posShift: true },
    });
    expect(payment).toMatchObject({ provider: 'CARD_POS', amount: 30_000 });
    expect(payment.posShift).toMatchObject({
      staffId: a.manager.id,
      status: 'OPEN',
      openingFloat: 0,
      counterId: null,
    });
  });

  it('Δ < 0: the value is kept, nothing given back', async () => {
    const a = await setup();
    await prisma().showtimeSeat.updateMany({
      where: { showtimeId: a.second.id, seatId: a.seat(a.second, 'A6') },
      data: { price: PRICE - 20_000 },
    });
    const oldId = await h.posSale(a.cashier.id, a.first.id, [a.seat(a.first, 'A1')]);
    const res = await a.exchange({
      bookingCode: await a.codeOf(oldId),
      showtimeId: a.second.id,
      seatIds: [a.seat(a.second, 'A6')],
      managerPin: PIN,
    });
    expect(bodyOf<ExchangeResult>(res)).toMatchObject({ delta: -20_000, toCollect: 0 });
    expect(
      await prisma().payment.count({
        where: { bookingId: bodyOf<ExchangeResult>(res).newBooking!.id },
      }),
    ).toBe(0);
  });

  it('2a: a move leaving a single empty seat needs an override reason, recorded', async () => {
    const a = await setup();
    const oldId = await h.posSale(a.cashier.id, a.first.id, [a.seat(a.first, 'A1')]);
    const body = {
      bookingCode: await a.codeOf(oldId),
      showtimeId: a.second.id,
      seatIds: [a.seat(a.second, 'A2')],
      managerPin: PIN,
    };
    const refused = await a.exchange(body);
    expect(refused.status).toBe(422);
    expect(errorOf(refused).code).toBe(ExchangeErrorCode.ORPHAN_SEAT);
    const ok = await a.exchange({ ...body, orphanOverrideReason: 'Khách cần ghế sát lối đi' });
    expect(ok.status).toBe(200);
    expect(bodyOf<ExchangeResult>(ok).orphanSeatLabels).toEqual(['A1']);
    const link = await prisma().bookingExchange.findUniqueOrThrow({
      where: { oldBookingId: oldId },
    });
    expect(link.orphanOverrideReason).toBe('Khách cần ghế sát lối đi');
  });

  it('refused: checked-in ticket, taken seat, wrong count, wrong PIN, other cinema', async () => {
    const a = await setup();
    const oldId = await h.posSale(a.cashier.id, a.first.id, [a.seat(a.first, 'A1')]);
    const code = await a.codeOf(oldId);
    const other = await h.posSale(a.cashier.id, a.second.id, [a.seat(a.second, 'A3')]);
    expect(other).toBeDefined();
    const base = { bookingCode: code, showtimeId: a.second.id, managerPin: PIN };

    const taken = await a.exchange({ ...base, seatIds: [a.seat(a.second, 'A3')] });
    expect(errorOf(taken).code).toBe(ExchangeErrorCode.SEATS_NOT_AVAILABLE);
    const count = await a.exchange({
      ...base,
      seatIds: [a.seat(a.second, 'B1'), a.seat(a.second, 'B2')],
    });
    expect(errorOf(count).code).toBe(ExchangeErrorCode.SEAT_COUNT_MISMATCH);
    const pin = await a.exchange({
      ...base,
      seatIds: [a.seat(a.second, 'B1')],
      managerPin: '111111',
    });
    expect(pin.status).toBe(403);

    const b = await h.cinemaWithManager();
    const cross = await a.exchange({ ...base, seatIds: [a.seat(a.second, 'B1')] }, b.manager.id);
    expect(cross.status).toBe(404);

    await prisma().ticket.updateMany({
      where: { bookingId: oldId },
      data: { status: 'CHECKED_IN', checkedInAt: new Date(NOW) },
    });
    const scanned = await a.exchange({ ...base, seatIds: [a.seat(a.second, 'B1')] });
    expect(scanned.status).toBe(409);
    expect(errorOf(scanned).code).toBe(ExchangeErrorCode.TICKET_CHECKED_IN);
    expect((await prisma().booking.findUniqueOrThrow({ where: { id: oldId } })).status).toBe(
      'CONFIRMED',
    );
  });

  it('online booking: member price kept, customer notified', async () => {
    const a = await setup();
    const customer = await h.newUser(Role.USER);
    const { booking } = await h.webPaidBooking(customer.id, a.first.id, [a.seat(a.first, 'A1')]);
    const res = await a.exchange({
      bookingCode: booking.code,
      showtimeId: a.first.id,
      seatIds: [a.seat(a.first, 'B6')],
      managerPin: PIN,
    });
    expect(res.status).toBe(200);
    expect(bodyOf<ExchangeResult>(res).delta).toBe(0);
    expect(
      await prisma().outboxEvent.count({
        where: { aggregateId: booking.id, type: 'booking.changed' },
      }),
    ).toBe(1);
  });
});
