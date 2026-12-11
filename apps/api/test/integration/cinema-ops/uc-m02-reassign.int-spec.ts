import {
  type OccupancyItem,
  type ReassignShowtimeResult,
  Role,
  ShowtimeErrorCode,
} from '@ticketify/shared';
import { bookingChangedPayloadSchema } from '../../../src/infra/outbox/outbox-payloads';
import { bodyOf, errorOf } from '../../support/http';
import { cinemaOpsHarness, NOW } from './harness';

const DAY = '2026-12-03';
const at = (time: string, date = DAY) => `${date}T${time}:00+07:00`;

/** UC-M02: occupancy, additional showtimes, room reassignment. */
describe('UC-M02 room reassignment and additional showtimes (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness();

  async function setup(layout: { rows?: number; cols?: number } = { rows: 2, cols: 4 }) {
    const a = await h.cinemaWithManager(layout);
    const movie = await h.movie({ duration: 100 });
    const show = (roomId: string, time: string) =>
      h.showtime(a.manager.id, a.cinema.id, { movieId: movie.id, roomId, startsAt: at(time) });
    const reassign = (showtimeId: string, roomId: string, actorId = a.manager.id) =>
      h.as(actorId, 'post', `/manager/cinemas/${a.cinema.id}/showtimes/${showtimeId}/reassign`, {
        roomId,
      });
    return { ...a, movie, show, reassign };
  }

  it('occupancy > 80 % is high demand with an additional showtime proposed in a free room', async () => {
    const a = await setup({ rows: 1, cols: 5 });
    const other = await h.addRoom(a.manager.id, a.cinema.id, { rows: 1, cols: 5 });
    const busy = await a.show(a.room.id, '19:00');
    const quiet = await a.show(a.room.id, '10:00');
    const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF);
    await h.posSale(
      cashier.id,
      busy.id,
      busy.seats.slice(0, 5).map((s) => s.seatId),
    );
    await h.posSale(cashier.id, quiet.id, [quiet.seats[0]!.seatId]);

    const res = await h.as(
      a.manager.id,
      'get',
      `/manager/cinemas/${a.cinema.id}/showtimes/occupancy?date=${DAY}`,
    );
    expect(res.status).toBe(200);
    const items = bodyOf<OccupancyItem[]>(res);
    const hot = items.find((i) => i.id === busy.id)!;
    expect(hot).toMatchObject({ occupancyRate: 1, highDemand: true });
    // The other room is free at 19:00: proposed at the same time there.
    expect(hot.additional).toEqual({
      roomId: other.id,
      roomName: other.name,
      startsAt: new Date(at('19:00')).toISOString(),
    });
    expect(items.find((i) => i.id === quiet.id)).toMatchObject({
      occupancyRate: 0.2,
      highDemand: false,
      additional: null,
    });
  });

  it('no booking: moved and its seats re-created from the new layout', async () => {
    const a = await setup({ rows: 1, cols: 4 });
    const big = await h.addRoom(a.manager.id, a.cinema.id, { rows: 3, cols: 6 });
    const show = await a.show(a.room.id, '19:00');
    const res = await a.reassign(show.id, big.id);
    expect(res.status).toBe(200);
    const result = bodyOf<ReassignShowtimeResult>(res);
    expect(result.showtime.room.id).toBe(big.id);
    expect(result.showtime.seatCount).toBe(18);
    expect(result).toMatchObject({ remappedSeats: 0, notifiedBookings: 0 });
  });

  it('with bookings: sold seats keep their label, ticket and price; the customer is notified', async () => {
    const a = await setup({ rows: 2, cols: 4 });
    const twin = await h.addRoom(a.manager.id, a.cinema.id, { rows: 3, cols: 5 });
    const show = await a.show(a.room.id, '19:00');
    const customer = await h.newUser(Role.USER);
    const [s1, s2] = show.seats;
    const { booking } = await h.webPaidBooking(customer.id, show.id, [s1!.seatId, s2!.seatId]);
    const ticketsBefore = await h.ctx.db.prisma.ticket.findMany({
      where: { bookingId: booking.id },
      orderBy: { code: 'asc' },
    });

    const res = await a.reassign(show.id, twin.id);
    expect(res.status).toBe(200);
    expect(bodyOf<ReassignShowtimeResult>(res)).toMatchObject({
      remappedSeats: 2,
      notifiedBookings: 1,
    });

    const tickets = await h.ctx.db.prisma.ticket.findMany({
      where: { bookingId: booking.id },
      include: { showtimeSeat: { include: { seat: true } } },
      orderBy: { code: 'asc' },
    });
    expect(tickets.map((t) => t.code)).toEqual(ticketsBefore.map((t) => t.code));
    expect(tickets.every((t) => t.showtimeSeat.seat.roomId === twin.id)).toBe(true);
    expect(
      tickets.map((t) => `${t.showtimeSeat.seat.row}${t.showtimeSeat.seat.number}`).sort(),
    ).toEqual([s1!.label, s2!.label].sort());
    expect(tickets.every((t) => t.showtimeSeat.status === 'SOLD')).toBe(true);
    expect(tickets.every((t) => t.showtimeSeat.bookingId === booking.id)).toBe(true);
    // Total seats now follow the new room (15), the sold two included.
    expect(await h.ctx.db.prisma.showtimeSeat.count({ where: { showtimeId: show.id } })).toBe(15);

    const event = await h.ctx.db.prisma.outboxEvent.findFirstOrThrow({
      where: { type: 'booking.changed', aggregateId: booking.id },
    });
    expect(bookingChangedPayloadSchema.parse(event.payload)).toMatchObject({
      change: 'ROOM_CHANGED',
      previous: a.room.name,
      userId: customer.id,
    });
    const audit = await h.ctx.db.prisma.auditLog.findFirstOrThrow({
      where: { action: 'showtime.reassigned', entityId: show.id },
    });
    expect(audit.cinemaId).toBe(a.cinema.id);
  });

  it('5b: a booked label missing in the target room → 409 ROOM_INCOMPATIBLE, nothing changed', async () => {
    const a = await setup({ rows: 2, cols: 4 });
    const small = await h.addRoom(a.manager.id, a.cinema.id, { rows: 1, cols: 4 });
    const show = await a.show(a.room.id, '19:00');
    const rowB = show.seats.find((s) => s.label.startsWith('B'))!;
    const customer = await h.newUser(Role.USER);
    await h.webPaidBooking(customer.id, show.id, [rowB.seatId]);

    const res = await a.reassign(show.id, small.id);
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe(ShowtimeErrorCode.ROOM_INCOMPATIBLE);
    expect(errorOf(res).details).toMatchObject({ seatLabels: [rowB.label] });
    const row = await h.ctx.db.prisma.showtime.findUniqueOrThrow({ where: { id: show.id } });
    expect(row.roomId).toBe(a.room.id);
    expect(await h.ctx.db.prisma.showtimeSeat.count({ where: { showtimeId: show.id } })).toBe(8);
  });

  it('5b: another projection format is refused', async () => {
    const a = await setup();
    const imax = await h.addRoom(a.manager.id, a.cinema.id, { rows: 2, cols: 4, format: 'IMAX' });
    const show = await a.show(a.room.id, '19:00');
    const res = await a.reassign(show.id, imax.id);
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe(ShowtimeErrorCode.ROOM_INCOMPATIBLE);
  });

  it('a target room busy at that time → 409 SHOWTIME_OVERLAP; a room of another cinema → 404', async () => {
    const a = await setup();
    const other = await h.addRoom(a.manager.id, a.cinema.id);
    const show = await a.show(a.room.id, '19:00');
    await a.show(other.id, '20:00');
    const busy = await a.reassign(show.id, other.id);
    expect(busy.status).toBe(409);
    expect(errorOf(busy).code).toBe(ShowtimeErrorCode.SHOWTIME_OVERLAP);

    const b = await h.cinemaWithManager();
    const cross = await a.reassign(show.id, b.room.id);
    expect(cross.status).toBe(404);
    const theirs = await h.as(
      b.manager.id,
      'post',
      `/manager/cinemas/${b.cinema.id}/showtimes/${show.id}/reassign`,
      { roomId: b.room.id },
    );
    expect(theirs.status).toBe(404);
  });

  it('a room under maintenance takes no showtime; a started showtime cannot move', async () => {
    const a = await setup();
    const other = await h.addRoom(a.manager.id, a.cinema.id);
    const show = await a.show(a.room.id, '19:00');
    await h.ctx.db.prisma.room.update({
      where: { id: other.id },
      data: { status: 'MAINTENANCE', statusReason: 'Sửa điều hòa' },
    });
    expect((await a.reassign(show.id, other.id)).status).toBe(422);

    await h.ctx.db.prisma.room.update({
      where: { id: other.id },
      data: { status: 'ACTIVE', statusReason: null },
    });
    h.clock.set(new Date(at('19:05')));
    try {
      const res = await a.reassign(show.id, other.id);
      expect(res.status).toBe(409);
      expect(errorOf(res).code).toBe(ShowtimeErrorCode.SHOWTIME_STARTED);
    } finally {
      h.clock.set(NOW);
    }
  });
});
