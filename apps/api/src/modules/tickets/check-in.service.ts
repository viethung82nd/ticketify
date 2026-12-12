import { Injectable, Logger } from '@nestjs/common';
import { assertRoomInScope } from '../../common/room-scope';
import {
  type CheckedTicket,
  CheckInResult,
  type CheckInResponse,
  type Role,
  type SeatType,
  TICKET_LIMITS,
  TicketStatus,
} from '@ticketify/shared';
import { AppConfig } from '../../config/app-config.service';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { TicketEvents } from '../realtime/ticket-events';
import { CheckInCodeLimiter } from './check-in-code-limiter';
import { readTicketToken } from './ticket-token';

/** What the check-in was asked to let in, and at which door. */
export interface CheckInInput {
  /** The whole QR payload, signature included. */
  token?: string;
  /** A code typed by hand (no signature to check). */
  code?: string;
  /** The showtime whose door is being watched; omitted means "any showtime". */
  showtimeId?: string;
  /** The staff member scanning, recorded on the ticket. */
  staffId: string;
  /** Scoped roles (UC-A08) may only check in showtimes of the rooms in their scope. */
  staffRole?: Role;
}

interface TicketRow {
  code: string;
  status: TicketStatus;
  checked_in_at: Date | null;
  showtime_id: string;
  room_id: string;
  seat_row: string;
  seat_number: number;
  seat_type: SeatType;
  movie_title: string;
  room_name: string;
  starts_at: Date;
  ends_at: Date;
  booking_code: string;
  booking_id: string;
  user_id: string;
  checked_in_by_name: string | null;
}

const viewOf = (
  row: TicketRow,
  checkedInAt: Date | null,
  status: TicketStatus,
  checkedInByName: string | null = row.checked_in_by_name,
): CheckedTicket => ({
  code: row.code,
  seatLabel: `${row.seat_row}${row.seat_number}`,
  seatType: row.seat_type,
  status,
  movieTitle: row.movie_title,
  roomName: row.room_name,
  showtimeStartsAt: row.starts_at.toISOString(),
  showtimeId: row.showtime_id,
  bookingCode: row.booking_code,
  checkedInAt: checkedInAt?.toISOString() ?? null,
  checkedInByName: checkedInAt ? checkedInByName : null,
});

/**
 * Checking one ticket in at the door (PLAN §7, ROADMAP 4.7).
 *
 * The decision is made by one statement:
 * `UPDATE tickets SET status = 'CHECKED_IN' … WHERE code = $1 AND status = 'ISSUED'`.
 * Two doors scanning the same ticket at the same moment therefore produce exactly one `OK` and
 * one `ALREADY_USED`, with no lock and no transaction — the row's own state is the arbiter.
 *
 * The showtime is checked before that statement, so a ticket shown at the wrong door is reported
 * and left untouched, ready for its own door.
 *
 * A signed QR token is only a cheap filter: a forged or mistyped code is refused without touching
 * the database. It grants nothing by itself — the status check above is what lets someone in.
 *
 * A typed code has no signature, so typed codes that match no ticket are limited per staff member
 * (`CheckInCodeLimiter`); a typed code that finds a ticket, whatever its verdict, costs nothing.
 */
@Injectable()
export class CheckInService {
  private readonly logger = new Logger(CheckInService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly config: AppConfig,
    private readonly codeLimiter: CheckInCodeLimiter,
    private readonly ticketEvents: TicketEvents,
  ) {}

  async check(input: CheckInInput): Promise<CheckInResponse> {
    if (input.token) return this.verdict(input);

    await this.codeLimiter.take(input.staffId);
    let response: CheckInResponse;
    try {
      response = await this.verdict(input);
    } catch (error) {
      await this.codeLimiter.giveBack(input.staffId);
      throw error;
    }
    if (response.result !== CheckInResult.NOT_FOUND) {
      await this.codeLimiter.giveBack(input.staffId);
    }
    return response;
  }

  private async verdict(input: CheckInInput): Promise<CheckInResponse> {
    const code = this.codeOf(input);
    if (!code) return { result: CheckInResult.NOT_FOUND };

    const ticket = await this.read(code);
    if (ticket) return this.checkTicket(ticket, input);
    return input.code ? this.checkBooking(code, input) : { result: CheckInResult.NOT_FOUND };
  }

  /**
   * A booking code typed by hand: every ticket of the booking, one after the other, each with the
   * same single-statement decision as a scan. The summary is `OK` when anyone went in.
   */
  private async checkBooking(code: string, input: CheckInInput): Promise<CheckInResponse> {
    const codes = await this.prisma.$queryRaw<{ code: string }[]>`
      SELECT t.code FROM tickets t
      JOIN bookings b ON b.id = t.booking_id
      JOIN seats s ON s.id = t.seat_id
      WHERE b.code = ${code}
      ORDER BY s.row, s.number`;
    const batch: CheckInResponse[] = [];
    for (const row of codes) {
      const ticket = await this.read(row.code);
      if (ticket) batch.push(await this.checkTicket(ticket, input));
    }
    if (batch.length === 0) return this.unpaidOrNotFound(code, input);
    const summary = batch.find((one) => one.result === CheckInResult.OK) ?? batch[0]!;
    return { result: summary.result, ticket: summary.ticket, batch };
  }

  /** A booking with no ticket yet: UNPAID while it waits for payment, in the staff's rooms. */
  private async unpaidOrNotFound(code: string, input: CheckInInput): Promise<CheckInResponse> {
    const [booking] = await this.prisma.$queryRaw<{ room_id: string }[]>`
      SELECT st.room_id FROM bookings b JOIN showtimes st ON st.id = b.showtime_id
      WHERE b.code = ${code} AND b.status = 'PENDING'`;
    if (!booking) return { result: CheckInResult.NOT_FOUND };
    if (input.staffRole) {
      await assertRoomInScope(
        this.prisma,
        { id: input.staffId, role: input.staffRole },
        booking.room_id,
      );
    }
    return { result: CheckInResult.UNPAID };
  }

  /**
   * Takes back check-ins this staff member made within `TICKET_LIMITS.undoWindowSeconds` (a ticket
   * scanned by mistake). Only their own, only that recent: anything else stays CHECKED_IN. Each
   * booking touched gets one audit entry, written with the change or not at all.
   */
  async undo(staffId: string, codes: string[]): Promise<string[]> {
    const now = this.clock.now();
    const since = new Date(now.getTime() - TICKET_LIMITS.undoWindowSeconds * 1000);
    const rows = await this.prisma.$transaction(async (tx) => {
      const undone = await tx.$queryRaw<
        { code: string; seat_label: string; booking_id: string; cinema_id: string }[]
      >`
        WITH undone AS (
          UPDATE tickets
          SET status = 'ISSUED', checked_in_at = NULL, checked_in_by_id = NULL, updated_at = ${now}
          WHERE code = ANY(${codes}::text[]) AND status = 'CHECKED_IN'
            AND checked_in_by_id = ${staffId}::uuid AND checked_in_at >= ${since}
          RETURNING code, booking_id, showtime_id, seat_id
        )
        SELECT u.code, u.booking_id, r.cinema_id, CONCAT(se.row, se.number) AS seat_label
        FROM undone u
        JOIN showtimes s ON s.id = u.showtime_id
        JOIN rooms r ON r.id = s.room_id
        JOIN seats se ON se.id = u.seat_id
        ORDER BY u.code`;
      const byBooking = new Map<string, typeof undone>();
      for (const row of undone)
        byBooking.set(row.booking_id, [...(byBooking.get(row.booking_id) ?? []), row]);
      for (const [bookingId, tickets] of byBooking) {
        await writeAuditLog(
          tx,
          {
            action: AuditAction.CHECK_IN_UNDONE,
            entityType: AuditEntity.BOOKING,
            entityId: bookingId,
            actorId: staffId,
            cinemaId: tickets[0]!.cinema_id,
            note: 'Hoàn tác soát vé ở cửa',
            before: { status: 'CHECKED_IN', seats: tickets.map((one) => one.seat_label) },
            after: { status: 'ISSUED', codes: tickets.map((one) => one.code) },
          },
          now,
        );
      }
      return undone;
    });
    if (rows.length > 0)
      this.logger.log(`Check-in undone for ${rows.length} ticket(s) by ${staffId}`);
    return rows.map((row) => row.code);
  }

  private async checkTicket(ticket: TicketRow, input: CheckInInput): Promise<CheckInResponse> {
    const code = ticket.code;
    if (input.staffRole) {
      await assertRoomInScope(
        this.prisma,
        { id: input.staffId, role: input.staffRole },
        ticket.room_id,
      );
    }

    if (input.showtimeId && ticket.showtime_id !== input.showtimeId) {
      return {
        result: CheckInResult.WRONG_SHOWTIME,
        ticket: viewOf(ticket, ticket.checked_in_at, ticket.status),
      };
    }
    if (ticket.status === TicketStatus.VOID) {
      return { result: CheckInResult.VOID, ticket: viewOf(ticket, null, ticket.status) };
    }

    const now = this.clock.now();
    // Same cut-off as the customer's QR (QrUnavailableReason.SHOWTIME_ENDED).
    if (ticket.status === TicketStatus.ISSUED && ticket.ends_at <= now) {
      return { result: CheckInResult.SHOWTIME_ENDED, ticket: viewOf(ticket, null, ticket.status) };
    }
    const doorsOpenAt = ticket.starts_at.getTime() - TICKET_LIMITS.doorsOpenMinutes * 60_000;
    if (ticket.status === TicketStatus.ISSUED && now.getTime() < doorsOpenAt) {
      return { result: CheckInResult.TOO_EARLY, ticket: viewOf(ticket, null, ticket.status) };
    }
    const [checked] = await this.prisma.$queryRaw<{ checked_in_at: Date; by_name: string }[]>`
      UPDATE tickets
      SET status = 'CHECKED_IN', checked_in_at = ${now}, checked_in_by_id = ${input.staffId}::uuid,
          updated_at = ${now}
      WHERE code = ${code} AND status = 'ISSUED'
      RETURNING checked_in_at,
                (SELECT full_name FROM users WHERE id = ${input.staffId}::uuid) AS by_name`;
    if (checked) {
      this.logger.log(`Check-in ${code} (booking ${ticket.booking_code}) by ${input.staffId}`);
      // UC-C03: the customer's open pages drop this QR now (best-effort, after the commit).
      this.ticketEvents.checkedIn(ticket.user_id, {
        bookingId: ticket.booking_id,
        ticketCode: code,
        checkedInAt: checked.checked_in_at.toISOString(),
      });
      return {
        result: CheckInResult.OK,
        ticket: viewOf(ticket, checked.checked_in_at, TicketStatus.CHECKED_IN, checked.by_name),
      };
    }

    // The update changed nothing: it was already checked in, here or at another door a moment ago.
    const again = (await this.read(code)) ?? ticket;
    this.logger.warn(
      `Check-in ${code} (booking ${ticket.booking_code}) refused: already ${again.status}`,
    );
    return {
      result: again.status === TicketStatus.VOID ? CheckInResult.VOID : CheckInResult.ALREADY_USED,
      ticket: viewOf(again, again.checked_in_at, again.status),
    };
  }

  /** The ticket code behind the request, or `undefined` for a token that does not check out. */
  private codeOf(input: CheckInInput): string | undefined {
    if (input.token) {
      return readTicketToken(input.token, this.config.get('TICKET_QR_SECRET')) ?? undefined;
    }
    return input.code?.trim().toUpperCase();
  }

  private async read(code: string): Promise<TicketRow | undefined> {
    const [row] = await this.prisma.$queryRaw<TicketRow[]>`
      SELECT t.code, t.status::text AS status, t.checked_in_at, t.showtime_id, st.room_id,
             s.row AS seat_row, s.number AS seat_number, s.type::text AS seat_type,
             m.title AS movie_title, r.name AS room_name, st.starts_at, st.ends_at, b.code AS booking_code,
             b.id AS booking_id, b.user_id, u.full_name AS checked_in_by_name
      FROM tickets t
      LEFT JOIN users u ON u.id = t.checked_in_by_id
      JOIN seats s ON s.id = t.seat_id
      JOIN showtimes st ON st.id = t.showtime_id
      JOIN movies m ON m.id = st.movie_id
      JOIN rooms r ON r.id = st.room_id
      JOIN bookings b ON b.id = t.booking_id
      WHERE t.code = ${code}`;
    return row;
  }
}
