import {
  type AffectedBooking,
  CinemaOpsErrorCode,
  type RoomMaintenance,
  RoomErrorCode,
  Role,
  ShowtimeErrorCode,
  type UpcomingShowtime,
} from '@ticketify/shared';
import { bodyOf, errorOf } from '../../support/http';
import { cinemaOpsHarness } from './harness';

const at = (date: string, time: string) => `${date}T${time}:00+07:00`;

/** UC-M03: room status and long-term seat maintenance. */
describe('UC-M03 rooms and seat maintenance (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness();

  async function setup() {
    const a = await h.cinemaWithManager({ rows: 2, cols: 4 });
    const movie = await h.movie({ duration: 100 });
    const show = (date: string, time: string) =>
      h.showtime(a.manager.id, a.cinema.id, {
        movieId: movie.id,
        roomId: a.room.id,
        startsAt: at(date, time),
      });
    const base = `/manager/cinemas/${a.cinema.id}/rooms/${a.room.id}`;
    const call = (method: 'get' | 'post' | 'patch', path: string, body?: object) =>
      h.as(a.manager.id, method, `${base}${path}`, body);
    const statusOf = (showtimeId: string, seatId: string) =>
      h.ctx.db.prisma.showtimeSeat
        .findUniqueOrThrow({ where: { showtimeId_seatId: { showtimeId, seatId } } })
        .then((row) => row.status);
    return { ...a, movie, show, call, statusOf };
  }

  describe('room status', () => {
    it('closing a room with a showtime to come is 409 listing it; once cancelled it closes and takes no showtime', async () => {
      const a = await setup();
      const show = await a.show('2026-12-03', '19:00');
      const refused = await a.call('patch', '/status', {
        status: 'MAINTENANCE',
        reason: 'Thay máy chiếu',
      });
      expect(refused.status).toBe(409);
      expect(errorOf(refused).code).toBe(CinemaOpsErrorCode.ROOM_HAS_UPCOMING_SHOWTIMES);
      const listed = (errorOf(refused).details as { showtimes: UpcomingShowtime[] }).showtimes;
      expect(listed.map((s) => s.id)).toEqual([show.id]);

      await h.as(
        a.manager.id,
        'post',
        `/manager/cinemas/${a.cinema.id}/showtimes/${show.id}/cancel`,
      );
      const closed = await a.call('patch', '/status', {
        status: 'MAINTENANCE',
        reason: 'Thay máy chiếu',
        until: at('2026-12-20', '00:00'),
      });
      expect(closed.status).toBe(200);
      expect(bodyOf<RoomMaintenance>(closed).room).toMatchObject({
        status: 'MAINTENANCE',
        statusReason: 'Thay máy chiếu',
      });
      const create = await h.as(a.manager.id, 'post', `/manager/cinemas/${a.cinema.id}/showtimes`, {
        movieId: a.movie.id,
        roomId: a.room.id,
        startsAt: at('2026-12-04', '19:00'),
      });
      expect(create.status).toBe(422);
      expect(errorOf(create).code).toBe(ShowtimeErrorCode.ROOM_NOT_ACTIVE);

      const reopened = await a.call('patch', '/status', { status: 'ACTIVE' });
      expect(bodyOf<RoomMaintenance>(reopened).room).toMatchObject({
        status: 'ACTIVE',
        statusReason: null,
        statusUntil: null,
      });
      const audit = await h.ctx.db.prisma.auditLog.count({
        where: { action: 'room.status_changed', entityId: a.room.id, cinemaId: a.cinema.id },
      });
      expect(audit).toBe(2);
    });

    it('a showtime after the expected end does not keep the room from closing', async () => {
      const a = await setup();
      await a.show('2026-12-25', '19:00');
      const res = await a.call('patch', '/status', {
        status: 'INACTIVE',
        reason: 'Sơn lại tường',
        until: at('2026-12-20', '00:00'),
      });
      expect(res.status).toBe(200);
    });

    it('INACTIVE / MAINTENANCE without a reason is 400', async () => {
      const a = await setup();
      expect((await a.call('patch', '/status', { status: 'INACTIVE' })).status).toBe(400);
    });
  });

  describe('seat maintenance', () => {
    it('locks the seat in every free showtime to come and in showtimes created later', async () => {
      const a = await setup();
      const s1 = await a.show('2026-12-03', '19:00');
      const s2 = await a.show('2026-12-04', '19:00');
      const seat = s1.seats[0]!.seatId;
      const res = await a.call('post', '/maintenance', { seatIds: [seat], reason: 'Gãy tay vịn' });
      expect(res.status).toBe(200);
      const view = bodyOf<RoomMaintenance>(res);
      expect(view.seats).toEqual([
        expect.objectContaining({ seatId: seat, reason: 'Gãy tay vịn' }),
      ]);
      expect(view.affected).toEqual([]);
      expect(await a.statusOf(s1.id, seat)).toBe('BLOCKED');
      expect(await a.statusOf(s2.id, seat)).toBe('BLOCKED');
      const later = await a.show('2026-12-05', '19:00');
      expect(await a.statusOf(later.id, seat)).toBe('BLOCKED');
      // Customers see it as unavailable.
      const map = await h.as(a.manager.id, 'get', `/showtimes/${later.id}/seats`);
      const shown = (map.body as { seats: { seatId?: string; id?: string; status: string }[] })
        .seats;
      expect(shown.find((s) => (s.seatId ?? s.id) === seat)?.status).toBe('UNAVAILABLE');
    });

    it('3a: a seat sold in a showtime to come → 409 with the booking code, nothing locked', async () => {
      const a = await setup();
      const s1 = await a.show('2026-12-03', '19:00');
      const s2 = await a.show('2026-12-04', '19:00');
      const seat = s1.seats[0]!.seatId;
      const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF);
      const bookingId = await h.posSale(cashier.id, s1.id, [seat]);
      const code = (await h.ctx.db.prisma.booking.findUniqueOrThrow({ where: { id: bookingId } }))
        .code;

      const warned = await a.call('post', '/maintenance', {
        seatIds: [seat],
        reason: 'Hỏng bọc da',
      });
      expect(warned.status).toBe(409);
      expect(errorOf(warned).code).toBe(CinemaOpsErrorCode.SEATS_HAVE_BOOKINGS);
      const affected = (errorOf(warned).details as { affected: AffectedBooking[] }).affected;
      expect(affected).toEqual([
        expect.objectContaining({ showtimeId: s1.id, bookingCode: code, seatStatus: 'SOLD' }),
      ]);
      expect(await a.statusOf(s2.id, seat)).toBe('AVAILABLE');
      expect(await h.ctx.db.prisma.seatIncident.count({ where: { seatId: seat } })).toBe(0);
    });

    it('confirmed: the free showtimes lock, the sold seat stays with its customer and is re-blocked when released', async () => {
      const a = await setup();
      const s1 = await a.show('2026-12-03', '19:00');
      const s2 = await a.show('2026-12-04', '19:00');
      const seat = s1.seats[0]!.seatId;
      const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF);
      const bookingId = await h.posSale(cashier.id, s1.id, [seat]);

      const res = await a.call('post', '/maintenance', {
        seatIds: [seat],
        reason: 'Hỏng bọc da',
        acknowledgeBookings: true,
      });
      expect(res.status).toBe(200);
      expect(bodyOf<RoomMaintenance>(res).affected).toEqual([
        expect.objectContaining({ bookingId, seatStatus: 'SOLD' }),
      ]);
      expect(await a.statusOf(s1.id, seat)).toBe('SOLD');
      expect(await a.statusOf(s2.id, seat)).toBe('BLOCKED');

      // Any path that frees the seat later (refund, exchange, hold expiry) sets it AVAILABLE:
      // the trigger keeps it out of sale while the maintenance is open (MC-16).
      await h.ctx.db.prisma.$executeRaw`
        UPDATE showtime_seats SET status = 'AVAILABLE', booking_id = NULL
        WHERE showtime_id = ${s1.id}::uuid AND seat_id = ${seat}::uuid`;
      expect(await a.statusOf(s1.id, seat)).toBe('BLOCKED');
    });

    it('2a: restore reopens the seat in showtimes to come, not where a showtime incident remains', async () => {
      const a = await setup();
      const s1 = await a.show('2026-12-03', '19:00');
      const s2 = await a.show('2026-12-04', '19:00');
      const seat = s1.seats[0]!.seatId;
      await a.call('post', '/maintenance', { seatIds: [seat], reason: 'Gãy tay vịn' });
      // A separate UC-S06 incident for that one showtime only.
      await h.ctx.db.prisma.seatIncident.create({
        data: {
          roomId: a.room.id,
          seatId: seat,
          showtimeId: s2.id,
          reason: 'Đổ nước',
          openedById: a.manager.id,
        },
      });
      const res = await a.call('post', '/maintenance/restore', { seatIds: [seat] });
      expect(res.status).toBe(200);
      expect(bodyOf<RoomMaintenance>(res).seats).toEqual([]);
      expect(await a.statusOf(s1.id, seat)).toBe('AVAILABLE');
      expect(await a.statusOf(s2.id, seat)).toBe('BLOCKED');
      const audit = await h.ctx.db.prisma.auditLog.count({
        where: {
          action: { in: ['room.seats_maintenance', 'room.seats_restored'] },
          cinemaId: a.cinema.id,
        },
      });
      expect(audit).toBe(2);
    });

    it('seats of another room are 400; another cinema’s room is 404; POS staff are 403', async () => {
      const a = await setup();
      const other = await h.addRoom(a.manager.id, a.cinema.id);
      const otherSeat = await h.ctx.db.prisma.seat.findFirstOrThrow({
        where: { roomId: other.id },
      });
      const wrongSeat = await a.call('post', '/maintenance', {
        seatIds: [otherSeat.id],
        reason: 'x',
      });
      expect(wrongSeat.status).toBe(400);

      const b = await h.cinemaWithManager();
      const cross = await h.as(
        b.manager.id,
        'post',
        `/manager/cinemas/${b.cinema.id}/rooms/${a.room.id}/maintenance`,
        { seatIds: [otherSeat.id], reason: 'x' },
      );
      expect(cross.status).toBe(404);
      expect(errorOf(cross).code).toBe(RoomErrorCode.ROOM_NOT_FOUND);
      const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF);
      const pos = await h.as(
        cashier.id,
        'get',
        `/manager/cinemas/${a.cinema.id}/rooms/${a.room.id}/maintenance`,
      );
      expect(pos.status).toBe(403);
    });
  });

  it('a room listed by the manager carries its status', async () => {
    const a = await setup();
    const res = await h.as(a.manager.id, 'get', `/manager/cinemas/${a.cinema.id}/rooms`);
    expect(res.status).toBe(200);
    const rows = (res.body as { items?: unknown[] }).items ?? (res.body as unknown[]);
    expect(rows).toEqual([expect.objectContaining({ id: a.room.id, status: 'ACTIVE' })]);
  });
});
