import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type SeatIncident,
  type SeatIncidentRequest,
  seatLabel,
  ShowtimeErrorCode,
  StaffErrorCode,
} from '@ticketify/shared';
import { apiException, validationFailed } from '../../common/errors/api-error';
import { assertRoomInScope, roomsInScope, type ScopedActor } from '../../common/room-scope';
import { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { SeatEvents } from '../realtime/seat-events';

type Tx = Prisma.TransactionClient;

interface IncidentRow {
  id: string;
  room_id: string;
  room_name: string;
  seat_id: string;
  seat_row: string;
  seat_number: number;
  showtime_id: string | null;
  starts_at: Date | null;
  movie_title: string | null;
  reason: string;
  opened_by_name: string;
  created_at: Date;
}

const viewOf = (row: IncidentRow): SeatIncident => ({
  id: row.id,
  roomId: row.room_id,
  roomName: row.room_name,
  seatId: row.seat_id,
  seatLabel: seatLabel({ row: row.seat_row, number: row.seat_number }),
  showtimeId: row.showtime_id,
  showtimeStartsAt: row.starts_at?.toISOString() ?? null,
  movieTitle: row.movie_title,
  reason: row.reason,
  openedByName: row.opened_by_name,
  createdAt: row.created_at.toISOString(),
});

const INCIDENT_SELECT = Prisma.sql`
  SELECT i.id, i.room_id, r.name AS room_name, i.seat_id, s.row AS seat_row,
         s.number AS seat_number, i.showtime_id, st.starts_at, m.title AS movie_title,
         i.reason, u.full_name AS opened_by_name, i.created_at
  FROM seat_incidents i
  JOIN rooms r ON r.id = i.room_id
  JOIN seats s ON s.id = i.seat_id
  JOIN users u ON u.id = i.opened_by_id
  LEFT JOIN showtimes st ON st.id = i.showtime_id
  LEFT JOIN movies m ON m.id = st.movie_id`;

/**
 * Broken seats (UC-S06). Blocking takes the seat rows of the showtimes concerned FOR UPDATE, in
 * seat order, and moves them only if every one is AVAILABLE: a hold (which takes the same rows
 * FOR UPDATE NOWAIT) and a block can never both win a seat. A room-wide incident also locks the
 * room row as showtime creation does, so a showtime is either created before it (and blocked
 * here) or after it (and created with the seat BLOCKED).
 */
@Injectable()
export class SeatIncidentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly seatEvents: SeatEvents,
  ) {}

  async listOpen(actor: ScopedActor, roomId?: string): Promise<SeatIncident[]> {
    const rooms = await roomsInScope(this.prisma, actor);
    const rows = await this.prisma.$queryRaw<IncidentRow[]>`
      ${INCIDENT_SELECT}
      WHERE i.resolved_at IS NULL
        AND (st.id IS NULL OR st.ends_at > ${this.clock.now()})
        ${roomId ? Prisma.sql`AND i.room_id = ${roomId}::uuid` : Prisma.empty}
        ${rooms === 'ALL' ? Prisma.empty : Prisma.sql`AND i.room_id = ANY(${rooms}::uuid[])`}
      ORDER BY r.name, s.row, s.number, st.starts_at NULLS FIRST`;
    return rows.map(viewOf);
  }

  async open(actor: ScopedActor, request: SeatIncidentRequest): Promise<SeatIncident[]> {
    await assertRoomInScope(this.prisma, actor, request.roomId);
    const seatIds = [...new Set(request.seatIds)].sort();
    const now = this.clock.now();
    const { ids, blocked } = await this.prisma.$transaction(async (tx) => {
      if (!request.showtimeId) {
        await tx.$executeRaw`SELECT 1 FROM rooms WHERE id = ${request.roomId}::uuid FOR NO KEY UPDATE`;
      }
      const showtimeIds = await this.showtimesOf(tx, request, now);
      const seats = await tx.$queryRaw<{ id: string; row: string; number: number }[]>`
        SELECT id, row, number FROM seats
        WHERE room_id = ${request.roomId}::uuid AND id = ANY(${seatIds}::uuid[])`;
      if (seats.length !== seatIds.length) {
        throw validationFailed([
          { field: 'seatIds', messages: ['Some seats are not in this room'] },
        ]);
      }

      const rows = await tx.$queryRaw<{ showtime_id: string; seat_id: string; status: string }[]>`
        SELECT showtime_id, seat_id, status::text AS status FROM showtime_seats
        WHERE showtime_id = ANY(${showtimeIds}::uuid[]) AND seat_id = ANY(${seatIds}::uuid[])
        ORDER BY showtime_id, seat_id
        FOR UPDATE`;
      const taken = new Set(
        rows
          .filter((row) => row.status === 'HELD' || row.status === 'SOLD')
          .map((row) => row.seat_id),
      );
      if (taken.size > 0) {
        throw apiException(
          HttpStatus.CONFLICT,
          StaffErrorCode.SEAT_NOT_BLOCKABLE,
          'Some seats are held or sold: nothing was blocked',
          { seatLabels: seats.filter((seat) => taken.has(seat.id)).map(seatLabel) },
        );
      }
      await tx.$executeRaw`
        UPDATE showtime_seats SET status = 'BLOCKED', booking_id = NULL, held_until = NULL
        WHERE showtime_id = ANY(${showtimeIds}::uuid[]) AND seat_id = ANY(${seatIds}::uuid[])
          AND status = 'AVAILABLE'`;

      // A seat already open for the same scope keeps its first incident (and reason).
      const created = await tx.$queryRaw<{ id: string; seat_id: string }[]>`
        INSERT INTO seat_incidents (id, room_id, seat_id, showtime_id, reason, opened_by_id, created_at)
        SELECT gen_random_uuid(), ${request.roomId}::uuid, seat_id, ${request.showtimeId ?? null}::uuid,
               ${request.reason.trim()}, ${actor.id}::uuid, ${now}
        FROM unnest(${seatIds}::uuid[]) AS seat_id
        ON CONFLICT DO NOTHING
        RETURNING id, seat_id`;
      for (const incident of created) {
        await this.audit(tx, AuditAction.SEAT_BLOCKED, incident.id, actor.id, request.reason, now, {
          seatId: incident.seat_id,
          showtimeId: request.showtimeId ?? null,
        });
      }
      return { ids: created.map((row) => row.id), blocked: showtimeIds };
    });
    for (const showtimeId of blocked) this.seatEvents.sold(showtimeId, seatIds);
    return this.byIds(ids);
  }

  /** Puts the seat back on sale where no other open incident still covers it. */
  async resolve(actor: ScopedActor, id: string): Promise<void> {
    const now = this.clock.now();
    const freed = await this.prisma.$transaction(async (tx) => {
      const [incident] = await tx.$queryRaw<
        { room_id: string; seat_id: string; showtime_id: string | null; reason: string }[]
      >`
        SELECT room_id, seat_id, showtime_id, reason FROM seat_incidents
        WHERE id = ${id}::uuid AND resolved_at IS NULL FOR UPDATE`;
      if (!incident) {
        throw apiException(
          HttpStatus.NOT_FOUND,
          StaffErrorCode.SEAT_INCIDENT_NOT_FOUND,
          'No open incident with this id',
        );
      }
      await assertRoomInScope(tx, actor, incident.room_id);
      await tx.$executeRaw`
        UPDATE seat_incidents SET resolved_at = ${now}, resolved_by_id = ${actor.id}::uuid
        WHERE id = ${id}::uuid`;
      const rows = await tx.$queryRaw<{ showtime_id: string }[]>`
        UPDATE showtime_seats ss SET status = 'AVAILABLE'
        FROM showtimes st
        WHERE st.id = ss.showtime_id AND ss.seat_id = ${incident.seat_id}::uuid
          AND ss.status = 'BLOCKED' AND st.ends_at > ${now}
          ${incident.showtime_id ? Prisma.sql`AND ss.showtime_id = ${incident.showtime_id}::uuid` : Prisma.empty}
          AND NOT EXISTS (
            SELECT 1 FROM seat_incidents other
            WHERE other.seat_id = ss.seat_id AND other.resolved_at IS NULL
              AND (other.showtime_id IS NULL OR other.showtime_id = ss.showtime_id))
        RETURNING ss.showtime_id`;
      await this.audit(tx, AuditAction.SEAT_UNBLOCKED, id, actor.id, incident.reason, now, {
        seatId: incident.seat_id,
        showtimeId: incident.showtime_id,
      });
      return { seatId: incident.seat_id, showtimeIds: rows.map((row) => row.showtime_id) };
    });
    for (const showtimeId of freed.showtimeIds)
      this.seatEvents.released(showtimeId, [freed.seatId]);
  }

  /** The showtime asked for, or every showtime of the room not over yet. */
  private async showtimesOf(tx: Tx, request: SeatIncidentRequest, now: Date): Promise<string[]> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM showtimes
      WHERE room_id = ${request.roomId}::uuid AND status = 'SCHEDULED' AND ends_at > ${now}
        ${request.showtimeId ? Prisma.sql`AND id = ${request.showtimeId}::uuid` : Prisma.empty}`;
    if (request.showtimeId && rows.length === 0) {
      throw apiException(
        HttpStatus.NOT_FOUND,
        ShowtimeErrorCode.SHOWTIME_NOT_FOUND,
        'No showtime of this room still to come with this id',
      );
    }
    return rows.map((row) => row.id);
  }

  private async byIds(ids: string[]): Promise<SeatIncident[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.$queryRaw<IncidentRow[]>`
      ${INCIDENT_SELECT} WHERE i.id = ANY(${ids}::uuid[]) ORDER BY s.row, s.number`;
    return rows.map(viewOf);
  }

  private audit(
    tx: Tx,
    action: AuditAction,
    id: string,
    actorId: string,
    note: string,
    now: Date,
    after: Record<string, string | null>,
  ) {
    return writeAuditLog(
      tx,
      {
        action,
        entityType: AuditEntity.SEAT_INCIDENT,
        entityId: id,
        actorId,
        note,
        before: {},
        after,
      },
      now,
    );
  }
}
