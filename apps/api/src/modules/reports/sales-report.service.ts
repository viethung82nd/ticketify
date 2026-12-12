import { Injectable } from '@nestjs/common';
import {
  addDays,
  cinemaDayRange,
  daysInRange,
  type RoomFormat,
  SALES_REPORT_LIMITS,
  type SalesChannel,
  type SalesFigures,
  type SalesReport,
} from '@ticketify/shared';
import { validationFailed } from '../../common/errors/api-error';
import { AppConfig } from '../../config/app-config.service';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';

export interface SalesReportFilters {
  from: string;
  to: string;
  movieId?: string;
  roomId?: string;
  roomFormat?: RoomFormat;
  channel?: SalesChannel;
  /** UC-M11: the manager's cinema, from the path (never from the query). */
  cinemaId?: string;
}

interface SalesRow {
  day: string;
  movie_id: string;
  movie_title: string;
  bookings: number;
  tickets: number;
  ticket_revenue: bigint;
  combo_revenue: bigint;
  voucher_discount: bigint;
  revenue: bigint;
}

const ZERO: SalesFigures = {
  bookings: 0,
  tickets: 0,
  ticketRevenue: 0,
  comboRevenue: 0,
  voucherDiscount: 0,
  revenue: 0,
};

const add = (a: SalesFigures, b: SalesFigures): SalesFigures => ({
  bookings: a.bookings + b.bookings,
  tickets: a.tickets + b.tickets,
  ticketRevenue: a.ticketRevenue + b.ticketRevenue,
  comboRevenue: a.comboRevenue + b.comboRevenue,
  voucherDiscount: a.voucherDiscount + b.voucherDiscount,
  revenue: a.revenue + b.revenue,
});

/**
 * The sales report (UC-A10). Read only: three aggregate queries over the bookings CONFIRMED in
 * the range (by `confirmedAt`, cinema days), the second payments that were or must be refunded,
 * and the seats of the showtimes starting in the range. Every filter is a condition on the
 * booking's showtime, room or channel, shared by the three queries.
 */
@Injectable()
export class SalesReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  async report(filters: SalesReportFilters): Promise<SalesReport> {
    if (filters.from > filters.to) {
      throw validationFailed([
        { field: 'to', messages: ['to must be the same day as from or later'] },
      ]);
    }
    if (daysInRange(filters.from, filters.to) > SALES_REPORT_LIMITS.daysMax) {
      throw validationFailed([
        { field: 'to', messages: [`at most ${SALES_REPORT_LIMITS.daysMax} days`] },
      ]);
    }
    const timeZone = this.config.get('CINEMA_TZ');
    const start = cinemaDayRange(filters.from, timeZone).from;
    const end = cinemaDayRange(filters.to, timeZone).to;
    const where = this.conditions(filters);

    const [rows, refunds, seats, names] = await Promise.all([
      this.prisma.$queryRaw<SalesRow[]>`
        SELECT to_char(b.confirmed_at AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') AS day,
               m.id AS movie_id, m.title AS movie_title,
               -- MC-14: an exchanged booking keeps its money in the figures (the new booking only
               -- adds the difference it collected); bookings and tickets count the live ones.
               (count(*) FILTER (WHERE b.status = 'CONFIRMED'))::int AS bookings,
               coalesce(sum(seat.tickets) FILTER (WHERE b.status = 'CONFIRMED'), 0)::int AS tickets,
               coalesce(sum(seat.amount), 0)::bigint AS ticket_revenue,
               coalesce(sum(combo.amount), 0)::bigint AS combo_revenue,
               sum(b.discount)::bigint AS voucher_discount,
               sum(b.total)::bigint AS revenue
        FROM bookings b
        JOIN showtimes s ON s.id = b.showtime_id
        JOIN rooms r ON r.id = s.room_id
        JOIN movies m ON m.id = s.movie_id
        LEFT JOIN LATERAL (
          SELECT count(*) AS tickets, sum(bs.price) AS amount
          FROM booking_seats bs WHERE bs.booking_id = b.id
        ) seat ON true
        LEFT JOIN LATERAL (
          SELECT sum(bc.unit_price * bc.quantity) AS amount
          FROM booking_combos bc WHERE bc.booking_id = b.id
        ) combo ON true
        WHERE b.status IN ('CONFIRMED', 'EXCHANGED')
          AND b.confirmed_at >= ${start}::timestamptz AND b.confirmed_at < ${end}::timestamptz
          ${where}
        GROUP BY 1, m.id, m.title`,
      this.prisma.$queryRaw<{ refunded: bigint; owed: bigint }[]>`
        SELECT coalesce(sum(p.amount) FILTER (WHERE p.status = 'REFUNDED'), 0)::bigint AS refunded,
               coalesce(sum(p.amount) FILTER (WHERE p.status = 'REFUND_REQUIRED'), 0)::bigint AS owed
        FROM payments p
        JOIN bookings b ON b.id = p.booking_id
        JOIN showtimes s ON s.id = b.showtime_id
        JOIN rooms r ON r.id = s.room_id
        WHERE p.status IN ('REFUNDED', 'REFUND_REQUIRED')
          AND p.processed_at >= ${start}::timestamptz AND p.processed_at < ${end}::timestamptz
          ${where}`,
      this.prisma.$queryRaw<{ showtimes: number; total_seats: number; sold_seats: number }[]>`
        SELECT count(DISTINCT s.id)::int AS showtimes,
               (count(ss.seat_id) FILTER (WHERE seat.is_active))::int AS total_seats,
               (count(ss.seat_id) FILTER (WHERE seat.is_active AND ss.status = 'SOLD'))::int
                 AS sold_seats
        FROM showtimes s
        JOIN rooms r ON r.id = s.room_id
        LEFT JOIN showtime_seats ss ON ss.showtime_id = s.id
        LEFT JOIN seats seat ON seat.id = ss.seat_id
        WHERE s.status <> 'CANCELLED'
          AND s.starts_at >= ${start}::timestamptz AND s.starts_at < ${end}::timestamptz
          ${this.showtimeConditions(filters)}`,
      this.names(filters),
    ]);

    const figures = (row: SalesRow): SalesFigures => ({
      bookings: row.bookings,
      tickets: row.tickets,
      ticketRevenue: Number(row.ticket_revenue),
      comboRevenue: Number(row.combo_revenue),
      voucherDiscount: Number(row.voucher_discount),
      revenue: Number(row.revenue),
    });

    const days = new Map<string, SalesFigures>();
    const movies = new Map<string, { title: string; figures: SalesFigures }>();
    let totals = ZERO;
    for (const row of rows) {
      const value = figures(row);
      totals = add(totals, value);
      days.set(row.day, add(days.get(row.day) ?? ZERO, value));
      const movie = movies.get(row.movie_id) ?? { title: row.movie_title, figures: ZERO };
      movies.set(row.movie_id, { title: movie.title, figures: add(movie.figures, value) });
    }
    const byDay: SalesReport['byDay'] = [];
    for (let day = filters.from; day <= filters.to; day = addDays(day, 1)) {
      byDay.push({ date: day, ...(days.get(day) ?? ZERO) });
    }
    const seat = seats[0] ?? { showtimes: 0, total_seats: 0, sold_seats: 0 };
    return {
      from: filters.from,
      to: filters.to,
      timeZone,
      filters: names,
      totals: {
        ...totals,
        refunded: Number(refunds[0]?.refunded ?? 0),
        refundOwed: Number(refunds[0]?.owed ?? 0),
      },
      occupancy: {
        showtimes: seat.showtimes,
        soldSeats: seat.sold_seats,
        totalSeats: seat.total_seats,
        rate:
          seat.total_seats === 0
            ? null
            : Math.round((seat.sold_seats / seat.total_seats) * 1e4) / 1e4,
      },
      byMovie: [...movies]
        .map(([movieId, movie]) => ({ movieId, movieTitle: movie.title, ...movie.figures }))
        .sort((a, b) => b.revenue - a.revenue || a.movieTitle.localeCompare(b.movieTitle, 'vi')),
      byDay,
    };
  }

  /** Filters on the showtime and its room (aliases `s`, `r`). */
  private showtimeConditions(filters: SalesReportFilters): Prisma.Sql {
    const parts: Prisma.Sql[] = [];
    if (filters.movieId) parts.push(Prisma.sql`AND s.movie_id = ${filters.movieId}::uuid`);
    if (filters.roomId) parts.push(Prisma.sql`AND s.room_id = ${filters.roomId}::uuid`);
    if (filters.cinemaId) parts.push(Prisma.sql`AND r.cinema_id = ${filters.cinemaId}::uuid`);
    if (filters.roomFormat) {
      parts.push(Prisma.sql`AND r.format = ${filters.roomFormat}::room_format`);
    }
    return parts.length === 0 ? Prisma.empty : Prisma.join(parts, ' ');
  }

  /** The showtime filters plus the booking's channel (alias `b`). */
  private conditions(filters: SalesReportFilters): Prisma.Sql {
    const showtime = this.showtimeConditions(filters);
    if (!filters.channel) return showtime;
    return Prisma.sql`${showtime} AND b.channel = ${filters.channel}::sales_channel`;
  }

  private async names(filters: SalesReportFilters): Promise<SalesReport['filters']> {
    const [movie, room] = await Promise.all([
      filters.movieId
        ? this.prisma.movie.findUnique({ where: { id: filters.movieId }, select: { title: true } })
        : null,
      filters.roomId
        ? this.prisma.room.findUnique({ where: { id: filters.roomId }, select: { name: true } })
        : null,
    ]);
    return {
      movieId: filters.movieId ?? null,
      movieTitle: movie?.title ?? null,
      roomId: filters.roomId ?? null,
      roomName: room?.name ?? null,
      roomFormat: filters.roomFormat ?? null,
      channel: filters.channel ?? null,
    };
  }
}
