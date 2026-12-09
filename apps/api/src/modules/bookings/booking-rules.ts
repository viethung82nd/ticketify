import { randomInt } from 'node:crypto';
import {
  BookingErrorCode,
  BookingStatus,
  SalesChannel,
  ShowtimeSeatStatus,
  ShowtimeStatus,
  onlineSalesCloseAt,
} from '@ticketify/shared';

const SECOND_MS = 1_000;

/** `expiresAt` (countdown, last moment to pay) and `holdUntil` (seats stay HELD until then). */
export function holdDeadlines(
  now: Date,
  holdTtlSeconds: number,
  paymentGraceSeconds: number,
): { expiresAt: Date; holdUntil: Date } {
  const expiresAt = new Date(now.getTime() + holdTtlSeconds * SECOND_MS);
  const holdUntil = new Date(expiresAt.getTime() + paymentGraceSeconds * SECOND_MS);
  return { expiresAt, holdUntil };
}

export type ShowtimeRefusal =
  | typeof BookingErrorCode.SHOWTIME_CANCELLED
  | typeof BookingErrorCode.SHOWTIME_STARTED
  | typeof BookingErrorCode.ONLINE_SALES_CLOSED;

/**
 * Why seats of this showtime cannot be held now through `channel`, or `null` when they can. The
 * web stops selling `onlineSalesCutoffMinutes` before the start; the counter (POS, KIOSK) sells
 * until the start.
 */
export function showtimeRefusal(
  showtime: { status: ShowtimeStatus; startsAt: Date },
  now: Date,
  channel: SalesChannel = SalesChannel.WEB,
): ShowtimeRefusal | null {
  if (showtime.status === ShowtimeStatus.CANCELLED) return BookingErrorCode.SHOWTIME_CANCELLED;
  if (showtime.startsAt.getTime() <= now.getTime()) return BookingErrorCode.SHOWTIME_STARTED;
  if (
    channel === SalesChannel.WEB &&
    onlineSalesCloseAt(showtime.startsAt).getTime() <= now.getTime()
  ) {
    return BookingErrorCode.ONLINE_SALES_CLOSED;
  }
  return null;
}

export interface LockedSeatRow {
  seatId: string;
  status: ShowtimeSeatStatus;
  heldUntil: Date | null;
}

/**
 * Seats that cannot be held: SOLD, BLOCKED (UC-S06), or HELD by a hold that has not expired. A HELD seat whose
 * `heldUntil <= now` counts as free (lazy expiry, PLAN §4): no job has to release it first.
 */
export function unavailableSeatIds(rows: readonly LockedSeatRow[], now: Date): string[] {
  return rows
    .filter(
      (row) =>
        row.status === ShowtimeSeatStatus.SOLD ||
        row.status === ShowtimeSeatStatus.BLOCKED ||
        (row.status === ShowtimeSeatStatus.HELD &&
          (row.heldUntil === null || row.heldUntil.getTime() > now.getTime())),
    )
    .map((row) => row.seatId);
}

/** Requested ids without a ShowtimeSeat row for the showtime, in request order. */
export function missingSeatIds(requested: readonly string[], found: readonly string[]): string[] {
  const present = new Set(found);
  return requested.filter((id) => !present.has(id));
}

export interface CoupleSeat {
  id: string;
  coupleGroup: number;
}

/**
 * Couple seats are sold as a pair: every seat sharing a `coupleGroup` with a requested couple
 * seat must be requested too. `coupleSeats` = all couple seats of the room in the groups the
 * request touches. Returns the partners that are missing (sorted); other seats are free to pick.
 */
export function missingCouplePartners(
  requested: readonly string[],
  coupleSeats: readonly CoupleSeat[],
): string[] {
  const wanted = new Set(requested);
  const touched = new Set(
    coupleSeats.filter((seat) => wanted.has(seat.id)).map((seat) => seat.coupleGroup),
  );
  return coupleSeats
    .filter((seat) => touched.has(seat.coupleGroup) && !wanted.has(seat.id))
    .map((seat) => seat.id)
    .sort();
}

export interface BookingTotals {
  /** Seats + combos. */
  subtotal: number;
  discount: number;
  total: number;
}

/**
 * Money of a booking (VND). Seat prices are the showtime's locked prices, combo lines the
 * snapshot unit price × quantity. `discount` stays 0 until vouchers (phase 5).
 */
export function bookingTotals(
  seatPrices: readonly number[],
  comboLines: readonly { unitPrice: number; quantity: number }[],
  discount = 0,
): BookingTotals {
  const seats = seatPrices.reduce((sum, price) => sum + price, 0);
  const combos = comboLines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
  const subtotal = seats + combos;
  return { subtotal, discount, total: subtotal - discount };
}

/** No 0/O or 1/I: the code is read out at the counter. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 10;

/** Random booking code, e.g. `K7PX3MQ9TA` (32^10 ≈ 10^15 values; `bookings.code` is unique). */
export function bookingCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/**
 * The booking is over although still stored PENDING: holdUntil has passed and the expiry job (or
 * the sweep) has not marked it yet. Clients get this as `expired`; `status` is left as stored.
 */
export function isHoldExpired(
  booking: { status: BookingStatus; holdUntil: Date },
  now: Date,
): boolean {
  return booking.status === BookingStatus.PENDING && booking.holdUntil.getTime() <= now.getTime();
}
