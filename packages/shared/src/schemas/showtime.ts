import { z } from 'zod';
import { seatTypePriceSchema } from './price-rule.js';
import {
  AgeRating,
  DayType,
  MovieStatus,
  RoomFormat,
  SeatType,
  ShowtimeAudio,
  ShowtimeStatus,
  TimeSlot,
} from '../enums.js';
import { cinemaRefSchema } from './cinema.js';
import { isIsoDate } from './movie.js';

const ISO_INSTANT_PATTERN =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|([+-])(\d{2}):(\d{2}))$/;

/**
 * ISO 8601 date-time **with** a UTC offset (`Z` or `±HH:mm`), e.g. `2026-11-02T19:30:00+07:00`.
 * A value without an offset is refused: it would be read in the server's own time zone.
 */
export function isIsoInstant(value: string): boolean {
  const match = ISO_INSTANT_PATTERN.exec(value);
  if (!match) return false;
  const [, date = '', hour, minute, second = '0', , offsetHour = '0', offsetMinute = '0'] = match;
  return (
    isIsoDate(date) &&
    Number(hour) < 24 &&
    Number(minute) < 60 &&
    Number(second) < 60 &&
    Number(offsetHour) <= 14 &&
    Number(offsetMinute) < 60
  );
}

// ─── Requests ───

/**
 * `POST /admin/showtimes` (and `GET /admin/showtimes/preview`). `startsAt` must also be in the
 * future; the API checks that against its clock (`400 VALIDATION_FAILED`, field `startsAt`).
 */
export const createShowtimeRequestSchema = z.object({
  movieId: z.uuid({ error: 'Vui lòng chọn phim' }),
  roomId: z.uuid({ error: 'Vui lòng chọn phòng' }),
  startsAt: z.string().refine(isIsoInstant, {
    error: 'Giờ bắt đầu phải là ISO 8601 có múi giờ, ví dụ 2026-11-02T19:30:00+07:00',
  }),
  /**
   * Special showtime (ROADMAP C.3d): no member price and no voucher. Left out = a regular one.
   * Cannot be changed after creation.
   */
  isSpecial: z.boolean().optional(),
  /** MC-19: subtitles or dubbing. Left out = SUBTITLED. */
  audio: z.enum(ShowtimeAudio).optional(),
});
export type CreateShowtimeRequest = z.infer<typeof createShowtimeRequestSchema>;

/**
 * UC-M01 `PATCH …/showtimes/:id`: move the start or change the audio of a showtime that has not
 * started and has no booking (held, pending, paid). Prices are re-locked for the new start.
 */
export const updateShowtimeRequestSchema = z.object({
  startsAt: z
    .string()
    .refine(isIsoInstant, { error: 'Giờ bắt đầu phải là ISO 8601 có múi giờ' })
    .optional(),
  audio: z.enum(ShowtimeAudio).optional(),
});
export type UpdateShowtimeRequest = z.infer<typeof updateShowtimeRequestSchema>;

export const SCHEDULE_COPY_LIMITS = { toDatesMax: 14 } as const;

/**
 * UC-M01 3a `POST …/showtimes/copy`: the scheduled showtimes of `fromDate` again, same room, movie,
 * audio and wall-clock time, on each of `toDates`. Every planned showtime is checked first; with
 * a problem nothing is created (409) unless `skipConflicts`. `dryRun` only reports.
 */
export const copyScheduleRequestSchema = z.object({
  fromDate: z.string().refine(isIsoDate),
  toDates: z.array(z.string().refine(isIsoDate)).min(1).max(SCHEDULE_COPY_LIMITS.toDatesMax),
  skipConflicts: z.boolean().optional(),
  dryRun: z.boolean().optional(),
});
export type CopyScheduleRequest = z.infer<typeof copyScheduleRequestSchema>;

// ─── Responses: admin ───

const movieRefSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  slug: z.string(),
  /** Minutes. */
  duration: z.number().int(),
});

const roomRefSchema = z.object({ id: z.uuid(), name: z.string() });

/** One row of `GET /admin/showtimes?date=`. */
export const adminShowtimeSchema = z.object({
  id: z.uuid(),
  movie: movieRefSchema.extend({ ageRating: z.enum(AgeRating) }),
  cinema: cinemaRefSchema,
  room: roomRefSchema.extend({ format: z.enum(RoomFormat) }),
  /** Printed on the ticket: the start of the ads. */
  startsAt: z.string(),
  /** startsAt + ads + movie duration + cleaning time (old showtimes: without ads). */
  endsAt: z.string(),
  /** Ads before the film; an old showtime without a stored value reads DEFAULT_ADS_MINUTES. */
  adsMinutes: z.number().int(),
  /** startsAt + adsMinutes. */
  filmStartsAt: z.string(),
  status: z.enum(ShowtimeStatus),
  /** ROADMAP C.3d: no member price, no voucher. */
  isSpecial: z.boolean(),
  audio: z.enum(ShowtimeAudio),
  /** Seats of the showtime (the room's active seats when it was created). */
  seatCount: z.number().int(),
  soldCount: z.number().int(),
  /**
   * Seats in status HELD, expired or not: an expired hold can still be confirmed by a late
   * payment notification, so it blocks cancelling just like a live one.
   */
  heldCount: z.number().int(),
  createdAt: z.string(),
});
export type AdminShowtime = z.infer<typeof adminShowtimeSchema>;

/** Seat of a newly created showtime, with the price locked in for it. */
export const lockedSeatSchema = z.object({
  seatId: z.uuid(),
  row: z.string(),
  number: z.number().int(),
  /** `A5`. */
  label: z.string(),
  type: z.enum(SeatType),
  /** VND, copied from SeatPrice when the showtime was created; later price edits do not change it. */
  price: z.number().int(),
  /** Price online (members, ROADMAP C.3b), locked the same way; `null` = same as `price`. */
  memberPrice: z.number().int().nullable(),
});
export type LockedSeat = z.infer<typeof lockedSeatSchema>;

/** `201` body of `POST /admin/showtimes`. */
export const createdShowtimeSchema = adminShowtimeSchema.extend({
  /** Day type the prices were taken from (by the start's date in the cinema time zone). */
  dayType: z.enum(DayType),
  seats: z.array(lockedSeatSchema),
});
export type CreatedShowtime = z.infer<typeof createdShowtimeSchema>;

/** A non-cancelled showtime in the same room whose time range overlaps the requested one. */
export const showtimeConflictSchema = z.object({
  id: z.uuid(),
  movieTitle: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
});
export type ShowtimeConflict = z.infer<typeof showtimeConflictSchema>;

/** `GET /admin/showtimes/preview`: what `POST` would create, without writing anything. */
export const showtimePreviewSchema = z.object({
  startsAt: z.string(),
  endsAt: z.string(),
  cleanupMinutes: z.number().int(),
  dayType: z.enum(DayType),
  /** Empty when the slot is free right now (the database still decides at creation time). */
  conflicts: z.array(showtimeConflictSchema),
  /** UC-M01 5a: with conflicts, the nearest start on that cinema day where the room is free. */
  suggestedStartsAt: z.string().nullable(),
  /** Time slot of the start (UC-A06). */
  timeSlot: z.enum(TimeSlot),
  /**
   * Price of each seat type the room has, as it would be locked right now (UC-A06), the movie's
   * surcharge included.
   */
  prices: z.array(seatTypePriceSchema),
  /** VND of the movie's surcharge in each price above (ROADMAP C.3c); 0 = none. */
  ticketSurcharge: z.number().int(),
});
export type ShowtimePreview = z.infer<typeof showtimePreviewSchema>;

// ─── Responses: public ───

/** One row of `GET /showtimes?movieId=&date=`. */
export const showtimeListItemSchema = z.object({
  id: z.uuid(),
  startsAt: z.string(),
  endsAt: z.string(),
  cinema: cinemaRefSchema,
  room: roomRefSchema,
  /** ROADMAP C.3d: no member price, no voucher. */
  isSpecial: z.boolean(),
  audio: z.enum(ShowtimeAudio),
  /** Seats that can be booked now (AVAILABLE, or HELD with an expired hold). */
  availableSeats: z.number().int(),
  totalSeats: z.number().int(),
});
export type ShowtimeListItem = z.infer<typeof showtimeListItemSchema>;

/** `GET /showtimes/dates?movieId=`: cinema-calendar days with an upcoming showtime, ascending. */
export const showtimeDatesSchema = z.object({ dates: z.array(z.string()) });
export type ShowtimeDates = z.infer<typeof showtimeDatesSchema>;

/**
 * Seat status shown to customers. Lazy expiry: a HELD seat whose hold has passed is shown
 * AVAILABLE. UNAVAILABLE = the seat is not sold for this showtime (it was switched off when the
 * showtime was created, so it has no ShowtimeSeat row); it can never be booked.
 */
export const PublicSeatStatus = {
  AVAILABLE: 'AVAILABLE',
  HELD: 'HELD',
  SOLD: 'SOLD',
  UNAVAILABLE: 'UNAVAILABLE',
} as const;
export type PublicSeatStatus = (typeof PublicSeatStatus)[keyof typeof PublicSeatStatus];

export const showtimeSeatSchema = z.object({
  id: z.uuid(),
  row: z.string(),
  number: z.number().int(),
  label: z.string(),
  type: z.enum(SeatType),
  isActive: z.boolean(),
  /** The two seats of a couple pair share this number and are booked together. */
  coupleGroup: z.number().int().nullable(),
  /**
   * VND at the counter, locked when the showtime was created; `null` for an UNAVAILABLE seat
   * without a row.
   */
  price: z.number().int().nullable(),
  /**
   * VND online (members, ROADMAP C.3b): what a web hold charges. `null` = same as `price`; use
   * `onlinePriceOf(seat)`.
   */
  memberPrice: z.number().int().nullable(),
  status: z.enum(PublicSeatStatus),
});
export type ShowtimeSeat = z.infer<typeof showtimeSeatSchema>;

/** What a web hold charges for a seat: its member price, else its price. */
export const onlinePriceOf = (seat: Pick<ShowtimeSeat, 'price' | 'memberPrice'>): number | null =>
  seat.memberPrice ?? seat.price;

/**
 * `GET /showtimes/:id/seats`: everything the seat map needs in one call. Every seat of the room
 * is listed, ordered by row then number; a seat not sold for this showtime is UNAVAILABLE with
 * `price: null`. Grid positions without a seat (`rows × cols` minus `seats`) are gaps.
 */
export const showtimeSeatMapSchema = z.object({
  showtime: z.object({
    id: z.uuid(),
    startsAt: z.string(),
    endsAt: z.string(),
    status: z.enum(ShowtimeStatus),
    /** ROADMAP C.3d: no member price, no voucher. */
    isSpecial: z.boolean(),
    movie: movieRefSchema.extend({ ageRating: z.enum(AgeRating) }),
    cinema: cinemaRefSchema.extend({ address: z.string() }),
    room: roomRefSchema.extend({ rows: z.number().int(), cols: z.number().int() }),
  }),
  seats: z.array(showtimeSeatSchema),
});
export type ShowtimeSeatMap = z.infer<typeof showtimeSeatMapSchema>;

/** Machine-readable `code` values of showtime API errors (also MOVIE_NOT_FOUND, ROOM_NOT_FOUND). */
export const ShowtimeErrorCode = {
  SHOWTIME_NOT_FOUND: 'SHOWTIME_NOT_FOUND',
  /** 409: overlaps another non-cancelled showtime in the room; `details.conflicts`. */
  SHOWTIME_OVERLAP: 'SHOWTIME_OVERLAP',
  /** 409: cancel refused, the showtime has started. */
  SHOWTIME_STARTED: 'SHOWTIME_STARTED',
  /** 409: cancel refused, seats are held or sold (there are no refunds). */
  SHOWTIME_HAS_BOOKINGS: 'SHOWTIME_HAS_BOOKINGS',
  /** 422: an ENDED movie cannot get new showtimes. */
  MOVIE_ENDED: 'MOVIE_ENDED',
  /** 422: the admin has not opened the movie for scheduling (create, copy, bulk). */
  MOVIE_LOCKED: 'MOVIE_LOCKED',
  /** 409: a bulk schedule has errors; `details.items` (nothing created). */
  BULK_SCHEDULE_CONFLICTS: 'BULK_SCHEDULE_CONFLICTS',
  /** 422 (UC-M01): the room is INACTIVE or under MAINTENANCE. */
  ROOM_NOT_ACTIVE: 'ROOM_NOT_ACTIVE',
  /** 422 (UC-M01, MC-20): the cinema day is before the movie's release date or after its end date. */
  OUTSIDE_RELEASE_WINDOW: 'OUTSIDE_RELEASE_WINDOW',
  /** 409 (UC-M01 3a): copying the schedule would break a rule; `details.problems`. */
  SCHEDULE_COPY_CONFLICTS: 'SCHEDULE_COPY_CONFLICTS',
  /** UC-M02 5b: the target room lacks a booked seat label, has another type there, or another format. */
  ROOM_INCOMPATIBLE: 'ROOM_INCOMPATIBLE',
} as const;
export type ShowtimeErrorCode = (typeof ShowtimeErrorCode)[keyof typeof ShowtimeErrorCode];

/** One planned copy of a showtime that cannot be created (UC-M01 3a). */
export const scheduleCopyProblemSchema = z.object({
  sourceShowtimeId: z.uuid(),
  date: z.string(),
  startsAt: z.string(),
  roomName: z.string(),
  movieTitle: z.string(),
  /** A ShowtimeErrorCode (SHOWTIME_OVERLAP, ROOM_NOT_ACTIVE, …) or VALIDATION_FAILED (past). */
  code: z.string(),
  conflicts: z.array(showtimeConflictSchema),
  suggestedStartsAt: z.string().nullable(),
});
export type ScheduleCopyProblem = z.infer<typeof scheduleCopyProblemSchema>;

export const scheduleCopyResultSchema = z.object({
  /** Showtimes created (empty for a dry run). */
  created: z.array(z.object({ id: z.uuid(), startsAt: z.string(), roomName: z.string() })),
  /** How many would be created (dry run) or were. */
  plannedCount: z.number().int(),
  problems: z.array(scheduleCopyProblemSchema),
});
export type ScheduleCopyResult = z.infer<typeof scheduleCopyResultSchema>;

// ─── UC-M02 occupancy, additional showtimes, room reassignment ───

/** Occupancy above which a showtime is high demand (UC-M02: > 80 %). */
export const HIGH_DEMAND_OCCUPANCY = 0.8;

export const occupancyItemSchema = adminShowtimeSchema.extend({
  /** soldCount / seatCount, 0–1. */
  occupancyRate: z.number(),
  /** Over HIGH_DEMAND_OCCUPANCY and not started. */
  highDemand: z.boolean(),
  /** For a high-demand showtime: the nearest free start for the same movie in an ACTIVE room. */
  additional: z.object({ roomId: z.uuid(), roomName: z.string(), startsAt: z.string() }).nullable(),
});
export type OccupancyItem = z.infer<typeof occupancyItemSchema>;

export const reassignShowtimeRequestSchema = z.object({ roomId: z.uuid() });
export type ReassignShowtimeRequest = z.infer<typeof reassignShowtimeRequestSchema>;

export const reassignShowtimeResultSchema = z.object({
  showtime: adminShowtimeSchema,
  /** Seats that kept a booking and were mapped to the same label in the new room. */
  remappedSeats: z.number().int(),
  /** Customers told about the change (in-app). */
  notifiedBookings: z.number().int(),
});
export type ReassignShowtimeResult = z.infer<typeof reassignShowtimeResultSchema>;

// ─── Simple scheduling: ads before the film, bulk creation (docs/implementation/simple-scheduling.md) ───

/** Ads/trailers before the film, in minutes, when nothing else is given (and for old showtimes). */
export const DEFAULT_ADS_MINUTES = 15;

/** Ads minutes of a showtime; one stored before the column existed (`null`) reads as the default. */
export const adsMinutesOf = (stored: number | null): number => stored ?? DEFAULT_ADS_MINUTES;

export const BULK_SCHEDULE_LIMITS = {
  daysMax: 14,
  perDayMax: 20,
  roomsMax: 10,
  itemsMax: 300,
  adsMin: 0,
  adsMax: 30,
  cleanupMin: 10,
  cleanupMax: 40,
  /** Two starts in different rooms closer than this crowd the counter and the door. */
  staggerMinutes: 10,
} as const;

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

const bulkTimingFields = {
  movieId: z.uuid({ error: 'Vui lòng chọn phim' }),
  audio: z.enum(ShowtimeAudio),
  adsMinutes: z.number().int().min(BULK_SCHEDULE_LIMITS.adsMin).max(BULK_SCHEDULE_LIMITS.adsMax),
  cleanupMinutes: z
    .number()
    .int()
    .min(BULK_SCHEDULE_LIMITS.cleanupMin)
    .max(BULK_SCHEDULE_LIMITS.cleanupMax),
};

/**
 * `POST …/showtimes/bulk/preview`: the showtimes a form would create, nothing written. Per day,
 * `perDay` starts from `firstStart`, one cycle (ads + film + cleaning, rounded up to 5 minutes)
 * apart, dealt in turn to `roomIds`, each room offset by at least the stagger.
 */
export const bulkSchedulePreviewRequestSchema = z
  .object({
    ...bulkTimingFields,
    roomIds: z
      .array(z.uuid())
      .min(1, { error: 'Chọn ít nhất một phòng' })
      .max(BULK_SCHEDULE_LIMITS.roomsMax),
    fromDate: z.string().refine(isIsoDate, { error: 'Chọn ngày bắt đầu' }),
    toDate: z.string().refine(isIsoDate, { error: 'Chọn ngày kết thúc' }),
    perDay: z.number().int().min(1).max(BULK_SCHEDULE_LIMITS.perDayMax),
    firstStart: z.string().regex(HH_MM, { error: 'Giờ suất đầu dạng HH:mm' }),
  })
  .refine((v) => v.fromDate <= v.toDate, {
    path: ['toDate'],
    error: 'Ngày kết thúc trước ngày bắt đầu',
  });
export type BulkSchedulePreviewRequest = z.infer<typeof bulkSchedulePreviewRequestSchema>;

/** `POST …/showtimes/bulk`: the (possibly edited) preview, created all together or not at all. */
export const bulkScheduleApplyRequestSchema = z.object({
  ...bulkTimingFields,
  items: z
    .array(
      z.object({
        roomId: z.uuid(),
        startsAt: z.string().refine(isIsoInstant, { error: 'Giờ bắt đầu phải là ISO 8601' }),
      }),
    )
    .min(1)
    .max(BULK_SCHEDULE_LIMITS.itemsMax),
});
export type BulkScheduleApplyRequest = z.infer<typeof bulkScheduleApplyRequestSchema>;

/** What is wrong with one planned showtime. Errors block saving; warnings do not. */
export const BulkIssueCode = {
  /** Error: the room is taken (an existing showtime or another planned one). */
  SHOWTIME_OVERLAP: 'SHOWTIME_OVERLAP',
  /** Error: the start is not in the future. */
  PAST: 'PAST',
  /** Error: the room is INACTIVE or under MAINTENANCE. */
  ROOM_NOT_ACTIVE: 'ROOM_NOT_ACTIVE',
  /** Error: the cinema day is outside the movie's release dates. */
  OUTSIDE_RELEASE_WINDOW: 'OUTSIDE_RELEASE_WINDOW',
  /** Warning: another room of the cinema starts less than the stagger before or after. */
  TOO_CLOSE: 'TOO_CLOSE',
  /** Warning: the film ends after the cinema's closing time. */
  AFTER_CLOSING: 'AFTER_CLOSING',
} as const;
export type BulkIssueCode = (typeof BulkIssueCode)[keyof typeof BulkIssueCode];

export const isBulkWarning = (code: BulkIssueCode): boolean =>
  code === BulkIssueCode.TOO_CLOSE || code === BulkIssueCode.AFTER_CLOSING;

export const bulkIssueSchema = z.object({
  code: z.enum(BulkIssueCode),
  /** What it clashes with (OVERLAP) or starts too close to (TOO_CLOSE); `id: null` = planned. */
  with: z.array(
    z.object({
      id: z.uuid().nullable(),
      roomName: z.string(),
      movieTitle: z.string(),
      startsAt: z.string(),
    }),
  ),
});
export type BulkIssue = z.infer<typeof bulkIssueSchema>;

export const bulkPlannedShowtimeSchema = z.object({
  /** Cinema day the start belongs to (a start before 06:00 belongs to the day before). */
  date: z.string(),
  roomId: z.uuid(),
  roomName: z.string(),
  /** Printed on the ticket: the ads start. */
  startsAt: z.string(),
  filmStartsAt: z.string(),
  filmEndsAt: z.string(),
  /** The room is free again from here (film + cleaning). */
  endsAt: z.string(),
  issues: z.array(bulkIssueSchema),
});
export type BulkPlannedShowtime = z.infer<typeof bulkPlannedShowtimeSchema>;

export const bulkSchedulePlanSchema = z.object({
  movie: z.object({ id: z.uuid(), title: z.string(), duration: z.number().int() }),
  /** ads + film + cleaning, rounded up to 5 minutes. */
  cycleMinutes: z.number().int(),
  /** Minutes after 00:00 of the cinema day; over 1440 = after midnight. */
  closingMinutes: z.number().int(),
  items: z.array(bulkPlannedShowtimeSchema),
  errorCount: z.number().int(),
  warningCount: z.number().int(),
});
export type BulkSchedulePlan = z.infer<typeof bulkSchedulePlanSchema>;

export const bulkScheduleResultSchema = z.object({
  created: z.array(z.object({ id: z.uuid(), startsAt: z.string(), roomName: z.string() })),
});
export type BulkScheduleResult = z.infer<typeof bulkScheduleResultSchema>;

/** `GET /manager/schedulable-movies`: open for scheduling and not ENDED, by title. */
export const schedulableMovieSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  /** Minutes. */
  duration: z.number().int(),
  status: z.enum(MovieStatus),
  releaseDate: z.string(),
  endDate: z.string().nullable(),
});
export type SchedulableMovie = z.infer<typeof schedulableMovieSchema>;
