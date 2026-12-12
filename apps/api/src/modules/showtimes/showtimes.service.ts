import { HttpStatus, Injectable } from '@nestjs/common';
import {
  adsMinutesOf,
  type AdminShowtime,
  type AgeRating,
  BULK_SCHEDULE_LIMITS,
  type BulkIssue,
  BulkIssueCode,
  type BulkPlannedShowtime,
  type BulkScheduleApplyRequest,
  type BulkSchedulePlan,
  type BulkSchedulePreviewRequest,
  type BulkScheduleResult,
  DEFAULT_ADS_MINUTES,
  isBulkWarning,
  BookingStatus,
  CatalogErrorCode,
  type CopyScheduleRequest,
  type CreatedShowtime,
  type DayType,
  HIGH_DEMAND_OCCUPANCY,
  type LockedSeat,
  MovieStatus,
  type OccupancyItem,
  type ReassignShowtimeResult,
  RoomErrorCode,
  type RoomFormat,
  RoomStatus,
  type ScheduleCopyProblem,
  type ScheduleCopyResult,
  SEAT_TYPE_ORDER,
  seatLabel,
  type SeatType,
  ShowtimeAudio,
  type ShowtimeConflict,
  ShowtimeErrorCode,
  type ShowtimePreview,
  ShowtimeSeatStatus,
  ShowtimeStatus,
  type UpdateShowtimeRequest,
} from '@ticketify/shared';
import { formatIsoDate } from '../../common/calendar-date';
import { apiException, defaultErrorCode, validationFailed } from '../../common/errors/api-error';
import { AppConfig } from '../../config/app-config.service';
import { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { OutboxEventType, writeOutboxEvent } from '../../infra/outbox/outbox-events';
import { BookingChange } from '../../infra/outbox/outbox-payloads';
import { isConstraintViolation, SQLSTATE } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { PriceRulesService, type ShowtimePriceContext } from '../pricing/price-rules.service';
import { PricingService } from '../pricing/pricing.service';
import type { CreateShowtimeDto } from './dto/showtime.dto';
import {
  assertStartsInFuture,
  cancelDecision,
  daysBetween,
  nearestFreeSlot,
  planBulkStarts,
  showtimeEndsAt,
} from './showtime-rules';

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
/** A copy creates up to 14 days of a cinema's schedule in one transaction (UC-M01 3a). */
const COPY_TX = { maxWait: 2_000, timeout: 30_000 } as const;

const MINUTE_MS = 60_000;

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
const movieLocked = () =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    ShowtimeErrorCode.MOVIE_LOCKED,
    'The movie is locked for scheduling: an admin must open it before new showtimes',
    { field: 'movieId' },
  );
const bulkConflicts = (plan: BulkSchedulePlan) =>
  apiException(
    HttpStatus.CONFLICT,
    ShowtimeErrorCode.BULK_SCHEDULE_CONFLICTS,
    'Some planned showtimes cannot be created: nothing was created',
    { items: plan.items, errorCount: plan.errorCount },
  );
const roomNotActive = (status: RoomStatus) =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    ShowtimeErrorCode.ROOM_NOT_ACTIVE,
    'The room is not in use and takes no new showtime',
    { field: 'roomId', status },
  );
const outsideReleaseWindow = (movie: MovieRow) =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    ShowtimeErrorCode.OUTSIDE_RELEASE_WINDOW,
    'The day is outside the dates the movie may be shown',
    {
      field: 'startsAt',
      releaseDate: formatIsoDate(movie.release_date),
      endDate: movie.end_date ? formatIsoDate(movie.end_date) : null,
    },
  );
const overlap = (conflicts: ShowtimeConflict[], suggestedStartsAt: Date | null) =>
  apiException(
    HttpStatus.CONFLICT,
    ShowtimeErrorCode.SHOWTIME_OVERLAP,
    'Another showtime uses the room at that time',
    { field: 'startsAt', conflicts, suggestedStartsAt: suggestedStartsAt?.toISOString() ?? null },
  );
const hasBookings = (details: Record<string, number>) =>
  apiException(
    HttpStatus.CONFLICT,
    ShowtimeErrorCode.SHOWTIME_HAS_BOOKINGS,
    'The showtime has bookings: refund or move them first (UC-M04/UC-M05)',
    details,
  );
const started = () =>
  apiException(HttpStatus.CONFLICT, ShowtimeErrorCode.SHOWTIME_STARTED, 'The showtime has started');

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
  title: string;
  duration: number;
  status: MovieStatus;
  ticket_surcharge: number;
  release_date: Date;
  end_date: Date | null;
  schedule_open: boolean;
}

interface RoomRow {
  id: string;
  name: string;
  format: RoomFormat;
  cinemaId: string;
  status: RoomStatus;
}

/** Row of the admin list query. */
interface AdminShowtimeRow {
  id: string;
  starts_at: Date;
  ends_at: Date;
  status: ShowtimeStatus;
  is_special: boolean;
  audio: ShowtimeAudio;
  ads_minutes: number | null;
  created_at: Date;
  movie_id: string;
  movie_title: string;
  movie_slug: string;
  movie_duration: number;
  movie_age_rating: AgeRating;
  cinema_id: string;
  cinema_code: string;
  cinema_name: string;
  room_id: string;
  room_name: string;
  room_format: RoomFormat;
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
    ageRating: row.movie_age_rating,
  },
  cinema: { id: row.cinema_id, code: row.cinema_code, name: row.cinema_name },
  room: { id: row.room_id, name: row.room_name, format: row.room_format },
  startsAt: row.starts_at.toISOString(),
  endsAt: row.ends_at.toISOString(),
  adsMinutes: adsMinutesOf(row.ads_minutes),
  filmStartsAt: new Date(
    row.starts_at.getTime() + adsMinutesOf(row.ads_minutes) * MINUTE_MS,
  ).toISOString(),
  status: row.status,
  isSpecial: row.is_special,
  audio: row.audio,
  seatCount: row.seat_count,
  soldCount: row.sold_count,
  heldCount: row.held_count,
  createdAt: row.created_at.toISOString(),
});

/** What one new showtime needs once its room and movie are locked. */
interface NewShowtime {
  room: RoomRow;
  movie: MovieRow;
  startsAt: Date;
  endsAt: Date;
  isSpecial: boolean;
  audio: ShowtimeAudio;
  adsMinutes: number;
}

/**
 * Showtimes for admins and cinema managers (ROADMAP 1.13–1.14, UC-M01): create with the seat prices
 * locked in, preview, list by cinema day, move a showtime without bookings, copy a day, cancel.
 *
 * Lock order used here, so it never forms a cycle with other flows:
 * - create / copy / move: `rooms` FOR NO KEY UPDATE (by id) → `movies` FOR SHARE → `showtimes` /
 *   `showtime_seats`.
 * - cancel / move: `showtimes` FOR NO KEY UPDATE → its `showtime_seats` FOR UPDATE ORDER BY seat_id.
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
   * come from, the showtimes it overlaps right now and the nearest free start. Same validation and
   * errors as `create`. Advisory only: the exclusion constraint decides at creation time.
   */
  async preview(dto: CreateShowtimeDto, cinemaId?: string): Promise<ShowtimePreview> {
    const startsAt = new Date(dto.startsAt);
    assertStartsInFuture(startsAt, this.clock.now());
    const room = await this.prisma.room.findFirst({
      where: { id: dto.roomId, cinemaId },
      select: { id: true, format: true, cinemaId: true, status: true },
    });
    if (!room) throw roomNotFound();
    if (room.status !== RoomStatus.ACTIVE) throw roomNotActive(room.status);
    const movie = await this.readMovie(this.prisma, dto.movieId, false);
    this.assertOpen(movie);
    this.assertShowable(movie, startsAt);

    const endsAt = showtimeEndsAt(
      startsAt,
      movie.duration,
      this.cleanupMinutes,
      DEFAULT_ADS_MINUTES,
    );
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
    const surcharge = movie.ticket_surcharge;
    const special = dto.isSpecial ?? false;
    const conflicts = await this.conflictsOf(this.prisma, dto.roomId, startsAt, endsAt);
    return {
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      cleanupMinutes: this.cleanupMinutes,
      dayType,
      conflicts,
      suggestedStartsAt:
        conflicts.length === 0
          ? null
          : ((await this.suggestStart(this.prisma, dto.roomId, startsAt, endsAt))?.toISOString() ??
            null),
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
   * transaction, each seat priced by the price rules at this moment (a snapshot: later edits never
   * reprice it). The room must be ACTIVE and the cinema day inside the movie's release window.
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
        const [room] = await this.lockRooms(tx, [dto.roomId], cinemaId);
        if (!room) throw roomNotFound();
        if (room.status !== RoomStatus.ACTIVE) throw roomNotActive(room.status);
        // FOR SHARE on the movie: it cannot be ENDED or change duration until we commit.
        const movie = await this.readMovie(tx, dto.movieId, true);
        this.assertOpen(movie);
        this.assertShowable(movie, startsAt);
        endsAt = showtimeEndsAt(startsAt, movie.duration, this.cleanupMinutes, DEFAULT_ADS_MINUTES);
        return this.insertShowtime(tx, {
          room,
          movie,
          startsAt,
          endsAt,
          isSpecial: dto.isSpecial ?? false,
          audio: dto.audio ?? ShowtimeAudio.SUBTITLED,
          adsMinutes: DEFAULT_ADS_MINUTES,
        });
      }, SHOWTIME_TX);
      return {
        ...(await this.getAdmin(created.id)),
        dayType: created.dayType,
        seats: created.seats,
      };
    } catch (error) {
      // Matched by SQLSTATE + constraint name (see constraintViolationOf), not by message text.
      if (endsAt && isConstraintViolation(error, NO_OVERLAP)) {
        throw overlap(
          await this.conflictsOf(this.prisma, dto.roomId, startsAt, endsAt),
          await this.suggestStart(this.prisma, dto.roomId, startsAt, endsAt),
        );
      }
      throw error;
    }
  }

  /**
   * UC-M01 5b: moves the start (prices locked again for the new start) or changes the audio of a
   * showtime that has not started and has no booking at all: no HELD or SOLD seat, no PENDING,
   * CONFIRMED or NEEDS_REVIEW booking. Otherwise 409 SHOWTIME_HAS_BOOKINGS: the bookings go through
   * refund (UC-M04) or exchange (UC-M05) first, never silently.
   */
  async update(
    id: string,
    dto: UpdateShowtimeRequest,
    cinemaId: string | undefined,
    actorId: string,
  ): Promise<AdminShowtime> {
    const now = this.clock.now();
    let moved: { roomId: string; startsAt: Date; endsAt: Date } | undefined;
    try {
      await this.prisma.$transaction(async (tx) => {
        const current = await this.lockShowtime(tx, id, cinemaId);
        if (current.status === ShowtimeStatus.CANCELLED) throw showtimeNotFound();
        if (current.starts_at.getTime() <= now.getTime()) throw started();
        await this.assertNoBookings(tx, id);

        const data: Prisma.ShowtimeUpdateInput = {};
        if (dto.audio !== undefined) data.audio = dto.audio;
        if (dto.startsAt !== undefined) {
          const startsAt = new Date(dto.startsAt);
          assertStartsInFuture(startsAt, now);
          const [room] = await this.lockRooms(tx, [current.room_id], cinemaId);
          if (!room) throw roomNotFound();
          if (room.status !== RoomStatus.ACTIVE) throw roomNotActive(room.status);
          const movie = await this.readMovie(tx, current.movie_id, true);
          this.assertShowable(movie, startsAt);
          // Locking does not stop a move: it only stops new showtimes. An old showtime without
          // stored ads keeps its old length (no ads reserved), so a move never grows it silently.
          const endsAt = showtimeEndsAt(
            startsAt,
            movie.duration,
            this.cleanupMinutes,
            current.ads_minutes ?? 0,
          );
          moved = { roomId: room.id, startsAt, endsAt };
          data.startsAt = startsAt;
          data.endsAt = endsAt;
          // The exclusion constraint checks the new range against every other showtime.
          await tx.showtime.update({ where: { id }, data });
          await this.relockPrices(tx, id, room, movie, startsAt, current.is_special);
        } else if (dto.audio !== undefined) {
          await tx.showtime.update({ where: { id }, data });
        }
        await writeAuditLog(
          tx,
          {
            action: AuditAction.SHOWTIME_UPDATED,
            entityType: AuditEntity.SHOWTIME,
            entityId: id,
            actorId,
            cinemaId: current.cinema_id,
            note: 'showtime moved or audio changed (no booking)',
            before: { startsAt: current.starts_at.toISOString(), audio: current.audio },
            after: {
              startsAt: moved?.startsAt.toISOString() ?? current.starts_at.toISOString(),
              audio: dto.audio ?? current.audio,
            },
          },
          now,
        );
      }, SHOWTIME_TX);
    } catch (error) {
      if (moved && isConstraintViolation(error, NO_OVERLAP)) {
        const conflicts = (
          await this.conflictsOf(this.prisma, moved.roomId, moved.startsAt, moved.endsAt)
        ).filter((conflict) => conflict.id !== id);
        throw overlap(
          conflicts,
          await this.suggestStart(this.prisma, moved.roomId, moved.startsAt, moved.endsAt, id),
        );
      }
      throw error;
    }
    return this.getAdmin(id, cinemaId);
  }

  /**
   * UC-M01 3a: copies the SCHEDULED showtimes of `fromDate` (same room, movie, audio, special flag
   * and wall-clock time) to each of `toDates`. Every planned showtime is checked first, against the
   * schedule and against the other planned ones, under the locks of every room involved, so the
   * check and the inserts see the same schedule. A problem → 409 with all of them and nothing
   * created, unless `skipConflicts` (the rest is created). `dryRun` reports without writing.
   */
  async copy(
    cinemaId: string,
    dto: CopyScheduleRequest,
    actorId: string,
  ): Promise<ScheduleCopyResult> {
    const now = this.clock.now();
    const { from, to } = this.pricing.cinemaDayRange(dto.fromDate);
    const sources = await this.prisma.showtime.findMany({
      where: {
        status: ShowtimeStatus.SCHEDULED,
        startsAt: { gte: from, lt: to },
        room: { cinemaId },
      },
      select: {
        id: true,
        roomId: true,
        movieId: true,
        startsAt: true,
        isSpecial: true,
        audio: true,
        adsMinutes: true,
      },
      orderBy: { startsAt: 'asc' },
    });
    const toDates = [...new Set(dto.toDates)].filter((date) => date !== dto.fromDate).sort();

    return this.prisma.$transaction(async (tx) => {
      const rooms = new Map(
        (await this.lockRooms(tx, [...new Set(sources.map((s) => s.roomId))].sort(), cinemaId)).map(
          (room) => [room.id, room],
        ),
      );
      const movies = new Map<string, MovieRow>();
      for (const movieId of [...new Set(sources.map((s) => s.movieId))].sort()) {
        movies.set(movieId, await this.readMovie(tx, movieId, true));
      }

      const accepted: (NewShowtime & { sourceId: string })[] = [];
      const problems: ScheduleCopyProblem[] = [];
      for (const date of toDates) {
        for (const source of sources) {
          const room = rooms.get(source.roomId)!;
          const movie = movies.get(source.movieId)!;
          const startsAt = this.pricing.sameTimeOn(source.startsAt, date);
          const adsMinutes = adsMinutesOf(source.adsMinutes);
          const endsAt = showtimeEndsAt(startsAt, movie.duration, this.cleanupMinutes, adsMinutes);
          const problem = (
            code: string,
            conflicts: ShowtimeConflict[] = [],
            suggested?: Date | null,
          ) =>
            problems.push({
              sourceShowtimeId: source.id,
              date,
              startsAt: startsAt.toISOString(),
              roomName: room.name,
              movieTitle: movie.title,
              code,
              conflicts,
              suggestedStartsAt: suggested?.toISOString() ?? null,
            });
          if (startsAt.getTime() <= now.getTime()) {
            problem(defaultErrorCode(HttpStatus.BAD_REQUEST));
            continue;
          }
          if (room.status !== RoomStatus.ACTIVE) {
            problem(ShowtimeErrorCode.ROOM_NOT_ACTIVE);
            continue;
          }
          if (movie.status === MovieStatus.ENDED) {
            problem(ShowtimeErrorCode.MOVIE_ENDED);
            continue;
          }
          if (!movie.schedule_open) {
            problem(ShowtimeErrorCode.MOVIE_LOCKED);
            continue;
          }
          if (!this.inReleaseWindow(movie, startsAt)) {
            problem(ShowtimeErrorCode.OUTSIDE_RELEASE_WINDOW);
            continue;
          }
          const existing = await this.conflictsOf(tx, room.id, startsAt, endsAt);
          const planned = accepted
            .filter(
              (other) =>
                other.room.id === room.id &&
                other.startsAt.getTime() < endsAt.getTime() &&
                startsAt.getTime() < other.endsAt.getTime(),
            )
            .map((other) => ({
              id: other.sourceId,
              movieTitle: other.movie.title,
              startsAt: other.startsAt.toISOString(),
              endsAt: other.endsAt.toISOString(),
            }));
          if (existing.length > 0 || planned.length > 0) {
            problem(
              ShowtimeErrorCode.SHOWTIME_OVERLAP,
              [...existing, ...planned],
              await this.suggestStart(tx, room.id, startsAt, endsAt),
            );
            continue;
          }
          accepted.push({
            sourceId: source.id,
            room,
            movie,
            startsAt,
            endsAt,
            isSpecial: source.isSpecial,
            audio: source.audio,
            adsMinutes,
          });
        }
      }

      if (problems.length > 0 && !dto.skipConflicts && !dto.dryRun) {
        throw apiException(
          HttpStatus.CONFLICT,
          ShowtimeErrorCode.SCHEDULE_COPY_CONFLICTS,
          'Some showtimes cannot be copied: nothing was created',
          { problems, plannedCount: accepted.length },
        );
      }
      if (dto.dryRun) return { created: [], plannedCount: accepted.length, problems };

      const created: ScheduleCopyResult['created'] = [];
      for (const item of accepted) {
        const row = await this.insertShowtime(tx, item);
        created.push({
          id: row.id,
          startsAt: item.startsAt.toISOString(),
          roomName: item.room.name,
        });
      }
      await writeAuditLog(
        tx,
        {
          action: AuditAction.SHOWTIME_SCHEDULE_COPIED,
          entityType: AuditEntity.CINEMA,
          entityId: cinemaId,
          actorId,
          cinemaId,
          note: `copy ${dto.fromDate} → ${toDates.join(', ')}`,
          before: {},
          after: { created: created.length, skipped: problems.length },
        },
        now,
      );
      return { created, plannedCount: accepted.length, problems };
    }, COPY_TX);
  }

  /**
   * Bulk schedule from the form (docs/implementation/simple-scheduling.md): the planned showtimes
   * with every problem marked, nothing written. The movie must be open and not ENDED; the rooms
   * must be the cinema's (404 otherwise).
   */
  async bulkPreview(cinemaId: string, dto: BulkSchedulePreviewRequest): Promise<BulkSchedulePlan> {
    if (dto.fromDate > dto.toDate) {
      throw validationFailed([
        { field: 'toDate', messages: ['toDate must not be before fromDate'] },
      ]);
    }
    const dates = daysBetween(dto.fromDate, dto.toDate);
    if (dates.length > BULK_SCHEDULE_LIMITS.daysMax) {
      throw validationFailed([
        { field: 'toDate', messages: [`at most ${BULK_SCHEDULE_LIMITS.daysMax} days`] },
      ]);
    }
    const movie = await this.readMovie(this.prisma, dto.movieId, false);
    this.assertBulkMovie(movie);
    const roomIds = [...new Set(dto.roomIds)];
    const found = await this.prisma.room.findMany({
      where: { id: { in: roomIds }, cinemaId },
      select: { id: true, name: true, status: true },
    });
    if (found.length !== roomIds.length) throw roomNotFound();
    // In the order the manager picked them: the first room gets the first showtime.
    const rooms = roomIds.map((id) => found.find((room) => room.id === id)!);
    const starts = planBulkStarts({
      dates,
      firstStart: dto.firstStart,
      perDay: dto.perDay,
      roomCount: rooms.length,
      cycleMinutes: dto.adsMinutes + movie.duration + dto.cleanupMinutes,
      staggerMinutes: BULK_SCHEDULE_LIMITS.staggerMinutes,
    });
    const items = starts.map((start) => ({
      room: rooms[start.roomIndex]!,
      startsAt: new Date(
        this.pricing.cinemaDayRange(start.date).from.getTime() + start.minuteOfDay * MINUTE_MS,
      ),
    }));
    return this.checkBulk(this.prisma, cinemaId, movie, items, dto);
  }

  /**
   * Creates the (possibly edited) bulk schedule in one transaction, under the locks of every room,
   * after checking it again against the schedule and the movie as they are now. Any error (not a
   * warning) → 409 BULK_SCHEDULE_CONFLICTS with every item and nothing created. Sending the same
   * schedule twice creates it once: the second finds its own showtimes and overlaps them.
   */
  async bulkApply(
    cinemaId: string,
    dto: BulkScheduleApplyRequest,
    actorId: string,
  ): Promise<BulkScheduleResult> {
    const now = this.clock.now();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const roomIds = [...new Set(dto.items.map((item) => item.roomId))].sort();
        const rooms = await this.lockRooms(tx, roomIds, cinemaId);
        if (rooms.length !== roomIds.length) throw roomNotFound();
        const movie = await this.readMovie(tx, dto.movieId, true);
        this.assertBulkMovie(movie);
        const items = dto.items.map((item) => ({
          room: rooms.find((room) => room.id === item.roomId)!,
          startsAt: new Date(item.startsAt),
        }));
        const plan = await this.checkBulk(tx, cinemaId, movie, items, dto);
        if (plan.errorCount > 0) throw bulkConflicts(plan);

        const created: BulkScheduleResult['created'] = [];
        for (const item of items) {
          const row = await this.insertShowtime(tx, {
            room: item.room,
            movie,
            startsAt: item.startsAt,
            endsAt: showtimeEndsAt(
              item.startsAt,
              movie.duration,
              dto.cleanupMinutes,
              dto.adsMinutes,
            ),
            isSpecial: false,
            audio: dto.audio,
            adsMinutes: dto.adsMinutes,
          });
          created.push({
            id: row.id,
            startsAt: item.startsAt.toISOString(),
            roomName: item.room.name,
          });
        }
        await writeAuditLog(
          tx,
          {
            action: AuditAction.SHOWTIME_BULK_CREATED,
            entityType: AuditEntity.CINEMA,
            entityId: cinemaId,
            actorId,
            cinemaId,
            note: `bulk schedule: ${movie.title}, ${created.length} showtimes`,
            before: {},
            after: {
              movieId: movie.id,
              created: created.length,
              adsMinutes: dto.adsMinutes,
              cleanupMinutes: dto.cleanupMinutes,
              audio: dto.audio,
              warnings: plan.warningCount,
            },
          },
          now,
        );
        return { created };
      }, COPY_TX);
    } catch (error) {
      // Only reachable if a row appeared outside the room locks; nothing was created.
      if (isConstraintViolation(error, NO_OVERLAP)) {
        throw apiException(
          HttpStatus.CONFLICT,
          ShowtimeErrorCode.BULK_SCHEDULE_CONFLICTS,
          'The room schedule changed while saving: nothing was created, preview again',
          { items: [] },
        );
      }
      throw error;
    }
  }

  /**
   * Marks every problem of planned showtimes: errors (room taken, past, room not active, outside
   * the release dates) and warnings (another room starting within the stagger, film ending after
   * closing time). Reads the cinema's non-cancelled showtimes around the plan once.
   */
  private async checkBulk(
    db: Db,
    cinemaId: string,
    movie: MovieRow,
    items: { room: { id: string; name: string; status: RoomStatus }; startsAt: Date }[],
    timing: { adsMinutes: number; cleanupMinutes: number },
  ): Promise<BulkSchedulePlan> {
    const now = this.clock.now();
    const stagger = BULK_SCHEDULE_LIMITS.staggerMinutes * MINUTE_MS;
    const cinema = await db.cinema.findUniqueOrThrow({
      where: { id: cinemaId },
      select: { closingMinutes: true },
    });
    const planned = items.map((item, index) => {
      const startsAt = item.startsAt.getTime();
      const filmStartsAt = startsAt + timing.adsMinutes * MINUTE_MS;
      const filmEndsAt = filmStartsAt + movie.duration * MINUTE_MS;
      return {
        index,
        room: item.room,
        startsAt,
        filmStartsAt,
        filmEndsAt,
        endsAt: filmEndsAt + timing.cleanupMinutes * MINUTE_MS,
        // A start before 06:00 belongs to the night of the day before (its closing time).
        date: this.pricing.cinemaDay(new Date(startsAt - 6 * 60 * MINUTE_MS)).date,
      };
    });
    const from = Math.min(...planned.map((p) => p.startsAt)) - stagger;
    const to = Math.max(...planned.map((p) => p.endsAt)) + stagger;
    const existing = await db.$queryRaw<
      {
        id: string;
        room_id: string;
        room_name: string;
        movie_title: string;
        starts_at: Date;
        ends_at: Date;
      }[]
    >`
      SELECT s.id, s.room_id, r.name AS room_name, m.title AS movie_title, s.starts_at, s.ends_at
      FROM showtimes s
      JOIN rooms r ON r.id = s.room_id
      JOIN movies m ON m.id = s.movie_id
      WHERE r.cinema_id = ${cinemaId}::uuid AND s.status <> 'CANCELLED'
        AND s.ends_at > ${new Date(from)}::timestamptz
        AND s.starts_at < ${new Date(to)}::timestamptz
      ORDER BY s.starts_at`;
    const others = [
      ...existing.map((row) => ({
        index: -1,
        id: row.id,
        roomId: row.room_id,
        roomName: row.room_name,
        movieTitle: row.movie_title,
        startsAt: row.starts_at.getTime(),
        endsAt: row.ends_at.getTime(),
      })),
      ...planned.map((p) => ({
        index: p.index,
        id: null,
        roomId: p.room.id,
        roomName: p.room.name,
        movieTitle: movie.title,
        startsAt: p.startsAt,
        endsAt: p.endsAt,
      })),
    ];
    const ref = (other: (typeof others)[number]) => ({
      id: other.id,
      roomName: other.roomName,
      movieTitle: other.movieTitle,
      startsAt: new Date(other.startsAt).toISOString(),
    });

    let errorCount = 0;
    let warningCount = 0;
    const result: BulkPlannedShowtime[] = planned.map((p) => {
      const issues: BulkIssue[] = [];
      const add = (code: BulkIssueCode, with_: BulkIssue['with'] = []) =>
        issues.push({ code, with: with_ });
      if (p.startsAt <= now.getTime()) add(BulkIssueCode.PAST);
      if (p.room.status !== RoomStatus.ACTIVE) add(BulkIssueCode.ROOM_NOT_ACTIVE);
      if (!this.inReleaseWindow(movie, new Date(p.startsAt))) {
        add(BulkIssueCode.OUTSIDE_RELEASE_WINDOW);
      }
      const clashes = others.filter(
        (o) =>
          o.index !== p.index &&
          o.roomId === p.room.id &&
          o.startsAt < p.endsAt &&
          p.startsAt < o.endsAt,
      );
      if (clashes.length > 0) add(BulkIssueCode.SHOWTIME_OVERLAP, clashes.map(ref));
      const close = others.filter(
        (o) =>
          o.index !== p.index &&
          o.roomId !== p.room.id &&
          Math.abs(o.startsAt - p.startsAt) < stagger,
      );
      if (close.length > 0) add(BulkIssueCode.TOO_CLOSE, close.map(ref));
      const closesAt =
        this.pricing.cinemaDayRange(p.date).from.getTime() + cinema.closingMinutes * MINUTE_MS;
      if (p.filmEndsAt > closesAt) add(BulkIssueCode.AFTER_CLOSING);

      if (issues.some((issue) => !isBulkWarning(issue.code))) errorCount += 1;
      else if (issues.length > 0) warningCount += 1;
      return {
        date: p.date,
        roomId: p.room.id,
        roomName: p.room.name,
        startsAt: new Date(p.startsAt).toISOString(),
        filmStartsAt: new Date(p.filmStartsAt).toISOString(),
        filmEndsAt: new Date(p.filmEndsAt).toISOString(),
        endsAt: new Date(p.endsAt).toISOString(),
        issues,
      };
    });
    return {
      movie: { id: movie.id, title: movie.title, duration: movie.duration },
      cycleMinutes: Math.ceil((timing.adsMinutes + movie.duration + timing.cleanupMinutes) / 5) * 5,
      closingMinutes: cinema.closingMinutes,
      items: result,
      errorCount,
      warningCount,
    };
  }

  /**
   * Cancels a showtime that has not started and has no HELD/SOLD seat. Cancelling an already
   * cancelled showtime is a no-op that still answers 200 (idempotent).
   *
   * Its AVAILABLE seats are left as they are; a cancelled showtime no longer blocks its time
   * slot (the exclusion constraint ignores CANCELLED) and no longer locks the room layout.
   */
  async cancel(id: string, cinemaId?: string, actorId?: string): Promise<AdminShowtime> {
    await this.prisma.$transaction(async (tx) => {
      // NO KEY UPDATE, not UPDATE: a booking insert (phase 2) only takes a key-share lock on its
      // showtime, so it does not wait on this lock while holding seat locks (no deadlock).
      // The room's cinema never changes once it has a showtime, so reading it unlocked is safe.
      const showtime = await this.lockShowtime(tx, id, cinemaId);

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
              'Seats are held or sold: refund or move the bookings first (UC-M04/UC-M05)',
              { heldCount: held, soldCount: sold },
            );
      }
      await tx.showtime.update({ where: { id }, data: { status: ShowtimeStatus.CANCELLED } });
      if (actorId) {
        await writeAuditLog(
          tx,
          {
            action: AuditAction.SHOWTIME_CANCELLED,
            entityType: AuditEntity.SHOWTIME,
            entityId: id,
            actorId,
            cinemaId: showtime.cinema_id,
            note: 'showtime cancelled (no booking)',
            before: { status: showtime.status },
            after: { status: ShowtimeStatus.CANCELLED },
          },
          this.clock.now(),
        );
      }
    });
    return this.getAdmin(id, cinemaId);
  }

  // ─── UC-M02 ───

  /**
   * The day's showtimes of the cinema with their occupancy (sold / seats). A high-demand one
   * (> 80 %, not started) carries the nearest free start for an additional showtime of the movie
   * in any ACTIVE room of the cinema, for the create form to prefill (advisory, not reserved).
   */
  async occupancy(cinemaId: string, date?: string): Promise<OccupancyItem[]> {
    const now = this.clock.now();
    const items = await this.listByDate(date, cinemaId);
    const rooms = await this.prisma.room.findMany({
      where: { cinemaId, status: RoomStatus.ACTIVE },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    const result: OccupancyItem[] = [];
    for (const item of items) {
      const occupancyRate = item.seatCount === 0 ? 0 : item.soldCount / item.seatCount;
      const highDemand =
        item.status === ShowtimeStatus.SCHEDULED &&
        occupancyRate > HIGH_DEMAND_OCCUPANCY &&
        new Date(item.startsAt).getTime() > now.getTime();
      let additional: OccupancyItem['additional'] = null;
      if (highDemand) {
        const startsAt = new Date(item.startsAt);
        const endsAt = new Date(item.endsAt);
        for (const room of rooms) {
          const at = await this.suggestStart(this.prisma, room.id, startsAt, endsAt);
          if (
            at &&
            (!additional ||
              Math.abs(at.getTime() - startsAt.getTime()) <
                Math.abs(new Date(additional.startsAt).getTime() - startsAt.getTime()))
          ) {
            additional = { roomId: room.id, roomName: room.name, startsAt: at.toISOString() };
          }
        }
      }
      result.push({ ...item, occupancyRate, highDemand, additional });
    }
    return result;
  }

  /**
   * UC-M02: moves a showtime that has not started to another room of the same cinema, same format
   * (MC-18, MC-33), free over the showtime's range (exclusion constraint).
   *
   * Every seat row that a booking ever referenced (and every HELD/SOLD seat) is mapped to the seat
   * with the same label in the new room: `showtime_seats.seat_id` is updated and the foreign keys
   * of `booking_seats` / `tickets` follow (ON UPDATE CASCADE), so tickets, prices paid and QR
   * codes stay as they are. A HELD/SOLD seat needs the same seat type at the target, else 409
   * ROOM_INCOMPATIBLE and nothing changes. The other rows are dropped and the new room's remaining
   * seats added at today's prices; without any booking that is a plain re-creation (5a/5b).
   * Customers of online bookings are notified through the outbox; the mapping is audited.
   *
   * Locks: both rooms FOR NO KEY UPDATE in id order, then the showtime, then its seats.
   */
  async reassign(
    id: string,
    cinemaId: string,
    roomId: string,
    actorId: string,
  ): Promise<ReassignShowtimeResult> {
    const now = this.clock.now();
    const current = await this.prisma.showtime.findFirst({
      where: { id, room: { cinemaId } },
      select: { roomId: true, startsAt: true, endsAt: true },
    });
    if (!current) throw showtimeNotFound();
    if (current.roomId === roomId) {
      throw apiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        ShowtimeErrorCode.ROOM_INCOMPATIBLE,
        'The showtime is already in this room',
        { field: 'roomId' },
      );
    }
    let outcome: { remapped: number; notified: number };
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        const rooms = await this.lockRooms(tx, [current.roomId, roomId].sort(), cinemaId);
        const from = rooms.find((room) => room.id === current.roomId);
        const to = rooms.find((room) => room.id === roomId);
        if (!to) throw roomNotFound();
        const showtime = await this.lockShowtime(tx, id, cinemaId);
        // Moved by someone else between the read and the locks: the caller retries.
        if (!from || showtime.room_id !== from.id) {
          throw apiException(
            HttpStatus.CONFLICT,
            ShowtimeErrorCode.SHOWTIME_OVERLAP,
            'The showtime changed meanwhile, reload and retry',
          );
        }
        if (showtime.status === ShowtimeStatus.CANCELLED) throw showtimeNotFound();
        if (showtime.starts_at.getTime() <= now.getTime()) throw started();
        if (to.status !== RoomStatus.ACTIVE) throw roomNotActive(to.status);
        if (to.format !== from.format) {
          throw apiException(
            HttpStatus.CONFLICT,
            ShowtimeErrorCode.ROOM_INCOMPATIBLE,
            'The target room has another projection format',
            { from: from.format, to: to.format },
          );
        }

        const rows = await tx.$queryRaw<
          {
            seat_id: string;
            row: string;
            number: number;
            status: string;
            seat_type: SeatType | null;
            referenced: boolean;
          }[]
        >`
          SELECT ss.seat_id, s.row, s.number, ss.status::text AS status, ss.seat_type::text AS seat_type,
                 (EXISTS (SELECT 1 FROM booking_seats bs
                          WHERE bs.showtime_id = ss.showtime_id AND bs.seat_id = ss.seat_id)
                  OR EXISTS (SELECT 1 FROM tickets t
                             WHERE t.showtime_id = ss.showtime_id AND t.seat_id = ss.seat_id)) AS referenced
          FROM showtime_seats ss JOIN seats s ON s.id = ss.seat_id
          WHERE ss.showtime_id = ${id}::uuid
          ORDER BY ss.seat_id
          FOR UPDATE OF ss`;
        const targets = await tx.seat.findMany({
          where: { roomId, isActive: true },
          select: { id: true, row: true, number: true, type: true, coupleGroup: true },
        });
        const byLabel = new Map(targets.map((seat) => [seatLabel(seat), seat]));
        const kept = rows.filter(
          (row) => row.referenced || row.status === 'HELD' || row.status === 'SOLD',
        );
        const incompatible = kept.filter((row) => {
          const target = byLabel.get(seatLabel(row));
          if (!target) return true;
          const live = row.status === 'HELD' || row.status === 'SOLD';
          return live && row.seat_type !== null && target.type !== row.seat_type;
        });
        if (incompatible.length > 0) {
          throw apiException(
            HttpStatus.CONFLICT,
            ShowtimeErrorCode.ROOM_INCOMPATIBLE,
            'The target room cannot take every booked seat (missing label or other seat type)',
            { seatLabels: incompatible.map((row) => seatLabel(row)) },
          );
        }

        // The constraint checks the target room over the same range.
        await tx.showtime.update({ where: { id }, data: { roomId } });
        // Incidents for this showtime named seats of the old room.
        await tx.seatIncident.updateMany({
          where: { showtimeId: id, resolvedAt: null },
          data: { resolvedAt: now, resolvedById: actorId },
        });
        const keptIds = kept.map((row) => row.seat_id);
        await tx.showtimeSeat.deleteMany({
          where: { showtimeId: id, seatId: { notIn: keptIds } },
        });
        const dayType = await this.pricing.dayType(showtime.starts_at, tx);
        const movie = await this.readMovie(tx, showtime.movie_id, true);
        const priceOf = await this.pricesFor(
          tx,
          [...new Set(targets.map((seat) => seat.type))],
          this.priceContext(showtime.starts_at, to, dayType),
          movie.ticket_surcharge,
          showtime.is_special,
        );
        const mapping: Record<string, string> = {};
        for (const row of kept) {
          const target = byLabel.get(seatLabel(row))!;
          const live = row.status === 'HELD' || row.status === 'SOLD';
          mapping[row.seat_id] = target.id;
          await tx.showtimeSeat.update({
            where: { showtimeId_seatId: { showtimeId: id, seatId: row.seat_id } },
            // A booked seat keeps the price its customer paid; a free one takes today's price.
            data: {
              seatId: target.id,
              seatType: target.type,
              coupleGroup: target.coupleGroup,
              ...(live ? {} : priceOf(target.type)),
            },
          });
        }
        const mapped = new Set(Object.values(mapping));
        const broken = new Set(
          (
            await tx.seatIncident.findMany({
              where: { roomId, showtimeId: null, resolvedAt: null },
              select: { seatId: true },
            })
          ).map((incident) => incident.seatId),
        );
        await tx.showtimeSeat.createMany({
          data: targets
            .filter((seat) => !mapped.has(seat.id))
            .map((seat) => ({
              showtimeId: id,
              seatId: seat.id,
              ...(broken.has(seat.id) ? { status: ShowtimeSeatStatus.BLOCKED } : {}),
              ...priceOf(seat.type),
              seatType: seat.type,
              coupleGroup: seat.coupleGroup,
            })),
        });
        // A kept free seat under maintenance in the new room goes out of sale too.
        if (broken.size > 0) {
          await tx.showtimeSeat.updateMany({
            where: {
              showtimeId: id,
              seatId: { in: [...broken] },
              status: ShowtimeSeatStatus.AVAILABLE,
            },
            data: { status: ShowtimeSeatStatus.BLOCKED },
          });
        }

        const toNotify = await tx.booking.findMany({
          where: {
            showtimeId: id,
            channel: { not: 'POS' },
            status: {
              in: [BookingStatus.PENDING, BookingStatus.CONFIRMED, BookingStatus.NEEDS_REVIEW],
            },
          },
          select: { id: true, code: true, userId: true },
        });
        for (const booking of toNotify) {
          await writeOutboxEvent(
            tx,
            {
              type: OutboxEventType.BOOKING_CHANGED,
              aggregateId: booking.id,
              payload: {
                bookingId: booking.id,
                bookingCode: booking.code,
                userId: booking.userId,
                showtimeId: id,
                change: BookingChange.ROOM_CHANGED,
                previous: from.name,
              },
            },
            now,
          );
        }
        await writeAuditLog(
          tx,
          {
            action: AuditAction.SHOWTIME_REASSIGNED,
            entityType: AuditEntity.SHOWTIME,
            entityId: id,
            actorId,
            cinemaId,
            note: `room ${from.name} → ${to.name}`,
            before: { roomId: from.id },
            after: { roomId: to.id, seatMapping: mapping },
          },
          now,
        );
        return { remapped: kept.length, notified: toNotify.length };
      }, SHOWTIME_TX);
    } catch (error) {
      if (isConstraintViolation(error, NO_OVERLAP)) {
        throw overlap(
          await this.conflictsOf(this.prisma, roomId, current.startsAt, current.endsAt),
          await this.suggestStart(this.prisma, roomId, current.startsAt, current.endsAt),
        );
      }
      throw error;
    }
    return {
      showtime: await this.getAdmin(id, cinemaId),
      remappedSeats: outcome.remapped,
      notifiedBookings: outcome.notified,
    };
  }

  // ─── Helpers ───

  private async adminRows(where: Prisma.Sql, cinemaId?: string): Promise<AdminShowtime[]> {
    const rows = await this.prisma.$queryRaw<AdminShowtimeRow[]>`
      SELECT s.id, s.starts_at, s.ends_at, s.status::text AS status, s.is_special,
             s.audio::text AS audio, s.ads_minutes, s.created_at,
             m.id AS movie_id, m.title AS movie_title, m.slug AS movie_slug,
             m.duration AS movie_duration, m.age_rating::text AS movie_age_rating,
             r.id AS room_id, r.name AS room_name, r.format::text AS room_format,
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

  /** The new showtime and its seats (create, copy). The room and movie are locked by the caller. */
  private async insertShowtime(
    tx: Tx,
    input: NewShowtime,
  ): Promise<{ id: string; dayType: DayType; seats: LockedSeat[] }> {
    const { room, movie, startsAt, endsAt } = input;
    const seats = await tx.seat.findMany({
      where: { roomId: room.id, isActive: true },
      select: { id: true, row: true, number: true, type: true, coupleGroup: true },
      orderBy: [{ row: 'asc' }, { number: 'asc' }],
    });

    // The exclusion constraint `showtimes_no_overlap` rejects this insert when another
    // non-cancelled showtime in the room overlaps [startsAt, endsAt). No overlapping insert
    // can be in flight here (room lock), so the check never waits on another create.
    const showtime = await tx.showtime.create({
      data: {
        movieId: movie.id,
        roomId: room.id,
        startsAt,
        endsAt,
        status: ShowtimeStatus.SCHEDULED,
        isSpecial: input.isSpecial,
        audio: input.audio,
        adsMinutes: input.adsMinutes,
      },
      select: { id: true },
    });

    const dayType = await this.pricing.dayType(startsAt, tx);
    const priceOf = await this.pricesFor(
      tx,
      seats.map((seat) => seat.type),
      this.priceContext(startsAt, room, dayType),
      movie.ticket_surcharge,
      input.isSpecial,
    );
    const locked: LockedSeat[] = seats.map((seat) => ({
      seatId: seat.id,
      row: seat.row,
      number: seat.number,
      label: seatLabel(seat),
      type: seat.type,
      ...priceOf(seat.type),
    }));
    // UC-S06 / UC-M03: a seat under an open room-wide incident starts out of sale (room lock).
    const broken = new Set(
      (
        await tx.seatIncident.findMany({
          where: { roomId: room.id, showtimeId: null, resolvedAt: null },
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
  }

  /** New start of a showtime without bookings: every seat type priced again for it. */
  private async relockPrices(
    tx: Tx,
    showtimeId: string,
    room: RoomRow,
    movie: MovieRow,
    startsAt: Date,
    special: boolean,
  ): Promise<void> {
    const types = (
      await tx.showtimeSeat.findMany({
        where: { showtimeId },
        select: { seatType: true },
        distinct: ['seatType'],
      })
    ).flatMap((row) => (row.seatType ? [row.seatType] : []));
    const dayType = await this.pricing.dayType(startsAt, tx);
    const priceOf = await this.pricesFor(
      tx,
      types,
      this.priceContext(startsAt, room, dayType),
      movie.ticket_surcharge,
      special,
    );
    for (const type of types) {
      await tx.showtimeSeat.updateMany({
        where: { showtimeId, seatType: type },
        data: priceOf(type),
      });
    }
  }

  /** Locks the showtime (in the cinema when given); 404 for a missing one or another cinema's. */
  private async lockShowtime(tx: Tx, id: string, cinemaId?: string) {
    const [showtime] = await tx.$queryRaw<
      {
        status: ShowtimeStatus;
        starts_at: Date;
        room_id: string;
        movie_id: string;
        cinema_id: string;
        is_special: boolean;
        audio: ShowtimeAudio;
        ads_minutes: number | null;
      }[]
    >`
      SELECT s.status::text AS status, s.starts_at, s.room_id, s.movie_id, r.cinema_id,
             s.is_special, s.audio::text AS audio, s.ads_minutes
      FROM showtimes s JOIN rooms r ON r.id = s.room_id
      WHERE s.id = ${id}::uuid
        AND (${cinemaId ?? null}::uuid IS NULL OR r.cinema_id = ${cinemaId ?? null}::uuid)
      FOR NO KEY UPDATE OF s`;
    if (!showtime) throw showtimeNotFound();
    return showtime;
  }

  /** 409 SHOWTIME_HAS_BOOKINGS while any seat is HELD/SOLD or any booking is still alive. */
  private async assertNoBookings(tx: Tx, showtimeId: string): Promise<void> {
    const seats = await tx.$queryRaw<{ status: string }[]>`
      SELECT status::text AS status FROM showtime_seats
      WHERE showtime_id = ${showtimeId}::uuid ORDER BY seat_id FOR UPDATE`;
    const held = seats.filter((seat) => seat.status === ShowtimeSeatStatus.HELD).length;
    const sold = seats.filter((seat) => seat.status === ShowtimeSeatStatus.SOLD).length;
    const bookings = await tx.booking.count({
      where: {
        showtimeId,
        status: {
          in: [BookingStatus.PENDING, BookingStatus.CONFIRMED, BookingStatus.NEEDS_REVIEW],
        },
      },
    });
    if (held + sold + bookings > 0) {
      throw hasBookings({ heldCount: held, soldCount: sold, bookingCount: bookings });
    }
  }

  /** Locks rooms by id order (see `create`), only those of `cinemaId` when given. */
  private async lockRooms(tx: Tx, ids: string[], cinemaId?: string): Promise<RoomRow[]> {
    if (ids.length === 0) return [];
    return tx.$queryRaw<RoomRow[]>`
      SELECT id, name, format::text AS format, cinema_id AS "cinemaId", status::text AS status
      FROM rooms
      WHERE id = ANY(${ids}::uuid[])
        AND (${cinemaId ?? null}::uuid IS NULL OR cinema_id = ${cinemaId ?? null}::uuid)
      ORDER BY id
      FOR NO KEY UPDATE`;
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

  private async readMovie(db: Db, id: string, forShare: boolean): Promise<MovieRow> {
    const [movie] = await db.$queryRaw<MovieRow[]>`
      SELECT id, title, duration, status::text AS status, ticket_surcharge, release_date, end_date,
             schedule_open
      FROM movies WHERE id = ${id}::uuid ${forShare ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
    if (!movie) throw movieNotFound();
    return movie;
  }

  /** The movie of a bulk schedule as a whole: open and not ENDED. */
  private assertBulkMovie(movie: MovieRow): void {
    this.assertOpen(movie);
    if (movie.status === MovieStatus.ENDED) throw movieEnded();
  }

  /** Only a movie the admin opened gets new showtimes (create, copy, bulk; not a move). */
  private assertOpen(movie: MovieRow): void {
    if (!movie.schedule_open) throw movieLocked();
  }

  /** MC-20: not ENDED, and the cinema day of the start within [release_date, end_date]. */
  private assertShowable(movie: MovieRow, startsAt: Date): void {
    if (movie.status === MovieStatus.ENDED) throw movieEnded();
    if (!this.inReleaseWindow(movie, startsAt)) throw outsideReleaseWindow(movie);
  }

  private inReleaseWindow(movie: MovieRow, startsAt: Date): boolean {
    const day = this.pricing.cinemaDay(startsAt).date;
    return (
      day >= formatIsoDate(movie.release_date) &&
      (movie.end_date === null || day <= formatIsoDate(movie.end_date))
    );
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

  /**
   * UC-M01 5a: the nearest start on the same cinema day (and in the future) at which the room is
   * free for as long as `[startsAt, endsAt)` lasts; `null` when the day is full.
   */
  private async suggestStart(
    db: Db,
    roomId: string,
    startsAt: Date,
    endsAt: Date,
    excludeId?: string,
  ): Promise<Date | null> {
    const lengthMs = endsAt.getTime() - startsAt.getTime();
    const { from, to } = this.pricing.cinemaDayRange(this.pricing.cinemaDay(startsAt).date);
    const busy = await db.$queryRaw<{ start: Date; end: Date }[]>`
      SELECT starts_at AS start, ends_at AS "end" FROM showtimes
      WHERE room_id = ${roomId}::uuid AND status <> 'CANCELLED'
        AND (${excludeId ?? null}::uuid IS NULL OR id <> ${excludeId ?? null}::uuid)
        AND ends_at > ${new Date(from.getTime() - lengthMs)}::timestamptz
        AND starts_at < ${new Date(to.getTime() + lengthMs)}::timestamptz`;
    const earliest = new Date(Math.max(from.getTime(), this.clock.now().getTime() + MINUTE_MS));
    return nearestFreeSlot(busy, startsAt, lengthMs, {
      earliest,
      latest: new Date(to.getTime() - 1),
    });
  }
}
