import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AffectedBooking,
  CinemaOpsErrorCode,
  RoomErrorCode,
  type RoomMaintenance,
  RoomStatus,
  seatLabel,
  type UpcomingShowtime,
} from '@ticketify/shared';
import { apiException, validationFailed } from '../../common/errors/api-error';
import { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { SeatEvents } from '../realtime/seat-events';
import type { RestoreSeatsDto, SeatMaintenanceDto, UpdateRoomStatusDto } from './dto/room-ops.dto';

type Tx = Prisma.TransactionClient;

const roomNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, RoomErrorCode.ROOM_NOT_FOUND, 'Room not found');

/**
 * UC-M03: room status and long-term seat maintenance of one cinema.
 *
 * Maintenance is a room-wide open `seat_incidents` row (the UC-S06 table, `showtime_id` NULL): new
 * showtimes are created with the seat BLOCKED (ShowtimesService.insertShowtime), and the
 * `showtime_seats_keep_maintenance` trigger keeps it BLOCKED when a booking on it is later
 * refunded, exchanged or its hold expires (MC-16). Seats already held or sold stay with their
 * customer: they are reported (3a) for the manager to move them with UC-M05.
 *
 * Locks: the room row FOR NO KEY UPDATE first (as showtime creation), then the showtime seats
 * FOR UPDATE ORDER BY showtime_id, seat_id (as UC-S06).
 */
@Injectable()
export class RoomOpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly seatEvents: SeatEvents,
  ) {}

  async get(cinemaId: string, roomId: string): Promise<RoomMaintenance> {
    const room = await this.prisma.room.findFirst({
      where: { id: roomId, cinemaId },
      select: { id: true, name: true, status: true, statusReason: true, statusUntil: true },
    });
    if (!room) throw roomNotFound();
    const seats = await this.prisma.$queryRaw<
      {
        id: string;
        seat_id: string;
        row: string;
        number: number;
        reason: string;
        created_at: Date;
        opened_by_name: string;
      }[]
    >`
      SELECT i.id, i.seat_id, s.row, s.number, i.reason, i.created_at, u.full_name AS opened_by_name
      FROM seat_incidents i JOIN seats s ON s.id = i.seat_id JOIN users u ON u.id = i.opened_by_id
      WHERE i.room_id = ${roomId}::uuid AND i.showtime_id IS NULL AND i.resolved_at IS NULL
      ORDER BY s.row, s.number`;
    return {
      room: {
        ...room,
        statusUntil: room.statusUntil?.toISOString() ?? null,
      },
      seats: seats.map((seat) => ({
        incidentId: seat.id,
        seatId: seat.seat_id,
        seatLabel: seatLabel(seat),
        reason: seat.reason,
        since: seat.created_at.toISOString(),
        openedByName: seat.opened_by_name,
      })),
      affected: await this.affected(
        this.prisma,
        roomId,
        seats.map((seat) => seat.seat_id),
      ),
    };
  }

  /**
   * Room ACTIVE ↔ INACTIVE / MAINTENANCE. Closing is refused (409 ROOM_HAS_UPCOMING_SHOWTIMES,
   * MC-17) while scheduled showtimes are still to come: cancel or move them first, never silently.
   */
  async setStatus(
    cinemaId: string,
    roomId: string,
    dto: UpdateRoomStatusDto,
    actorId: string,
  ): Promise<RoomMaintenance> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const room = await this.lockRoom(tx, cinemaId, roomId);
      if (dto.status !== RoomStatus.ACTIVE) {
        const upcoming = await tx.$queryRaw<
          {
            id: string;
            starts_at: Date;
            movie_title: string;
            sold_count: number;
            held_count: number;
          }[]
        >`
          SELECT st.id, st.starts_at, m.title AS movie_title,
                 (count(*) FILTER (WHERE ss.status = 'SOLD'))::int AS sold_count,
                 (count(*) FILTER (WHERE ss.status = 'HELD'))::int AS held_count
          FROM showtimes st JOIN movies m ON m.id = st.movie_id
          LEFT JOIN showtime_seats ss ON ss.showtime_id = st.id
          WHERE st.room_id = ${roomId}::uuid AND st.status = 'SCHEDULED' AND st.ends_at > ${now}
            ${dto.until ? Prisma.sql`AND st.starts_at < ${new Date(dto.until)}::timestamptz` : Prisma.empty}
          GROUP BY st.id, m.title ORDER BY st.starts_at`;
        if (upcoming.length > 0) {
          const showtimes: UpcomingShowtime[] = upcoming.map((row) => ({
            id: row.id,
            startsAt: row.starts_at.toISOString(),
            movieTitle: row.movie_title,
            soldCount: row.sold_count,
            heldCount: row.held_count,
          }));
          throw apiException(
            HttpStatus.CONFLICT,
            CinemaOpsErrorCode.ROOM_HAS_UPCOMING_SHOWTIMES,
            'The room has showtimes to come: cancel or move them first',
            { showtimes },
          );
        }
      }
      const active = dto.status === RoomStatus.ACTIVE;
      const after = {
        status: dto.status,
        statusReason: active ? null : (dto.reason ?? null),
        statusUntil: active || !dto.until ? null : new Date(dto.until),
      };
      await tx.room.update({ where: { id: roomId }, data: after });
      await writeAuditLog(
        tx,
        {
          action: AuditAction.ROOM_STATUS_CHANGED,
          entityType: AuditEntity.ROOM,
          entityId: roomId,
          actorId,
          cinemaId,
          note: dto.reason ?? 'room back in use',
          before: { status: room.status },
          after: { ...after, statusUntil: after.statusUntil?.toISOString() ?? null },
        },
        now,
      );
    });
    return this.get(cinemaId, roomId);
  }

  /** Main flow + 3a: lock the free seats in every showtime to come, report the booked ones. */
  async maintain(
    cinemaId: string,
    roomId: string,
    dto: SeatMaintenanceDto,
    actorId: string,
  ): Promise<RoomMaintenance> {
    const seatIds = [...new Set(dto.seatIds)].sort();
    const now = this.clock.now();
    const blocked = await this.prisma.$transaction(async (tx) => {
      await this.lockRoom(tx, cinemaId, roomId);
      await this.assertSeatsOf(tx, roomId, seatIds);
      const rows = await tx.$queryRaw<{ showtime_id: string; seat_id: string; status: string }[]>`
        SELECT ss.showtime_id, ss.seat_id, ss.status::text AS status
        FROM showtime_seats ss JOIN showtimes st ON st.id = ss.showtime_id
        WHERE st.room_id = ${roomId}::uuid AND st.status = 'SCHEDULED' AND st.ends_at > ${now}
          AND ss.seat_id = ANY(${seatIds}::uuid[])
        ORDER BY ss.showtime_id, ss.seat_id
        FOR UPDATE OF ss`;
      if (
        !dto.acknowledgeBookings &&
        rows.some((row) => row.status === 'HELD' || row.status === 'SOLD')
      ) {
        throw apiException(
          HttpStatus.CONFLICT,
          CinemaOpsErrorCode.SEATS_HAVE_BOOKINGS,
          'Some seats have bookings in showtimes to come: move them (UC-M05) or confirm',
          { affected: await this.affected(tx, roomId, seatIds) },
        );
      }
      const changed = await tx.$queryRaw<{ showtime_id: string }[]>`
        UPDATE showtime_seats ss SET status = 'BLOCKED', booking_id = NULL, held_until = NULL
        FROM showtimes st
        WHERE st.id = ss.showtime_id AND st.room_id = ${roomId}::uuid AND st.status = 'SCHEDULED'
          AND st.ends_at > ${now} AND ss.seat_id = ANY(${seatIds}::uuid[])
          AND ss.status = 'AVAILABLE'
        RETURNING ss.showtime_id`;
      // A seat already under room-wide maintenance keeps its first incident (and reason).
      const created = await tx.$queryRaw<{ id: string; seat_id: string }[]>`
        INSERT INTO seat_incidents (id, room_id, seat_id, showtime_id, reason, opened_by_id, created_at)
        SELECT gen_random_uuid(), ${roomId}::uuid, seat_id, NULL, ${dto.reason}, ${actorId}::uuid, ${now}
        FROM unnest(${seatIds}::uuid[]) AS seat_id
        ON CONFLICT DO NOTHING
        RETURNING id, seat_id`;
      await writeAuditLog(
        tx,
        {
          action: AuditAction.SEATS_MAINTENANCE,
          entityType: AuditEntity.ROOM,
          entityId: roomId,
          actorId,
          cinemaId,
          note: dto.reason,
          before: {},
          after: {
            seatIds: created.map((row) => row.seat_id),
            showtimeSeatsBlocked: changed.length,
            bookedLeft: rows.filter((row) => row.status === 'HELD' || row.status === 'SOLD').length,
          },
        },
        now,
      );
      return [...new Set(changed.map((row) => row.showtime_id))];
    });
    for (const showtimeId of blocked) this.seatEvents.sold(showtimeId, seatIds);
    return this.get(cinemaId, roomId);
  }

  /** 2a: end maintenance; the seats go back on sale wherever no other open incident covers them. */
  async restore(
    cinemaId: string,
    roomId: string,
    dto: RestoreSeatsDto,
    actorId: string,
  ): Promise<RoomMaintenance> {
    const seatIds = [...new Set(dto.seatIds)].sort();
    const now = this.clock.now();
    const freed = await this.prisma.$transaction(async (tx) => {
      await this.lockRoom(tx, cinemaId, roomId);
      await this.assertSeatsOf(tx, roomId, seatIds);
      const resolved = await tx.$queryRaw<{ seat_id: string }[]>`
        UPDATE seat_incidents SET resolved_at = ${now}, resolved_by_id = ${actorId}::uuid
        WHERE room_id = ${roomId}::uuid AND showtime_id IS NULL AND resolved_at IS NULL
          AND seat_id = ANY(${seatIds}::uuid[])
        RETURNING seat_id`;
      const rows = await tx.$queryRaw<{ showtime_id: string; seat_id: string }[]>`
        UPDATE showtime_seats ss SET status = 'AVAILABLE'
        FROM showtimes st
        WHERE st.id = ss.showtime_id AND st.room_id = ${roomId}::uuid AND st.status = 'SCHEDULED'
          AND st.ends_at > ${now} AND ss.seat_id = ANY(${seatIds}::uuid[]) AND ss.status = 'BLOCKED'
          AND NOT EXISTS (
            SELECT 1 FROM seat_incidents other
            WHERE other.seat_id = ss.seat_id AND other.resolved_at IS NULL
              AND (other.showtime_id IS NULL OR other.showtime_id = ss.showtime_id))
        RETURNING ss.showtime_id, ss.seat_id`;
      await writeAuditLog(
        tx,
        {
          action: AuditAction.SEATS_RESTORED,
          entityType: AuditEntity.ROOM,
          entityId: roomId,
          actorId,
          cinemaId,
          note: 'seats back in use after maintenance',
          before: { seatIds: resolved.map((row) => row.seat_id) },
          after: { showtimeSeatsReopened: rows.length },
        },
        now,
      );
      return rows;
    });
    const byShowtime = new Map<string, string[]>();
    for (const row of freed) {
      byShowtime.set(row.showtime_id, [...(byShowtime.get(row.showtime_id) ?? []), row.seat_id]);
    }
    for (const [showtimeId, ids] of byShowtime) this.seatEvents.released(showtimeId, ids);
    return this.get(cinemaId, roomId);
  }

  private async lockRoom(tx: Tx, cinemaId: string, roomId: string) {
    const [room] = await tx.$queryRaw<{ status: RoomStatus }[]>`
      SELECT status::text AS status FROM rooms
      WHERE id = ${roomId}::uuid AND cinema_id = ${cinemaId}::uuid
      FOR NO KEY UPDATE`;
    if (!room) throw roomNotFound();
    return room;
  }

  private async assertSeatsOf(tx: Tx, roomId: string, seatIds: string[]): Promise<void> {
    const count = await tx.seat.count({ where: { roomId, id: { in: seatIds } } });
    if (count !== seatIds.length) {
      throw validationFailed([{ field: 'seatIds', messages: ['Some seats are not in this room'] }]);
    }
  }

  /** Held or sold seats among `seatIds` in showtimes of the room still to come. */
  private async affected(
    db: Tx | PrismaService,
    roomId: string,
    seatIds: string[],
  ): Promise<AffectedBooking[]> {
    if (seatIds.length === 0) return [];
    const rows = await db.$queryRaw<
      {
        showtime_id: string;
        starts_at: Date;
        movie_title: string;
        seat_id: string;
        row: string;
        number: number;
        booking_id: string;
        booking_code: string;
        status: string;
      }[]
    >`
      SELECT st.id AS showtime_id, st.starts_at, m.title AS movie_title, s.id AS seat_id, s.row,
             s.number, b.id AS booking_id, b.code AS booking_code, ss.status::text AS status
      FROM showtime_seats ss
      JOIN showtimes st ON st.id = ss.showtime_id
      JOIN movies m ON m.id = st.movie_id
      JOIN seats s ON s.id = ss.seat_id
      JOIN bookings b ON b.id = ss.booking_id
      WHERE st.room_id = ${roomId}::uuid AND st.status = 'SCHEDULED' AND st.ends_at > ${this.clock.now()}
        AND ss.seat_id = ANY(${seatIds}::uuid[]) AND ss.status IN ('HELD', 'SOLD')
      ORDER BY st.starts_at, s.row, s.number`;
    return rows.map((row) => ({
      showtimeId: row.showtime_id,
      startsAt: row.starts_at.toISOString(),
      movieTitle: row.movie_title,
      seatId: row.seat_id,
      seatLabel: seatLabel(row),
      bookingId: row.booking_id,
      bookingCode: row.booking_code,
      seatStatus: row.status,
    }));
  }
}
