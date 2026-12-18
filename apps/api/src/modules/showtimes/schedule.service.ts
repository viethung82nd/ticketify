import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AgeRating,
  type SeatType,
  type ShowtimeSeatStatus,
  seatLabel,
  type ShowtimeAudio,
  type ShowtimeDates,
  ShowtimeErrorCode,
  type ShowtimeListItem,
  type ShowtimeSeatMap,
  ShowtimeStatus,
  onSaleOnlineAfter,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import { ClockService } from '../../infra/clock/clock.service';
import { AppConfig } from '../../config/app-config.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { customerSees, shownCinema } from '../cinemas/shown-cinema';
import { PricingService } from '../pricing/pricing.service';
import { publicSeatStatus } from './showtime-rules';

interface ListRow {
  id: string;
  starts_at: Date;
  ends_at: Date;
  is_special: boolean;
  audio: ShowtimeAudio;
  cinema_id: string;
  cinema_code: string;
  cinema_name: string;
  room_id: string;
  room_name: string;
  available_seats: number;
  total_seats: number;
}

/** One row of the seat-map statement: the showtime head repeated, then one seat (or nulls). */
interface SeatMapRow {
  id: string;
  starts_at: Date;
  ends_at: Date;
  status: ShowtimeStatus;
  is_special: boolean;
  movie_id: string;
  movie_title: string;
  movie_slug: string;
  movie_duration: number;
  movie_age_rating: AgeRating;
  cinema_id: string;
  cinema_code: string;
  cinema_name: string;
  cinema_address: string;
  cinema_is_demo: boolean;
  room_id: string;
  room_name: string;
  room_rows: number;
  room_cols: number;
  seat_id: string | null;
  seat_row: string | null;
  seat_number: number | null;
  seat_type: SeatType | null;
  seat_is_active: boolean | null;
  seat_couple_group: number | null;
  ss_status: ShowtimeSeatStatus | null;
  ss_held_until: Date | null;
  ss_price: number | null;
  ss_member_price: number | null;
}

/**
 * Public schedule and seat map (ROADMAP 1.15). Read-only: lazy expiry is applied when reading
 * (`publicSeatStatus`, and the same rule in SQL for the counts), nothing is ever written here.
 * "Now" always comes from `ClockService`, never from the database's `now()`.
 */
@Injectable()
export class ScheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly pricing: PricingService,
    private readonly config: AppConfig,
  ) {}

  /**
   * SCHEDULED showtimes of a movie that start on `date` (cinema time zone, default today) and
   * have not started yet, by start time; at ACTIVE cinemas only, or only at `cinemaId`.
   */
  async listForMovie(
    movieId: string,
    date?: string,
    cinemaId?: string,
  ): Promise<ShowtimeListItem[]> {
    const now = this.clock.now();
    // Customers see only showtimes still on sale online (closes before the start; POS sells on).
    const onSaleAfter = onSaleOnlineAfter(now);
    const day = date ?? this.pricing.cinemaDay(now).date;
    // `date` is a day on the cinema's calendar: [00:00, 24:00) there, converted to UTC.
    const { from, to } = this.pricing.cinemaDayRange(day);
    // Available = what publicSeatStatus() returns AVAILABLE for: an active seat that is
    // AVAILABLE, or HELD with an expired hold.
    const rows = await this.prisma.$queryRaw<ListRow[]>`
      SELECT s.id, s.starts_at, s.ends_at, s.is_special, s.audio::text AS audio,
             r.id AS room_id, r.name AS room_name,
             c.id AS cinema_id, c.code AS cinema_code, c.name AS cinema_name,
             (count(ss.seat_id) FILTER (
               WHERE seat.is_active
                 AND (ss.status = 'AVAILABLE'
                      OR (ss.status = 'HELD' AND ss.held_until <= ${now}::timestamptz))
             ))::int AS available_seats,
             (count(ss.seat_id) FILTER (WHERE seat.is_active))::int AS total_seats
      FROM showtimes s
      JOIN rooms r ON r.id = s.room_id
      JOIN cinemas c ON c.id = r.cinema_id AND c.status = 'ACTIVE'
        AND (NOT c.is_demo OR ${this.config.get('DEMO_MODE')})
      LEFT JOIN showtime_seats ss ON ss.showtime_id = s.id
      LEFT JOIN seats seat ON seat.id = ss.seat_id
      WHERE s.movie_id = ${movieId}::uuid
        AND s.status = 'SCHEDULED'
        AND s.starts_at > ${onSaleAfter}::timestamptz
        AND s.starts_at >= ${from}::timestamptz
        AND s.starts_at < ${to}::timestamptz
        AND (${cinemaId ?? null}::uuid IS NULL OR r.cinema_id = ${cinemaId ?? null}::uuid)
      GROUP BY s.id, r.id, c.id
      ORDER BY s.starts_at, c.name, r.name`;
    return rows.map((row) => ({
      id: row.id,
      startsAt: row.starts_at.toISOString(),
      endsAt: row.ends_at.toISOString(),
      cinema: { id: row.cinema_id, code: row.cinema_code, name: row.cinema_name },
      room: { id: row.room_id, name: row.room_name },
      isSpecial: row.is_special,
      audio: row.audio,
      availableSeats: row.available_seats,
      totalSeats: row.total_seats,
    }));
  }

  /**
   * Cinema-calendar days that have at least one upcoming SCHEDULED showtime of the movie, so the
   * movie page can point to the nearest day with showtimes when the chosen one has none.
   */
  async datesForMovie(movieId: string, cinemaId?: string): Promise<ShowtimeDates> {
    const showtimes = await this.prisma.showtime.findMany({
      where: {
        movieId,
        status: ShowtimeStatus.SCHEDULED,
        startsAt: { gt: onSaleOnlineAfter(this.clock.now()) },
        room: { cinemaId, cinema: shownCinema(this.config.get('DEMO_MODE')) },
      },
      select: { startsAt: true },
      orderBy: { startsAt: 'asc' },
    });
    const dates = showtimes.map((showtime) => this.pricing.cinemaDay(showtime.startsAt).date);
    return { dates: [...new Set(dates)] };
  }

  /**
   * The room grid and every seat of the room with its state for this showtime, enough to draw
   * the seat map in one call: the room's seats left-joined with the showtime's ShowtimeSeat
   * rows. A seat without a row (switched off when the showtime was created) is UNAVAILABLE with
   * `price: null`. A cancelled showtime is not shown to customers. A showtime that has started
   * is still shown; holding seats must check `startsAt > now` itself (ROADMAP 2.2).
   */
  async seatMap(id: string): Promise<ShowtimeSeatMap> {
    // ONE statement (ROADMAP 6.3): the showtime with its movie and room, and every seat of the
    // room left-joined with this showtime's ShowtimeSeat row (PK showtime_id + seat_id, so at most
    // one). The nested Prisma select it replaces sent five statements per call, the last binding
    // one parameter per seat (192 in a load-test room), and its result mapping made this the most
    // CPU-expensive public endpoint under load (load-tests/results/README.md).
    const rows = await this.prisma.$queryRaw<SeatMapRow[]>`
      SELECT s.id, s.starts_at, s.ends_at, s.status::text AS status, s.is_special,
             m.id AS movie_id, m.title AS movie_title, m.slug AS movie_slug,
             m.duration AS movie_duration, m.age_rating::text AS movie_age_rating,
             r.id AS room_id, r.name AS room_name, r.rows AS room_rows, r.cols AS room_cols,
             c.id AS cinema_id, c.code AS cinema_code, c.name AS cinema_name,
             c.address AS cinema_address, c.is_demo AS cinema_is_demo,
             seat.id AS seat_id, seat.row AS seat_row, seat.number AS seat_number,
             -- The showtime's own copy of the layout (UC-A02); a seat it does not sell (no row)
             -- shows the room's current type and is unavailable.
             COALESCE(ss.seat_type, seat.type)::text AS seat_type,
             (ss.seat_id IS NOT NULL) AS seat_is_active,
             CASE WHEN ss.seat_id IS NULL THEN seat.couple_group ELSE ss.couple_group END
               AS seat_couple_group,
             ss.status::text AS ss_status, ss.held_until AS ss_held_until, ss.price AS ss_price,
             ss.member_price AS ss_member_price
      FROM showtimes s
      JOIN movies m ON m.id = s.movie_id
      JOIN rooms r ON r.id = s.room_id
      JOIN cinemas c ON c.id = r.cinema_id
      LEFT JOIN seats seat ON seat.room_id = r.id
      LEFT JOIN showtime_seats ss ON ss.showtime_id = s.id AND ss.seat_id = seat.id
      WHERE s.id = ${id}::uuid
      ORDER BY seat.row, seat.number`;
    const head = rows[0];
    if (
      !head ||
      head.status === ShowtimeStatus.CANCELLED ||
      !customerSees({ isDemo: head.cinema_is_demo }, this.config.get('DEMO_MODE'))
    ) {
      throw apiException(
        HttpStatus.NOT_FOUND,
        ShowtimeErrorCode.SHOWTIME_NOT_FOUND,
        'Showtime not found',
      );
    }

    const now = this.clock.now();
    return {
      showtime: {
        id: head.id,
        startsAt: head.starts_at.toISOString(),
        endsAt: head.ends_at.toISOString(),
        status: head.status,
        isSpecial: head.is_special,
        movie: {
          id: head.movie_id,
          title: head.movie_title,
          slug: head.movie_slug,
          duration: head.movie_duration,
          ageRating: head.movie_age_rating,
        },
        cinema: {
          id: head.cinema_id,
          code: head.cinema_code,
          name: head.cinema_name,
          address: head.cinema_address,
        },
        room: {
          id: head.room_id,
          name: head.room_name,
          rows: head.room_rows,
          cols: head.room_cols,
        },
      },
      // A room without seats still returns its showtime row, with every seat column null.
      seats: rows.flatMap((row) => {
        if (row.seat_id === null) return [];
        const seat = { row: row.seat_row!, number: row.seat_number! };
        const showtimeSeat =
          row.ss_status === null
            ? null
            : { status: row.ss_status, heldUntil: row.ss_held_until, price: row.ss_price! };
        return [
          {
            id: row.seat_id,
            ...seat,
            type: row.seat_type!,
            isActive: row.seat_is_active!,
            coupleGroup: row.seat_couple_group,
            label: seatLabel(seat),
            price: showtimeSeat?.price ?? null,
            memberPrice: showtimeSeat ? row.ss_member_price : null,
            status: publicSeatStatus({ showtimeSeat, isActive: row.seat_is_active! }, now),
          },
        ];
      }),
    };
  }
}
