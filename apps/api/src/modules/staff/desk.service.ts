import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type Booking as BookingView,
  BookingStatus,
  STAFF_LOOKUP_LIMIT,
  StaffErrorCode,
  type TicketPrint,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import { assertRoomInScope, roomsInScope, type ScopedActor } from '../../common/room-scope';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BookingViews } from '../bookings/booking-views';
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
  ) {}

  /** Newest first, at most STAFF_LOOKUP_LIMIT. A phone matches the account or the counter one. */
  async lookup(actor: ScopedActor, query: string): Promise<BookingView[]> {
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
      select: { id: true },
    });
    return Promise.all(found.map((booking) => this.views.byId(booking.id)));
  }

  /** A CONFIRMED booking's tickets with their QR. Every print is written to the audit log. */
  async print(actor: ScopedActor, bookingId: string): Promise<TicketPrint> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        status: true,
        showtime: { select: { roomId: true } },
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

    const now = this.clock.now();
    const [view, tickets, cashier] = await Promise.all([
      this.views.byId(bookingId),
      this.tickets.ofBooking(bookingId),
      this.prisma.user.findUniqueOrThrow({ where: { id: actor.id }, select: { fullName: true } }),
    ]);
    await this.prisma.$transaction((tx) =>
      writeAuditLog(
        tx,
        {
          action: AuditAction.TICKETS_PRINTED,
          entityType: AuditEntity.BOOKING,
          entityId: bookingId,
          actorId: actor.id,
          note: 'In vé tại quầy',
          before: {},
          after: { tickets: tickets.tickets.length },
        },
        now,
      ),
    );
    return {
      booking: view,
      tickets: tickets.tickets,
      paidWith: booking.payments[0]?.provider ?? null,
      cashierName: cashier.fullName,
      printedAt: now.toISOString(),
    };
  }
}
