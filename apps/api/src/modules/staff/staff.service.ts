import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CheckInProgress,
  DOOR_SEARCH_LIMIT,
  GOOD_SEAT_ZONE,
  type DoorTicketHit,
  maskName,
  maskPhone,
  type SeatType,
  type ShowtimeTicket,
  ShowtimeErrorCode,
  ShowtimeStatus,
  type StaffScope,
  type StaffShowtime,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import { assertRoomInScope, roomsInScope, type ScopedActor } from '../../common/room-scope';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ShowtimesService } from '../showtimes/showtimes.service';

const byName = new Intl.Collator('vi', { numeric: true });

/** What the staff area shows before any sale or scan: the staff member's rooms and showtimes. */
interface TicketRow {
  code: string;
  seat_row: string;
  seat_number: number;
  seat_type: SeatType;
  status: string;
  checked_in_at: Date | null;
  booking_code: string;
}

const ticketOf = (row: TicketRow): ShowtimeTicket => ({
  code: row.code,
  seatLabel: `${row.seat_row}${row.seat_number}`,
  seatType: row.seat_type,
  status: row.status,
  checkedInAt: row.checked_in_at?.toISOString() ?? null,
  bookingCode: row.booking_code,
});

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schedule: ShowtimesService,
  ) {}

  async scope(actor: ScopedActor): Promise<StaffScope> {
    const ids = await roomsInScope(this.prisma, actor);
    const rooms = await this.prisma.room.findMany({
      where: ids === 'ALL' ? {} : { id: { in: ids } },
      select: { id: true, name: true, cinemaId: true, cinema: { select: { name: true } } },
    });
    const cinemas = new Map(rooms.map((room) => [room.cinemaId, room.cinema.name]));
    return {
      allRooms: ids === 'ALL',
      rooms: rooms
        .map(({ id, name, cinemaId }) => ({ id, name, cinemaId }))
        .sort((a, b) => byName.compare(a.name, b.name)),
      cinemas: [...cinemas]
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => byName.compare(a.name, b.name)),
    };
  }

  /**
   * Scheduled showtimes starting on `date` (cinema time zone) in the actor's rooms, each with
   * its AVAILABLE seats (a BLOCKED, held or sold seat is not on sale), its good seats
   * (GOOD_SEAT_ZONE, same bounds as `goodSeatBounds`) and how many are still AVAILABLE,
   * counted for all of them in one query.
   */
  async showtimes(actor: ScopedActor, date?: string): Promise<StaffShowtime[]> {
    const [ids, all] = await Promise.all([
      roomsInScope(this.prisma, actor),
      this.schedule.listByDate(date),
    ]);
    const shown = all.filter(
      (showtime) =>
        showtime.status === ShowtimeStatus.SCHEDULED &&
        (ids === 'ALL' || ids.includes(showtime.room.id)),
    );
    if (shown.length === 0) return [];
    const { from, to } = GOOD_SEAT_ZONE;
    const counts = await this.prisma.$queryRaw<
      { id: string; left: number; total: number; free: number }[]
    >`
      SELECT id, count(*) FILTER (WHERE available)::int AS "left",
             count(*) FILTER (WHERE good)::int AS total,
             count(*) FILTER (WHERE good AND available)::int AS free
      FROM (
        SELECT ss.showtime_id AS id, ss.status = 'AVAILABLE' AS available,
               ascii(s.row) - ascii('A') >= floor(r.rows * ${from}::float8)
               AND ascii(s.row) - ascii('A') < ceil(r.rows * ${to}::float8)
               AND s.number - 1 >= floor(r.cols * ${from}::float8)
               AND s.number - 1 < ceil(r.cols * ${to}::float8) AS good
        FROM showtime_seats ss
        JOIN seats s ON s.id = ss.seat_id
        JOIN rooms r ON r.id = s.room_id
        WHERE ss.showtime_id = ANY(${shown.map((showtime) => showtime.id)}::uuid[])
      ) seat
      GROUP BY id`;
    const byId = new Map(counts.map((row) => [row.id, row]));
    return shown.map((showtime) => ({
      ...showtime,
      seatsLeft: byId.get(showtime.id)?.left ?? 0,
      goodSeatCount: byId.get(showtime.id)?.total ?? 0,
      goodSeatsLeft: byId.get(showtime.id)?.free ?? 0,
    }));
  }

  /** Tickets of one showtime gone in so far (UC-S05), for the door's progress bar. */
  async checkInProgress(actor: ScopedActor, showtimeId: string): Promise<CheckInProgress> {
    await this.assertShowtimeInScope(actor, showtimeId);
    const [counts] = await this.prisma.$queryRaw<{ tickets: number; checked_in: number }[]>`
      SELECT count(*)::int AS tickets,
             count(*) FILTER (WHERE status = 'CHECKED_IN')::int AS checked_in
      FROM tickets WHERE showtime_id = ${showtimeId}::uuid AND status <> 'VOID'`;
    return { tickets: counts!.tickets, checkedIn: counts!.checked_in };
  }

  /** Valid tickets of one showtime by seat: the door's counts and its booking groups. */
  async showtimeTickets(actor: ScopedActor, showtimeId: string): Promise<ShowtimeTicket[]> {
    await this.assertShowtimeInScope(actor, showtimeId);
    const rows = await this.prisma.$queryRaw<TicketRow[]>`
      SELECT t.code, s.row AS seat_row, s.number AS seat_number, s.type::text AS seat_type,
             t.status::text AS status, t.checked_in_at, b.code AS booking_code
      FROM tickets t
      JOIN seats s ON s.id = t.seat_id
      JOIN bookings b ON b.id = t.booking_id
      WHERE t.showtime_id = ${showtimeId}::uuid AND t.status <> 'VOID'
      ORDER BY s.row, s.number`;
    return rows.map(ticketOf);
  }

  /**
   * The door's search for a customer without their QR (UC-S05): a seat ("e07" = E7), part of a
   * booking code, or three digits or more of the phone. Only matches come back, at most
   * DOOR_SEARCH_LIMIT, with the name and phone masked.
   */
  async searchTickets(
    actor: ScopedActor,
    showtimeId: string,
    typed: string,
  ): Promise<DoorTicketHit[]> {
    await this.assertShowtimeInScope(actor, showtimeId);
    const query = typed.toUpperCase().replace(/\s+/g, '');
    const seat = /^([A-Z]+)0*(\d+)$/.exec(query);
    const code = /^[A-Z0-9]{3,}$/.test(query) ? query : null;
    const digits = query.replace(/^\+/, '');
    const phone = /^\d{3,}$/.test(digits) ? digits : null;
    const rows = await this.prisma.$queryRaw<
      (TicketRow & { customer_name: string | null; customer_phone: string | null })[]
    >`
      SELECT * FROM (
        SELECT t.code, s.row AS seat_row, s.number AS seat_number, s.type::text AS seat_type,
               t.status::text AS status, t.checked_in_at, b.code AS booking_code,
               -- A counter booking belongs to the cashier: its customer is only the phone given.
               CASE WHEN b.channel = 'POS' THEN NULL ELSE u.full_name END AS customer_name,
               CASE WHEN b.channel = 'POS' THEN b.customer_phone ELSE u.phone END AS customer_phone
        FROM tickets t
        JOIN seats s ON s.id = t.seat_id
        JOIN bookings b ON b.id = t.booking_id
        JOIN users u ON u.id = b.user_id
        WHERE t.showtime_id = ${showtimeId}::uuid AND t.status <> 'VOID'
      ) hit
      WHERE (hit.seat_row = ${seat?.[1] ?? null}::text AND hit.seat_number = ${seat ? Number(seat[2]) : null}::int)
         OR strpos(hit.booking_code, ${code}::text) > 0
         OR strpos(regexp_replace(coalesce(hit.customer_phone, ''), '\\D', '', 'g'), ${phone}::text) > 0
      ORDER BY hit.seat_row, hit.seat_number
      LIMIT ${DOOR_SEARCH_LIMIT}`;
    return rows.map((row) => ({
      ...ticketOf(row),
      customerName: row.customer_name && maskName(row.customer_name),
      customerPhone: row.customer_phone && maskPhone(row.customer_phone),
    }));
  }

  private async assertShowtimeInScope(actor: ScopedActor, showtimeId: string): Promise<void> {
    const showtime = await this.prisma.showtime.findUnique({
      where: { id: showtimeId },
      select: { roomId: true },
    });
    if (!showtime) {
      throw apiException(
        HttpStatus.NOT_FOUND,
        ShowtimeErrorCode.SHOWTIME_NOT_FOUND,
        'No such showtime',
      );
    }
    await assertRoomInScope(this.prisma, actor, showtime.roomId);
  }
}
