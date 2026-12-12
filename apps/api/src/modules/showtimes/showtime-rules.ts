import {
  PublicSeatStatus,
  ShowtimeErrorCode,
  ShowtimeSeatStatus,
  ShowtimeStatus,
} from '@ticketify/shared';
import { validationFailed } from '../../common/errors/api-error';

const MINUTE_MS = 60_000;

/**
 * `startsAt` + ads + film + cleaning. The room is free again from `endsAt` (half-open range).
 * `startsAt` is what the ticket shows: the ads start.
 */
export function showtimeEndsAt(
  startsAt: Date,
  durationMinutes: number,
  cleanupMinutes: number,
  adsMinutes = 0,
): Date {
  return new Date(startsAt.getTime() + (adsMinutes + durationMinutes + cleanupMinutes) * MINUTE_MS);
}

const ceil5 = (minutes: number) => Math.ceil(minutes / 5) * 5;
const floor5 = (minutes: number) => Math.floor(minutes / 5) * 5;

/** One planned start of a bulk schedule: minutes after 00:00 of its day, and the room's index. */
export interface PlannedStart {
  date: string;
  roomIndex: number;
  minuteOfDay: number;
}

/**
 * The starts of a bulk schedule (docs/implementation/simple-scheduling.md). One cycle = ads +
 * film + cleaning, rounded up to 5 minutes. Per day, `perDay` showtimes are dealt in turn to the
 * rooms: showtime i goes to room i mod k, as that room's (i div k)-th, so each room runs back to
 * back one cycle apart, and room j starts `j × offset` after the first, where
 * offset = max(stagger, cycle / k rounded down to 5): the rooms' starts spread evenly over a cycle
 * and never fall closer than the stagger while k × stagger ≤ cycle. Every start is on 5 minutes.
 */
export function planBulkStarts(input: {
  dates: readonly string[];
  /** `HH:mm`. */
  firstStart: string;
  perDay: number;
  roomCount: number;
  cycleMinutes: number;
  staggerMinutes: number;
}): PlannedStart[] {
  const [hour, minute] = input.firstStart.split(':').map(Number);
  const first = ceil5(hour! * 60 + minute!);
  const cycle = ceil5(input.cycleMinutes);
  const k = input.roomCount;
  const offset = Math.max(input.staggerMinutes, floor5(cycle / k));
  return input.dates.flatMap((date) =>
    Array.from({ length: input.perDay }, (_, i) => ({
      date,
      roomIndex: i % k,
      minuteOfDay: first + Math.floor(i / k) * cycle + (i % k) * offset,
    })),
  );
}

/** Calendar days from `from` to `to`, both included (`YYYY-MM-DD`). */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (
    let at = Date.parse(`${from}T00:00:00Z`);
    at <= Date.parse(`${to}T00:00:00Z`);
    at += 86_400_000
  ) {
    days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
}

/**
 * A showtime must start after "now". This is a limit on the value of `startsAt` (CONTRIBUTING.md,
 * error codes), so it is `400 VALIDATION_FAILED`; it lives here because the DTO has no clock.
 */
export function assertStartsInFuture(startsAt: Date, now: Date): void {
  if (startsAt.getTime() > now.getTime()) return;
  throw validationFailed([
    { field: 'startsAt', messages: [`startsAt must be after ${now.toISOString()}`] },
  ]);
}

export interface SeatState {
  /**
   * The seat's ShowtimeSeat row, or `null` when it has none: only seats switched on when the
   * showtime was created get one, so the others are not sold for this showtime.
   */
  showtimeSeat: { status: ShowtimeSeatStatus; heldUntil: Date | null } | null;
  /** `Seat.isActive` now: a switched-off seat is never offered. */
  isActive: boolean;
}

/**
 * Status shown to customers, with lazy expiry (PLAN §4): a HELD seat whose `heldUntil` has
 * passed is AVAILABLE even before any job releases it. Read-only, nothing is written.
 *
 * No ShowtimeSeat row → UNAVAILABLE. A seat switched off after the showtime was created is
 * UNAVAILABLE too; the layout is frozen while a showtime is upcoming, so that can only happen
 * once the showtime has ended. A seat BLOCKED by staff (UC-S06) is UNAVAILABLE to customers.
 */
export function publicSeatStatus(seat: SeatState, now: Date): PublicSeatStatus {
  const row = seat.showtimeSeat;
  if (row === null || !seat.isActive || row.status === ShowtimeSeatStatus.BLOCKED) {
    return PublicSeatStatus.UNAVAILABLE;
  }
  if (
    row.status === ShowtimeSeatStatus.HELD &&
    row.heldUntil !== null &&
    row.heldUntil.getTime() <= now.getTime()
  ) {
    return PublicSeatStatus.AVAILABLE;
  }
  return row.status;
}

export type CancelDecision =
  | { action: 'cancel' }
  /** Already cancelled: cancelling again succeeds and changes nothing. */
  | { action: 'none' }
  | {
      action: 'reject';
      code:
        typeof ShowtimeErrorCode.SHOWTIME_STARTED | typeof ShowtimeErrorCode.SHOWTIME_HAS_BOOKINGS;
    };

/**
 * Whether `POST /admin/showtimes/:id/cancel` may cancel. There are no refunds, so any HELD or
 * SOLD seat blocks it, including a HELD seat whose hold has expired: a late payment notification
 * may still confirm it (PLAN §5, step 2).
 */
export function cancelDecision(
  showtime: { status: ShowtimeStatus; startsAt: Date },
  seats: { held: number; sold: number },
  now: Date,
): CancelDecision {
  if (showtime.status === ShowtimeStatus.CANCELLED) return { action: 'none' };
  if (showtime.startsAt.getTime() <= now.getTime()) {
    return { action: 'reject', code: ShowtimeErrorCode.SHOWTIME_STARTED };
  }
  if (seats.held + seats.sold > 0) {
    return { action: 'reject', code: ShowtimeErrorCode.SHOWTIME_HAS_BOOKINGS };
  }
  return { action: 'cancel' };
}

/** A time range a room is taken, `[start, end)`. */
export interface BusyRange {
  start: Date;
  end: Date;
}

const GRID_MS = 5 * MINUTE_MS;
const floorToGrid = (ms: number) => Math.floor(ms / GRID_MS) * GRID_MS;
const ceilToGrid = (ms: number) => Math.ceil(ms / GRID_MS) * GRID_MS;

/**
 * UC-M01 5a: the start nearest to `desired` at which a showtime of `lengthMs` (film + cleaning)
 * fits between the busy ranges of the room, on a 5-minute grid, with the start within
 * `[earliest, latest]` (in the future, on the same cinema day). Candidates are `desired` itself,
 * right after each busy range and right before each one; the closest free one wins, a later one
 * on a tie. `null` when the day has no room for it.
 */
export function nearestFreeSlot(
  busy: readonly BusyRange[],
  desired: Date,
  lengthMs: number,
  bounds: { earliest: Date; latest: Date },
): Date | null {
  const free = (start: number) =>
    start >= bounds.earliest.getTime() &&
    start <= bounds.latest.getTime() &&
    busy.every(
      (range) => start + lengthMs <= range.start.getTime() || start >= range.end.getTime(),
    );
  const candidates = [
    desired.getTime(),
    ceilToGrid(bounds.earliest.getTime()),
    ...busy.map((range) => ceilToGrid(range.end.getTime())),
    ...busy.map((range) => floorToGrid(range.start.getTime() - lengthMs)),
  ].filter(free);
  if (candidates.length === 0) return null;
  const target = desired.getTime();
  const best = candidates.reduce((a, b) => {
    const da = Math.abs(a - target);
    const db = Math.abs(b - target);
    return db < da || (db === da && b > a) ? b : a;
  });
  return new Date(best);
}
