import { HttpStatus, Injectable } from '@nestjs/common';
import {
  BookingStatus,
  maskPhone,
  SalesChannel,
  ReprintErrorCode,
  type ReprintRequest,
  STAFF_LOOKUP_LIMIT,
  StaffErrorCode,
  type TicketPrint,
  TicketStatus,
  type StaffLookupHit,
} from '@ticketify/shared';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { apiException } from '../../common/errors/api-error';
import { assertRoomInScope, roomsInScope, type ScopedActor } from '../../common/room-scope';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BookingViews } from '../bookings/booking-views';
import { ManagerApprovalService } from '../cinema-ops/manager-approval.service';
import { MyTicketsService } from '../tickets/my-tickets.service';

/** A booking code as printed (letters and digits); anything else is read as a phone number. */
const CODE_PATTERN = /^[A-Za-z0-9]{6,16}$/;

/**
 * The counter's desk work (UC-S03): finding a booking by its code or the customer's phone, and
 * the data of its paper tickets. Only bookings of the staff member's rooms are found or printed.
 */
@Injectable()
export class DeskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly views: BookingViews,
    private readonly tickets: MyTicketsService,
    private readonly approvals: ManagerApprovalService,
  ) {}

  /**
   * Newest first, at most STAFF_LOOKUP_LIMIT, only in the actor's rooms. A phone matches the
   * account or the counter one; the phone sent back is masked here, never whole.
   */
  async lookup(actor: ScopedActor, query: string): Promise<StaffLookupHit[]> {
    const q = query.trim();
    const digits = q.replace(/[\s.-]/g, '');
    const rooms = await roomsInScope(this.prisma, actor);
    const found = await this.prisma.booking.findMany({
      where: {
        ...(CODE_PATTERN.test(q) && !/^\d+$/.test(q)
          ? { code: q.toUpperCase() }
          : { OR: [{ customerPhone: digits }, { user: { phone: digits } }] }),
        ...(rooms === 'ALL' ? {} : { showtime: { roomId: { in: rooms } } }),
      },
      orderBy: { createdAt: 'desc' },
      take: STAFF_LOOKUP_LIMIT,
      select: { id: true, channel: true, customerPhone: true, user: { select: { phone: true } } },
    });
    return Promise.all(
      found.map(async (booking) => {
        // A counter booking belongs to the cashier: its customer is only the phone given.
        const phone =
          booking.channel === SalesChannel.POS ? booking.customerPhone : booking.user.phone;
        return {
          ...(await this.views.byId(booking.id)),
          customerPhone: phone ? maskPhone(phone) : null,
        };
      }),
    );
  }

  /**
   * A CONFIRMED booking's tickets with their QR, the first time (UC-S03). Every print is audited
   * and counted on the tickets (`print_count`, UC-M06); once printed, another copy needs the
   * manager: 409 REPRINT_NEEDS_APPROVAL, then `reprint`.
   */
  async print(actor: ScopedActor, bookingId: string): Promise<TicketPrint> {
    const booking = await this.printable(actor, bookingId);
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ print_count: number }[]>`
        SELECT print_count FROM tickets WHERE booking_id = ${bookingId}::uuid
        ORDER BY id FOR UPDATE`;
      const printed = Math.max(0, ...rows.map((row) => row.print_count));
      if (printed > 0) {
        throw apiException(
          HttpStatus.CONFLICT,
          ReprintErrorCode.REPRINT_NEEDS_APPROVAL,
          'These tickets were printed already: a reprint needs the manager',
          { printCount: printed },
        );
      }
      await tx.ticket.updateMany({ where: { bookingId }, data: { printCount: { increment: 1 } } });
      await writeAuditLog(
        tx,
        {
          action: AuditAction.TICKETS_PRINTED,
          entityType: AuditEntity.BOOKING,
          entityId: bookingId,
          actorId: actor.id,
          cinemaId: booking.cinemaId,
          note: 'In vé tại quầy',
          before: {},
          after: { tickets: rows.length },
        },
        now,
      );
    });
    return this.sheet(actor, bookingId, booking.provider, now);
  }

  /**
   * UC-M06: another copy of the tickets not scanned yet, approved by the cinema's manager (email
   * + PIN at the counter, or their own PIN). A ticket already scanned is never reprinted (3a):
   * 409 TICKET_CHECKED_IN with the time, nothing printed. Same QR (the ticket's signed code), so
   * the copy cannot let a second person in. One `ticket_reprints` row per ticket, audited.
   */
  async reprint(actor: AuthUser, bookingId: string, request: ReprintRequest): Promise<TicketPrint> {
    const booking = await this.printable(actor, bookingId);
    const approverId = await this.approvals.approve(actor, booking.cinemaId, request);
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { id: string; status: TicketStatus; checked_in_at: Date | null; code: string }[]
      >`
        SELECT id, status::text AS status, checked_in_at, code FROM tickets
        WHERE booking_id = ${bookingId}::uuid ORDER BY id FOR UPDATE`;
      const scanned = rows.filter((row) => row.status === TicketStatus.CHECKED_IN);
      if (scanned.length > 0) {
        throw apiException(
          HttpStatus.CONFLICT,
          ReprintErrorCode.TICKET_CHECKED_IN,
          'A ticket was already scanned at the door: no copy can be printed',
          {
            checkedInAt: scanned[0]!.checked_in_at?.toISOString() ?? null,
            ticketCodes: scanned.map((row) => row.code),
          },
        );
      }
      await tx.ticket.updateMany({ where: { bookingId }, data: { printCount: { increment: 1 } } });
      await tx.ticketReprint.createMany({
        data: rows.map((row) => ({
          ticketId: row.id,
          bookingId,
          cinemaId: booking.cinemaId,
          requestedById: actor.id,
          approvedById: approverId,
          reason: request.reason,
          createdAt: now,
        })),
      });
      await writeAuditLog(
        tx,
        {
          action: AuditAction.TICKETS_REPRINTED,
          entityType: AuditEntity.BOOKING,
          entityId: bookingId,
          actorId: actor.id,
          cinemaId: booking.cinemaId,
          note: request.reason,
          before: {},
          after: { tickets: rows.length, approverId },
        },
        now,
      );
    });
    return this.sheet(actor, bookingId, booking.provider, now);
  }

  private async printable(actor: ScopedActor, bookingId: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        status: true,
        showtime: { select: { roomId: true, room: { select: { cinemaId: true } } } },
        payments: { where: { status: 'SUCCESS' }, select: { provider: true } },
      },
    });
    if (!booking || booking.status !== BookingStatus.CONFIRMED) {
      throw apiException(
        HttpStatus.NOT_FOUND,
        StaffErrorCode.BOOKING_NOT_PRINTABLE,
        'No paid booking with this id',
      );
    }
    await assertRoomInScope(this.prisma, actor, booking.showtime.roomId);
    return {
      cinemaId: booking.showtime.room.cinemaId,
      provider: booking.payments[0]?.provider ?? null,
    };
  }

  private async sheet(
    actor: ScopedActor,
    bookingId: string,
    provider: TicketPrint['paidWith'],
    now: Date,
  ): Promise<TicketPrint> {
    const [view, tickets, cashier] = await Promise.all([
      this.views.byId(bookingId),
      this.tickets.ofBooking(bookingId),
      this.prisma.user.findUniqueOrThrow({ where: { id: actor.id }, select: { fullName: true } }),
    ]);
    return {
      booking: view,
      tickets: tickets.tickets,
      paidWith: provider,
      cashierName: cashier.fullName,
      printedAt: now.toISOString(),
    };
  }
}
