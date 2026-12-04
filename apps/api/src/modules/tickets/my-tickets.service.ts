import { HttpStatus, Injectable } from '@nestjs/common';
import {
  BookingErrorCode,
  BookingStatus,
  type MyTicket,
  type MyTickets,
  QrUnavailableReason,
  seatLabel,
  TicketStatus,
} from '@ticketify/shared';
import QRCode from 'qrcode';
import { apiException } from '../../common/errors/api-error';
import { AppConfig } from '../../config/app-config.service';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ticketToken } from './ticket-token';

const bookingNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, BookingErrorCode.BOOKING_NOT_FOUND, 'Booking not found');

/**
 * Why a ticket has no usable QR right now, or `null` when it has one (UC-C03). Only a CONFIRMED
 * booking's ISSUED ticket for a showtime not over yet gets one: a QR that the door would refuse
 * anyway is not shown, so the customer is never sent to the door with it.
 */
export function qrUnavailableReason(
  bookingStatus: BookingStatus,
  ticketStatus: TicketStatus,
  showtimeEndsAt: Date,
  now: Date,
): QrUnavailableReason | null {
  if (bookingStatus !== BookingStatus.CONFIRMED) return QrUnavailableReason.NOT_CONFIRMED;
  if (ticketStatus === TicketStatus.CHECKED_IN) return QrUnavailableReason.CHECKED_IN;
  if (ticketStatus === TicketStatus.VOID) return QrUnavailableReason.VOID;
  if (showtimeEndsAt.getTime() <= now.getTime()) return QrUnavailableReason.SHOWTIME_ENDED;
  return null;
}

/** The customer's own tickets with their QR (UC-C03). */
@Injectable()
export class MyTicketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly config: AppConfig,
  ) {}

  /** Someone else's booking is a 404, never a 403 (same rule as `GET /bookings/:id`). */
  ofUser(userId: string, bookingId: string): Promise<MyTickets> {
    return this.load({ id: bookingId, userId });
  }

  /** Any booking's tickets, for counter staff printing them (UC-S03); the caller checks scope. */
  ofBooking(bookingId: string): Promise<MyTickets> {
    return this.load({ id: bookingId });
  }

  private async load(where: { id: string; userId?: string }): Promise<MyTickets> {
    const booking = await this.prisma.booking.findFirst({
      where,
      select: {
        id: true,
        status: true,
        showtime: { select: { endsAt: true } },
        tickets: {
          select: {
            code: true,
            status: true,
            checkedInAt: true,
            showtimeSeat: { select: { seat: { select: { row: true, number: true } } } },
          },
        },
      },
    });
    if (!booking) throw bookingNotFound();
    const now = this.clock.now();
    const secret = this.config.get('TICKET_QR_SECRET');
    const tickets = await Promise.all(
      booking.tickets.map(async (ticket): Promise<MyTicket & { row: string; number: number }> => {
        const { row, number } = ticket.showtimeSeat.seat;
        const reason = qrUnavailableReason(
          booking.status,
          ticket.status,
          booking.showtime.endsAt,
          now,
        );
        const payload = reason === null ? ticketToken(ticket.code, secret) : null;
        return {
          row,
          number,
          code: ticket.code,
          seatLabel: seatLabel({ row, number }),
          status: ticket.status,
          checkedInAt: ticket.checkedInAt?.toISOString() ?? null,
          qrPayload: payload,
          qrImage:
            payload === null
              ? null
              : await QRCode.toDataURL(payload, {
                  errorCorrectionLevel: 'M',
                  margin: 2,
                  width: 240,
                }),
          qrUnavailableReason: reason,
        };
      }),
    );
    return {
      bookingId: booking.id,
      tickets: tickets
        .sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number)
        .map(({ row: _row, number: _number, ...ticket }) => ticket),
    };
  }
}
