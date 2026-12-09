import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AdminShowtime,
  CatalogErrorCode,
  type CreatedShowtime,
  type DayType,
  type LockedSeat,
  MovieStatus,
  RoomErrorCode,
  type RoomFormat,
  SEAT_TYPE_ORDER,
  seatLabel,
  type SeatType,
  type ShowtimeConflict,
  ShowtimeErrorCode,
  type ShowtimePreview,
  ShowtimeSeatStatus,
  ShowtimeStatus,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import { AppConfig } from '../../config/app-config.service';
import { Prisma } from '../../generated/prisma/client';
import { ClockService } from '../../infra/clock/clock.service';
import { isConstraintViolation, SQLSTATE } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { PriceRulesService, type ShowtimePriceContext } from '../pricing/price-rules.service';
import { PricingService } from '../pricing/pricing.service';
import type { CreateShowtimeDto } from './dto/showtime.dto';
import { assertStartsInFuture, cancelDecision, showtimeEndsAt } from './showtime-rules';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

/** Exclusion constraint of the raw-SQL migration (prisma/README.md). */
const NO_OVERLAP = { sqlState: SQLSTATE.exclusionViolation, constraint: 'showtimes_no_overlap' };

/**
 * Bounds of the create transaction, explicit rather than Prisma's implicit defaults.
 * - `maxWait`: how long the request waits for a pool connection to start the transaction.
 *   Past it the pool is saturated; the request answers `503 DATABASE_BUSY` (retry later) instead
 *   of queueing behind others while holding an HTTP socket.
 * - `timeout`: the whole transaction, lock waits included. Creates of one room run one at a
 *   time (room lock below) and each takes a few milliseconds, so this only trips when the database
 *   is stalled; Prisma then rolls back and the request also answers `503 DATABASE_BUSY`.
 */
export const SHOWTIME_TX = { maxWait: 2_000, timeout: 5_000 } as const;

const byName = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });

const movieNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, CatalogErrorCode.MOVIE_NOT_FOUND, 'Movie not found');
const roomNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, RoomErrorCode.ROOM_NOT_FOUND, 'Room not found');
const showtimeNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, ShowtimeErrorCode.SHOWTIME_NOT_FOUND, 'Showtime not found');
const movieEnded = () =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    ShowtimeErrorCode.MOVIE_ENDED,
    'The movie has ENDED and cannot get new showtimes',
    { field: 'movieId' },
  );
const overlap = (conflicts: ShowtimeConflict[]) =>
  apiException(
    HttpStatus.CONFLICT,
    ShowtimeErrorCode.SHOWTIME_OVERLAP,
    'Another showtime uses the room at that time',
    { field: 'startsAt', conflicts },
  );

/**
 * The two prices a seat type locks: the movie's surcharge (ROADMAP C.3c) on both, and no member
 * price for a special showtime (C.3d), which keeps out of members' deals.
 */
const withSurcharge = (
  price: { price: number; memberPrice: number | null },
  surcharge: number,
  special: boolean,
): { price: number; memberPrice: number | null } => ({
  price: price.price + surcharge,
  memberPrice: price.memberPrice === null || special ? null : price.memberPrice + surcharge,
});

interface MovieRow {
  id: string;
  duration: number;
  status: MovieStatus;
  ticket_surcharge: number;
}

/** Row of the admin list query. */
interface AdminShowtimeRow {
  id: string;
  starts_at: Date;
  ends_at: Date;
  status: ShowtimeStatus;
  is_special: boolean;
  created_at: Date;
  movie_id: string;
  movie_title: string;
  movie_slug: string;
  movie_duration: number;
  cinema_id: string;
  cinema_code: string;
  cinema_name: string;
  room_id: string;
  room_name: string;
  seat_count: number;
  sold_count: number;
  held_count: number;
}

const toAdminShowtime = (row: AdminShowtimeRow): AdminShowtime => ({
  id: row.id,
  movie: {
    id: row.movie_id,
    title: row.movie_title,
    slug: row.movie_slug,
    duration: row.movie_duration,
  },
  cinema: { id: row.cinema_id, code: row.cinema_code, name: row.cinema_name },
  room: { id: row.room_id, name: row.room_name },
  startsAt: row.starts_at.toISOString(),
  endsAt: row.ends_at.toISOString(),
  status: row.status,
  isSpecial: row.is_special,
  seatCount: row.seat_count,
  soldCount: row.sold_count,
  heldCount: row.held_count,
  createdAt: row.created_at.toISOString(),
});

/**
 * Showtimes for admins (ROADMAP 1.13–1.14): create with the seat prices locked in, preview,
 * list by cinema day, cancel.
 *
 * Lock order used here, so it never forms a cycle with other flows:
 * - create: `rooms` FOR NO KEY UPDATE → `movies` FOR SHARE → insert `showtimes` / `showtime_seats`.
 * - cancel: `showtimes` FOR NO KEY UPDATE → its `showtime_seats` FOR UPDATE ORDER BY seat_id.
 * Seat edits (`RoomsService.updateSeats`) take `rooms` FOR UPDATE; holds (phase 2) take
 * `showtime_seats` FOR UPDATE NOWAIT ORDER BY seat_id, and their booking insert only needs a
 * key-share lock on the showtime, which FOR NO KEY UPDATE does not block.
 *
 * Every method takes an optional `cinemaId` (docs/MULTI_CINEMA.md): the manager routes pass the
 * cinema from their path, and a room or showtime of another cinema is then answered 404 like a
 * missing one, checked inside the same statement that locks it.
 */
@Injectable()
export class ShowtimesService {
  private readonly cleanupMinutes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly pricing: PricingService,
    private readonly priceRules: PriceRulesService,
    config: AppConfig,
  ) {
    this.cleanupMinutes = config.get('SHOWTIME_CLEANUP_MINUTES');
  }

  // ─── Reads ───

  /** Every showtime (any status) starting on `date` in the cinema time zone (default: today). */
  async listByDate(date?: string, cinemaId?: string): Promise<AdminShowtime[]> {
    const day = date ?? this.pricing.cinemaDay(this.clock.now()).date;
    const { from, to } = this.pricing.cinemaDayRange(day);
    const rows = await this.adminRows(
      Prisma.sql`s.starts_at >= ${from}::timestamptz AND s.starts_at < ${to}::timestamptz`,
      cinemaId,
    );
    return rows.sort(
      (a, b) =>
        a.startsAt.localeCompare(b.startsAt) ||
        byName.compare(a.cinema.name, b.cinema.name) ||
        byName.compare(a.room.name, b.room.name),
    );
  }

  async getAdmin(id: string, cinemaId?: string): Promise<AdminShowtime> {
    const [row] = await this.adminRows(Prisma.sql`s.id = ${id}::uuid`, cinemaId);
    if (!row) throw showtimeNotFound();
    return row;
  }

  /**
   * What `create` would do, without writing: the computed `endsAt`, the day type the prices would
   * come from, and the showtimes it overlaps right now. Same validation and errors as `create`.
   * Advisory only: the exclusion constraint decides when the showtime is actually created.
   */
  async preview(dto: CreateShowtimeDto, cinemaId?: string): Promise<ShowtimePreview> {
    const startsAt = new Date(dto.startsAt);
    assertStartsInFuture(startsAt, this.clock.now());
    const room = await this.prisma.room.findFirst({
      where: { id: dto.roomId, cinemaId },
      select: { id: true, format: true, cinemaId: true },
    });
    if (!room) throw roomNotFound();
    const movie = await this.prisma.movie.findUnique({
      where: { id: dto.movieId },
      select: { id: true, duration: true, status: true, ticketSurcharge: true },
    });
    if (!movie) throw movieNotFound();
    if (movie.status === MovieStatus.ENDED) throw movieEnded();

    const endsAt = showtimeEndsAt(startsAt, movie.duration, this.cleanupMinutes);
    const dayType = await this.pricing.dayType(startsAt);
    const seatTypes = await this.prisma.seat.findMany({
      where: { roomId: dto.roomId, isActive: true },
      select: { type: true },
      distinct: ['type'],
    });
    const prices = await this.priceRules.pricesFor(
      seatTypes.map((seat) => seat.type),
      this.priceContext(startsAt, room, dayType),
    );
    const surcharge = movie.ticketSurcharge;
    const special = dto.isSpecial ?? false;
    return {
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      cleanupMinutes: this.cleanupMinutes,
      dayType,
      conflicts: await this.conflictsOf(this.prisma, dto.roomId, startsAt, endsAt),
      timeSlot: this.pricing.timeSlot(startsAt),
      prices: SEAT_TYPE_ORDER.flatMap((type) => {
        const price = prices.get(type);
        if (!price) return [];
        const locked = withSurcharge(price, surcharge, special);
        return [
          {
            ...price,
            ...locked,
            memberRuleName: locked.memberPrice === null ? null : price.memberRuleName,
          },
        ];
      }),
      ticketSurcharge: surcharge,
    };
  }

  // ─── Writes ───

  /**
   * Creates the showtime and one ShowtimeSeat per active seat of the room, all in one
   * transaction, each seat priced `SeatPrice[seat type × dayType(startsAt)]` at this moment.
   * The prices are a snapshot: later SeatPrice or Holiday edits never change them.
   */
  async create(dto: CreateShowtimeDto, cinemaId?: string): Promise<CreatedShowtime> {
    const startsAt = new Date(dto.startsAt);
    assertStartsInFuture(startsAt, this.clock.now());

    // Known once the movie is read; the overlap handler below needs it after the rollback.
    let endsAt: Date | undefined;
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // FOR NO KEY UPDATE on the room row, for two reasons:
        // 1. A seat edit holds FOR UPDATE on the same row (RoomsService.updateSeats), so the
        //    two never run at the same time. Either the edit commits first and the seats read
        //    below are its result, or this transaction commits first and the edit then sees
        //    the new showtime and refuses (409 ROOM_IN_USE). Without the lock an edit could
        //    commit between reading the seats and committing, leaving ShowtimeSeat rows that
        //    disagree with the room.
        // 2. Creates in the same room run one at a time. The exclusion constraint checks for
        //    overlaps *after* inserting its own index entry, so two overlapping inserts in flight
        //    at once each find the other's uncommitted row and wait for it: Postgres breaks the
        //    cycle with 40P01 (deadlock detected, Prisma P2034) after deadlock_timeout (1 s), one
        //    victim at a time. With FOR SHARE (week 6) ten simultaneous overlapping creates could
        //    end as nine deadlocks instead of nine 409s. Serialized, each later insert sees the
        //    earlier one committed and fails at once with 23P01 → 409 SHOWTIME_OVERLAP.
        // FOR NO KEY UPDATE does not block the key-share locks foreign keys to rooms take.
        const room = await this.lockRoom(tx, dto.roomId, cinemaId);
        // FOR SHARE on the movie: it cannot be ENDED or change duration until we commit.
        const movie = await this.lockMovieForShare(tx, dto.movieId);
        if (movie.status === MovieStatus.ENDED) throw movieEnded();
        endsAt = showtimeEndsAt(startsAt, movie.duration, this.cleanupMinutes);

        const seats = await tx.seat.findMany({
          where: { roomId: dto.roomId, isActive: true },
          select: { id: true, row: true, number: true, type: true, coupleGroup: true },
          orderBy: [{ row: 'asc' }, { number: 'asc' }],
        });

        // The exclusion constraint `showtimes_no_overlap` rejects this insert when another
        // non-cancelled showtime in the room overlaps [startsAt, endsAt). No overlapping insert
        // can be in flight here (room lock above), so the check never waits on another create.
        const showtime = await tx.showtime.create({
          data: {
            movieId: movie.id,
            roomId: dto.roomId,
            startsAt,
            endsAt,
            status: ShowtimeStatus.SCHEDULED,
            isSpecial: dto.isSpecial ?? false,
          },
          select: { id: true },
        });

        const dayType = await this.pricing.dayType(startsAt, tx);
        const priceOf = await this.pricesFor(
          tx,
          seats.map((seat) => seat.type),
          this.priceContext(startsAt, room, dayType),
          movie.ticket_surcharge,
          dto.isSpecial ?? false,
        );
        const locked: LockedSeat[] = seats.map((seat) => ({
          seatId: seat.id,
          row: seat.row,
          number: seat.number,
          label: seatLabel(seat),
          type: seat.type,
          ...priceOf(seat.type),
        }));
        // UC-S06: a seat under an open room-wide incident starts out of sale (room lock above).
        const broken = new Set(
          (
            await tx.seatIncident.findMany({
              where: { roomId: dto.roomId, showtimeId: null, resolvedAt: null },
              select: { seatId: true },
            })
          ).map((incident) => incident.seatId),
        );
        await tx.showtimeSeat.createMany({
          data: seats.map((seat) => ({
            showtimeId: showtime.id,
            seatId: seat.id,
            ...(broken.has(seat.id) ? { status: ShowtimeSeatStatus.BLOCKED } : {}),
            ...priceOf(seat.type),
            // The layout this showtime is sold with (UC-A02); later room edits do not change it.
            seatType: seat.type,
            coupleGroup: seat.coupleGroup,
          })),
        });
        return { id: showtime.id, dayType, seats: locked };
      }, SHOWTIME_TX);
      return {
        ...(await this.getAdmin(created.id)),
        dayType: created.dayType,
        seats: created.seats,
      };
    } catch (error) {
      // Matched by SQLSTATE + constraint name (see constraintViolationOf), not by message text.
      if (endsAt && isConstraintViolation(error, NO_OVERLAP)) {
        throw overlap(await this.conflictsOf(this.prisma, dto.roomId, startsAt, endsAt));
      }
      throw error;
    }
  }

  /**
   * Cancels a showtime that has not started and has no HELD/SOLD seat. Cancelling an already
   * cancelled showtime is a no-op that still answers 200 (idempotent).
   *
   * Its AVAILABLE seats are left as they are; a cancelled showtime no longer blocks its time
   * slot (the exclusion constraint ignores CANCELLED) and no longer locks the room layout.
   */
  async cancel(id: string, cinemaId?: string): Promise<AdminShowtime> {
    await this.prisma.$transaction(async (tx) => {
      // NO KEY UPDATE, not UPDATE: a booking insert (phase 2) only takes a key-share lock on its
      // showtime, so it does not wait on this lock while holding seat locks (no deadlock).
      // The room's cinema never changes once it has a showtime, so reading it unlocked is safe.
      const [showtime] = await tx.$queryRaw<{ status: ShowtimeStatus; starts_at: Date }[]>`
        SELECT s.status, s.starts_at FROM showtimes s JOIN rooms r ON r.id = s.room_id
        WHERE s.id = ${id}::uuid
          AND (${cinemaId ?? null}::uuid IS NULL OR r.cinema_id = ${cinemaId ?? null}::uuid)
        FOR NO KEY UPDATE OF s`;
      if (!showtime) throw showtimeNotFound();

      // Lock every seat of the showtime in the hold flow's order (seat_id), so a hold either
      // committed before (and its HELD seats are counted here) or waits / fails NOWAIT until
      // the showtime is CANCELLED, which the hold must re-check after locking its seats.
      const seats = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text AS status FROM showtime_seats
        WHERE showtime_id = ${id}::uuid ORDER BY seat_id FOR UPDATE`;
      const held = seats.filter((seat) => seat.status === 'HELD').length;
      const sold = seats.filter((seat) => seat.status === 'SOLD').length;

      const decision = cancelDecision(
        { status: showtime.status, startsAt: showtime.starts_at },
        { held, sold },
        this.clock.now(),
      );
      if (decision.action === 'none') return; // second cancel: 200, nothing changes
      if (decision.action === 'reject') {
        throw decision.code === ShowtimeErrorCode.SHOWTIME_STARTED
          ? apiException(
              HttpStatus.CONFLICT,
              decision.code,
              'The showtime has already started and cannot be cancelled',
            )
          : apiException(
              HttpStatus.CONFLICT,
              decision.code,
              'Seats are held or sold; without refunds the showtime cannot be cancelled',
              { heldCount: held, soldCount: sold },
            );
      }
      await tx.showtime.update({ where: { id }, data: { status: ShowtimeStatus.CANCELLED } });
    });
    return this.getAdmin(id, cinemaId);
  }

  // ─── Helpers ───

  private async adminRows(where: Prisma.Sql, cinemaId?: string): Promise<AdminShowtime[]> {
    const rows = await this.prisma.$queryRaw<AdminShowtimeRow[]>`
      SELECT s.id, s.starts_at, s.ends_at, s.status::text AS status, s.is_special, s.created_at,
             m.id AS movie_id, m.title AS movie_title, m.slug AS movie_slug,
             m.duration AS movie_duration, r.id AS room_id, r.name AS room_name,
             c.id AS cinema_id, c.code AS cinema_code, c.name AS cinema_name,
             count(ss.seat_id)::int AS seat_count,
             (count(ss.seat_id) FILTER (WHERE ss.status = 'SOLD'))::int AS sold_count,
             (count(ss.seat_id) FILTER (WHERE ss.status = 'HELD'))::int AS held_count
      FROM showtimes s
      JOIN movies m ON m.id = s.movie_id
      JOIN rooms r ON r.id = s.room_id
      JOIN cinemas c ON c.id = r.cinema_id
      LEFT JOIN showtime_seats ss ON ss.showtime_id = s.id
      WHERE ${where}
        AND (${cinemaId ?? null}::uuid IS NULL OR r.cinema_id = ${cinemaId ?? null}::uuid)
      GROUP BY s.id, m.id, r.id, c.id`;
    return rows.map(toAdminShowtime);
  }

  /** Locks the room (see `create`) and returns its format, which the prices depend on. */
  private async lockRoom(
    tx: Tx,
    id: string,
    cinemaId?: string,
  ): Promise<{ format: RoomFormat; cinemaId: string }> {
    const rows = await tx.$queryRaw<{ format: RoomFormat; cinemaId: string }[]>`
      SELECT format::text AS format, cinema_id AS "cinemaId" FROM rooms
      WHERE id = ${id}::uuid
        AND (${cinemaId ?? null}::uuid IS NULL OR cinema_id = ${cinemaId ?? null}::uuid)
      FOR NO KEY UPDATE`;
    const row = rows[0];
    if (!row) throw roomNotFound();
    return row;
  }

  private priceContext(
    startsAt: Date,
    room: { format: RoomFormat; cinemaId: string },
    dayType: DayType,
  ): ShowtimePriceContext {
    const day = this.pricing.cinemaDay(startsAt);
    return {
      cinemaId: room.cinemaId,
      dayOfWeek: day.weekday,
      roomFormat: room.format,
      dayType,
      timeSlot: this.pricing.timeSlot(startsAt),
      date: day.date,
    };
  }

  private async lockMovieForShare(tx: Tx, id: string): Promise<MovieRow> {
    const [movie] = await tx.$queryRaw<MovieRow[]>`
      SELECT id, duration, status::text AS status, ticket_surcharge
      FROM movies WHERE id = ${id}::uuid FOR SHARE`;
    if (!movie) throw movieNotFound();
    return movie;
  }

  /**
   * Price of each seat type present (at most three): the winning price rule (UC-A06), or the
   * seat-type × day-type table when none matches. Read in the create transaction and copied into
   * every ShowtimeSeat with the movie's surcharge added (ROADMAP C.3c), so later rule, price or
   * surcharge edits never reprice this showtime.
   */
  private async pricesFor(
    tx: Tx,
    types: SeatType[],
    ctx: ShowtimePriceContext,
    surcharge: number,
    special: boolean,
  ): Promise<(type: SeatType) => { price: number; memberPrice: number | null }> {
    const prices = await this.priceRules.pricesFor(types, ctx, tx);
    return (type) => {
      const price = prices.get(type);
      if (price === undefined) throw new Error(`No price loaded for ${type}`);
      return withSurcharge(price, surcharge, special);
    };
  }

  /** Non-cancelled showtimes in the room overlapping `[startsAt, endsAt)` — same rule as the constraint. */
  private async conflictsOf(
    db: Db,
    roomId: string,
    startsAt: Date,
    endsAt: Date,
  ): Promise<ShowtimeConflict[]> {
    const rows = await db.$queryRaw<
      { id: string; movie_title: string; starts_at: Date; ends_at: Date }[]
    >`
      SELECT s.id, m.title AS movie_title, s.starts_at, s.ends_at
      FROM showtimes s JOIN movies m ON m.id = s.movie_id
      WHERE s.room_id = ${roomId}::uuid
        AND s.status <> 'CANCELLED'
        AND tstzrange(s.starts_at, s.ends_at, '[)')
            && tstzrange(${startsAt}::timestamptz, ${endsAt}::timestamptz, '[)')
      ORDER BY s.starts_at`;
    return rows.map((row) => ({
      id: row.id,
      movieTitle: row.movie_title,
      startsAt: row.starts_at.toISOString(),
      endsAt: row.ends_at.toISOString(),
    }));
  }
}
