import { Injectable } from '@nestjs/common';
import {
  addDays,
  type CinemaPerformance,
  cinemaDateOf,
  cinemaDayRange,
  ReportPreset,
  SalesChannel,
} from '@ticketify/shared';
import { parseIsoDate } from '../../common/calendar-date';
import { validationFailed } from '../../common/errors/api-error';
import { AppConfig } from '../../config/app-config.service';
import { Prisma } from '../../generated/prisma/client';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { SalesReportService } from '../reports/sales-report.service';

export interface PerformanceQuery {
  preset?: ReportPreset;
  from?: string;
  to?: string;
  movieId?: string;
  channel?: SalesChannel;
}

/**
 * UC-M11: the sales report of one cinema (UC-A10's figures, scoped by the path's cinema), plus
 * the counter's snacks, SPP and the peak hours. Ranges are cinema days (MC-25).
 */
@Injectable()
export class PerformanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly config: AppConfig,
    private readonly sales: SalesReportService,
  ) {}

  async report(cinemaId: string, query: PerformanceQuery): Promise<CinemaPerformance> {
    const preset = query.preset ?? (query.from ? ReportPreset.CUSTOM : ReportPreset.TODAY);
    const { from, to } = this.range(preset, query);
    const timeZone = this.config.get('CINEMA_TZ');
    const start = cinemaDayRange(from, timeZone).from;
    const end = cinemaDayRange(to, timeZone).to;

    const conditions: Prisma.Sql[] = [Prisma.sql`r.cinema_id = ${cinemaId}::uuid`];
    if (query.movieId) conditions.push(Prisma.sql`s.movie_id = ${query.movieId}::uuid`);
    if (query.channel) conditions.push(Prisma.sql`b.channel = ${query.channel}::sales_channel`);
    // Snacks without a ticket have no movie and are sold at the counter only.
    const withConcessions =
      !query.movieId && (!query.channel || query.channel === SalesChannel.POS);

    const [report, cinema, hours, concessions] = await Promise.all([
      this.sales.report({
        from,
        to,
        movieId: query.movieId,
        channel: query.channel,
        cinemaId,
      }),
      this.prisma.cinema.findUniqueOrThrow({ where: { id: cinemaId }, select: { name: true } }),
      this.prisma.$queryRaw<{ hour: number; tickets: number }[]>`
        SELECT extract(hour FROM s.starts_at AT TIME ZONE ${timeZone})::int AS hour,
               count(bs.seat_id)::int AS tickets
        FROM bookings b
        JOIN showtimes s ON s.id = b.showtime_id
        JOIN rooms r ON r.id = s.room_id
        JOIN booking_seats bs ON bs.booking_id = b.id
        WHERE b.status = 'CONFIRMED'
          AND b.confirmed_at >= ${start}::timestamptz AND b.confirmed_at < ${end}::timestamptz
          AND ${Prisma.join(conditions, ' AND ')}
        GROUP BY 1
        ORDER BY 2 DESC, 1`,
      withConcessions
        ? this.prisma.$queryRaw<{ total: bigint }[]>`
            SELECT coalesce(sum(total), 0)::bigint AS total FROM concession_orders
            WHERE cinema_id = ${cinemaId}::uuid
              AND created_at >= ${start}::timestamptz AND created_at < ${end}::timestamptz`
        : Promise.resolve([{ total: 0n }]),
    ]);

    const concessionRevenue = Number(concessions[0]?.total ?? 0);
    const tickets = report.totals.tickets;
    return {
      preset,
      cinemaName: cinema.name,
      report,
      concessionRevenue,
      spp:
        tickets === 0
          ? null
          : Math.round((report.totals.comboRevenue + concessionRevenue) / tickets),
      peakHours: hours,
      empty:
        report.totals.revenue === 0 &&
        report.totals.tickets === 0 &&
        concessionRevenue === 0 &&
        report.byMovie.length === 0,
    };
  }

  private range(preset: ReportPreset, query: PerformanceQuery): { from: string; to: string } {
    const today = cinemaDateOf(this.clock.now(), this.config.get('CINEMA_TZ'));
    switch (preset) {
      case ReportPreset.TODAY:
        return { from: today, to: today };
      case ReportPreset.THIS_WEEK: {
        // Monday–Sunday; the day of week of a calendar date does not depend on the time zone.
        const weekday = (parseIsoDate(today).getUTCDay() + 6) % 7;
        const monday = addDays(today, -weekday);
        return { from: monday, to: addDays(monday, 6) };
      }
      case ReportPreset.THIS_MONTH: {
        const first = `${today.slice(0, 8)}01`;
        const next = addDays(first, 32);
        return { from: first, to: addDays(`${next.slice(0, 8)}01`, -1) };
      }
      default:
        if (!query.from || !query.to) {
          throw validationFailed([
            { field: 'from', messages: ['a custom range needs from and to'] },
          ]);
        }
        return { from: query.from, to: query.to };
    }
  }
}
