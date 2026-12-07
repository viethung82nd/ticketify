import { HttpStatus, Injectable } from '@nestjs/common';
import {
  BOOKING_LIMITS,
  type BookingCombo,
  BookingErrorCode,
  BookingStatus,
  BookingTab,
  type Booking as BookingView,
  type Page,
  seatLabel,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import type { Prisma } from '../../generated/prisma/client';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { isHoldExpired } from './booking-rules';

const bookingNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, BookingErrorCode.BOOKING_NOT_FOUND, 'Booking not found');

/**
 * Everything a booking response shows, in one query: Prisma batches each relation level into a
 * single `IN (...)` select, so a page of bookings costs one select per relation, not one per row.
 */
const VIEW_INCLUDE = {
  showtime: {
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      movie: { select: { id: true, title: true, slug: true } },
      room: {
        select: {
          id: true,
          name: true,
          cinema: { select: { id: true, code: true, name: true, address: true } },
        },
      },
    },
  },
  seats: {
    include: {
      showtimeSeat: {
        select: { seatType: true, seat: { select: { row: true, number: true, type: true } } },
      },
    },
  },
  combos: { orderBy: { id: 'asc' } },
  voucherUsage: { select: { voucher: { select: { code: true } } } },
} satisfies Prisma.BookingInclude;

type BookingWithLines = Prisma.BookingGetPayload<{ include: typeof VIEW_INCLUDE }>;

export interface MyBookingsQuery {
  status?: BookingStatus;
  tab?: BookingTab;
  page?: number;
  pageSize?: number;
}

/** Bookings as the API returns them (`POST /bookings`, `GET /bookings/:id`, `GET /me/bookings`). */
@Injectable()
export class BookingViews {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async byId(id: string): Promise<BookingView> {
    const booking = await this.prisma.booking.findUniqueOrThrow({
      where: { id },
      include: VIEW_INCLUDE,
    });
    return this.toView(booking);
  }

  /** One booking of `userId`. Someone else's booking is a 404 as well, never a 403. */
  async ofUser(userId: string, id: string): Promise<BookingView> {
    const booking = await this.prisma.booking.findFirst({
      where: { id, userId },
      include: VIEW_INCLUDE,
    });
    if (!booking) throw bookingNotFound();
    return this.toView(booking);
  }

  /** The user's bookings, newest first, optionally of one status (as stored). */
  async listOfUser(userId: string, query: MyBookingsQuery): Promise<Page<BookingView>> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? BOOKING_LIMITS.listPageSizeDefault;
    const now = this.clock.now();
    // UC-C03: still to come = paid and not over yet, or waiting for a payment that can still
    // land. Everything else (over, expired, cancelled, under review) is history.
    const upcoming: Prisma.BookingWhereInput = {
      OR: [
        { status: BookingStatus.CONFIRMED, showtime: { endsAt: { gt: now } } },
        { status: BookingStatus.PENDING, holdUntil: { gt: now } },
      ],
    };
    const where: Prisma.BookingWhereInput = {
      userId,
      status: query.status,
      ...(query.tab === BookingTab.UPCOMING ? upcoming : {}),
      ...(query.tab === BookingTab.HISTORY ? { NOT: upcoming } : {}),
    };
    const [total, bookings] = await this.prisma.$transaction([
      this.prisma.booking.count({ where }),
      this.prisma.booking.findMany({
        where,
        include: VIEW_INCLUDE,
        // Upcoming: the next showtime first. Otherwise newest booking first.
        orderBy:
          query.tab === BookingTab.UPCOMING
            ? [{ showtime: { startsAt: 'asc' } }, { id: 'asc' }]
            : [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: bookings.map((b) => this.toView(b, now)), total, page, pageSize };
  }

  /** Seats by row then number, combo lines by id. */
  private toView(booking: BookingWithLines, now = this.clock.now()): BookingView {
    const seats = booking.seats
      .map((line) => {
        const { row, number } = line.showtimeSeat.seat;
        // The type the showtime was sold with (UC-A02), not the room's current one.
        const type = line.showtimeSeat.seatType ?? line.showtimeSeat.seat.type;
        return {
          seatId: line.seatId,
          row,
          number,
          label: seatLabel({ row, number }),
          type,
          price: line.price,
          audience: line.audience,
          audienceDiscount: line.audienceDiscount,
        };
      })
      .sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number);
    const combos: BookingCombo[] = booking.combos.map((line) => ({
      comboId: line.comboId,
      name: line.comboName,
      unitPrice: line.unitPrice,
      quantity: line.quantity,
      amount: line.unitPrice * line.quantity,
    }));
    const { showtime } = booking;
    return {
      id: booking.id,
      code: booking.code,
      showtimeId: booking.showtimeId,
      movie: showtime.movie,
      showtime: {
        id: showtime.id,
        startsAt: showtime.startsAt.toISOString(),
        endsAt: showtime.endsAt.toISOString(),
      },
      cinema: showtime.room.cinema,
      room: { id: showtime.room.id, name: showtime.room.name },
      status: booking.status,
      expiresAt: booking.expiresAt.toISOString(),
      holdUntil: booking.holdUntil.toISOString(),
      expired: isHoldExpired(booking, now),
      seats,
      combos,
      subtotal: booking.subtotal,
      discount: booking.discount,
      total: booking.total,
      voucherCode: booking.voucherUsage?.voucher.code ?? null,
      createdAt: booking.createdAt.toISOString(),
    };
  }
}
