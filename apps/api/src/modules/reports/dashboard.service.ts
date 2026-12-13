import { Injectable } from '@nestjs/common';
import {
  ADMIN_REPORT_LIMITS,
  addDays,
  cinemaDateOf,
  type CinemaReport,
  cinemaDayRange,
  daysInRange,
  type OccupancyReport,
  type RevenueDay,
  type RevenueReport,
  type ShowtimeStatus,
} from '@ticketify/shared';
import { validationFailed } from '../../common/errors/api-error';
import { AppConfig } from '../../config/app-config.service';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';

interface RevenueRow {
  day: string;
  revenue: bigint;
  bookings: number;
  tickets: number;
}

interface CinemaReportRow {
  total_bookings: number;
  confirmed_bookings: number;
  revenue: bigint;
  showtime_count: number;
  sold_seats: number;
  sellable_seats: number;
}

interface OccupancyRow {
  id: string;
  starts_at: Date;
  status: ShowtimeStatus;
  movie_title: string;
  room_name: string;
  total_seats: number;
  sold_seats: number;
  held_seats: number;
}

/**
 * The admin dashboard (ROADMAP 5.5): revenue per cinema day and how full each showtime of a day
 * is. Read only, two aggregate queries; every day is a day on the cinema's calendar (CINEMA_TZ).
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly clock: ClockService,
  ) {}

  private get timeZone(): string {
    return this.config.get('CINEMA_TZ');
  }

  private today(): string {
    return cinemaDateOf(this.clock.now(), this.timeZone);
  }

  /**
   * Revenue = `total` (after the voucher discount) of the bookings CONFIRMED on each day, by
   * `confirmedAt`: when the money arrived. NEEDS_REVIEW bookings are left out (refunded by hand),
   * and so is a booking's second payment (`REFUND_REQUIRED`), which never touches `bookings`.
   */
  async revenue(query: { from?: string; to?: string }): Promise<RevenueReport> {
    const { from, to } = this.dayRange(query);

    const timeZone = this.timeZone;
    const start = cinemaDayRange(from, timeZone).from;
    const end = cinemaDayRange(to, timeZone).to;
    const rows = await this.prisma.$queryRaw<RevenueRow[]>`
      SELECT to_char(b.confirmed_at AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') AS day,
             sum(b.total)::bigint AS revenue,
             (count(*) FILTER (WHERE b.status = 'CONFIRMED'))::int AS bookings,
             coalesce(sum((SELECT count(*) FROM booking_seats bs WHERE bs.booking_id = b.id))
               FILTER (WHERE b.status = 'CONFIRMED'), 0)::int AS tickets
      FROM bookings b
      -- MC-14: an exchanged booking keeps its money; its replacement adds only the difference.
      WHERE b.status IN ('CONFIRMED', 'EXCHANGED')
        AND b.confirmed_at >= ${start}::timestamptz
        AND b.confirmed_at < ${end}::timestamptz
      GROUP BY 1`;
    return this.revenueDays(from, to, timeZone, rows);
  }

  /**
   * One cinema's showtimes starting on the cinema days `from`..`to` (docs/product/multi-cinema.md), read
   * in one statement. Bookings of any status are counted; revenue is the SUCCESS payment of each
   * CONFIRMED booking (at most one per booking: partial unique index), so failed, pending and
   * second payments (REFUND_REQUIRED) and NEEDS_REVIEW bookings never count. Occupancy is over
   * SCHEDULED showtimes only, BLOCKED seats left out.
   */
  async cinemaReport(
    cinemaId: string,
    query: { from?: string; to?: string },
  ): Promise<CinemaReport> {
    const { from, to } = this.dayRange(query);
    const start = cinemaDayRange(from, this.timeZone).from;
    const end = cinemaDayRange(to, this.timeZone).to;
    const [row] = await this.prisma.$queryRaw<CinemaReportRow[]>`
      WITH st AS (
        SELECT s.id, s.status FROM showtimes s JOIN rooms r ON r.id = s.room_id
        WHERE r.cinema_id = ${cinemaId}::uuid
          AND s.starts_at >= ${start}::timestamptz AND s.starts_at < ${end}::timestamptz
      ), bk AS (
        SELECT b.id, b.status FROM bookings b JOIN st ON st.id = b.showtime_id
      )
      SELECT (SELECT count(*) FROM bk)::int AS total_bookings,
             (SELECT count(*) FROM bk WHERE bk.status = 'CONFIRMED')::int AS confirmed_bookings,
             (SELECT coalesce(sum(p.amount), 0) FROM payments p JOIN bk ON bk.id = p.booking_id
               WHERE bk.status IN ('CONFIRMED', 'EXCHANGED') AND p.status = 'SUCCESS')::bigint AS revenue,
             (SELECT count(*) FROM st WHERE st.status = 'SCHEDULED')::int AS showtime_count,
             (SELECT count(*) FROM showtime_seats ss JOIN st ON st.id = ss.showtime_id
               WHERE st.status = 'SCHEDULED' AND ss.status = 'SOLD')::int AS sold_seats,
             (SELECT count(*) FROM showtime_seats ss JOIN st ON st.id = ss.showtime_id
               WHERE st.status = 'SCHEDULED' AND ss.status <> 'BLOCKED')::int AS sellable_seats`;
    const report = row!;
    return {
      from,
      to,
      totalBookings: report.total_bookings,
      confirmedBookings: report.confirmed_bookings,
      revenue: Number(report.revenue),
      showtimeCount: report.showtime_count,
      soldSeats: report.sold_seats,
      sellableSeats: report.sellable_seats,
      occupancyRate: report.sellable_seats > 0 ? report.sold_seats / report.sellable_seats : null,
    };
  }

  /** `from`..`to` with the defaults (the last 7 cinema days) and the 31-day cap. */
  private dayRange(query: { from?: string; to?: string }): { from: string; to: string } {
    const span = ADMIN_REPORT_LIMITS.revenueDaysDefault - 1;
    const to = query.to ?? (query.from ? addDays(query.from, span) : this.today());
    const from = query.from ?? addDays(to, -span);
    if (from > to) {
      throw validationFailed([
        { field: 'to', messages: ['to must be the same day as from or later'] },
      ]);
    }
    if (daysInRange(from, to) > ADMIN_REPORT_LIMITS.revenueDaysMax) {
      throw validationFailed([
        { field: 'to', messages: [`at most ${ADMIN_REPORT_LIMITS.revenueDaysMax} days`] },
      ]);
    }
    return { from, to };
  }

  private revenueDays(
    from: string,
    to: string,
    timeZone: string,
    rows: RevenueRow[],
  ): RevenueReport {
    const byDay = new Map(rows.map((row) => [row.day, row]));
    const days: RevenueDay[] = [];
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const row = byDay.get(day);
      days.push({
        date: day,
        revenue: row ? Number(row.revenue) : 0,
        bookings: row?.bookings ?? 0,
        tickets: row?.tickets ?? 0,
      });
    }
    const totals = days.reduce(
      (sum, day) => ({
        revenue: sum.revenue + day.revenue,
        bookings: sum.bookings + day.bookings,
        tickets: sum.tickets + day.tickets,
      }),
      { revenue: 0, bookings: 0, tickets: 0 },
    );
    return { from, to, timeZone, days, totals };
  }

  /**
   * Every showtime starting on `date` (today by default), cancelled ones too, with its sellable
   * (active) seats, the seats sold, and the seats held by a hold that has not run out yet.
   */
  async occupancy(query: { date?: string }): Promise<OccupancyReport> {
    const date = query.date ?? this.today();
    const { from, to } = cinemaDayRange(date, this.timeZone);
    const now = this.clock.now();
    const rows = await this.prisma.$queryRaw<OccupancyRow[]>`
      SELECT s.id, s.starts_at, s.status::text AS status, m.title AS movie_title,
             r.name AS room_name,
             (count(ss.seat_id) FILTER (WHERE seat.is_active))::int AS total_seats,
             (count(ss.seat_id) FILTER (WHERE seat.is_active AND ss.status = 'SOLD'))::int
               AS sold_seats,
             (count(ss.seat_id) FILTER (
               WHERE seat.is_active AND ss.status = 'HELD'
                 AND ss.held_until > ${now}::timestamptz
             ))::int AS held_seats
      FROM showtimes s
      JOIN movies m ON m.id = s.movie_id
      JOIN rooms r ON r.id = s.room_id
      LEFT JOIN showtime_seats ss ON ss.showtime_id = s.id
      LEFT JOIN seats seat ON seat.id = ss.seat_id
      WHERE s.starts_at >= ${from}::timestamptz AND s.starts_at < ${to}::timestamptz
      GROUP BY s.id, m.title, r.name
      ORDER BY s.starts_at, r.name`;
    return {
      date,
      showtimes: rows.map((row) => ({
        id: row.id,
        startsAt: row.starts_at.toISOString(),
        status: row.status,
        movieTitle: row.movie_title,
        roomName: row.room_name,
        totalSeats: row.total_seats,
        soldSeats: row.sold_seats,
        heldSeats: row.held_seats,
        occupancy:
          row.total_seats === 0 ? 0 : Math.round((row.sold_seats / row.total_seats) * 1e4) / 1e4,
      })),
    };
  }
}
