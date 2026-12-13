import { z } from 'zod';
import { managerDiscountSchema } from './cinema-ops.js';
import { Audience, PaymentProvider, type Role } from '../enums.js';
import { Permission, rolesWith } from './admin-users.js';
import { bookingSchema } from './booking.js';
import { adminShowtimeSchema } from './showtime.js';
import { myTicketSchema } from './ticket.js';

/** Counter staff area (`/staff/*`, UC-S01–S06, docs/product/staff.md). */

/** Every role that has a screen in the staff area: it sells, checks tickets or reports seats. */
export const STAFF_AREA_ROLES: readonly Role[] = [
  ...new Set(
    [Permission.POS_SELL, Permission.CHECK_IN, Permission.SEAT_INCIDENT].flatMap(rolesWith),
  ),
];

/**
 * `GET /staff/scope`: where the member of staff works. A POS_STAFF works in every room of the
 * cinema they are assigned to (`cinema_staff`); a TICKET_CHECKER in the rooms picked for them.
 */
export const staffScopeSchema = z.object({
  /** `true` for roles without a room scope (ADMIN, the legacy STAFF): every room. */
  allRooms: z.boolean(),
  /** `cinemaId`: the cinema the room belongs to (the counter sells snacks from its stock). */
  rooms: z.array(z.object({ id: z.uuid(), name: z.string(), cinemaId: z.uuid() })),
  /** The cinemas of those rooms. */
  cinemas: z.array(z.object({ id: z.uuid(), name: z.string() })),
});
export type StaffScope = z.infer<typeof staffScopeSchema>;

// ─── Point of sale (UC-S01) ───

export const POS_LIMITS = {
  /** Seats per counter booking (online: BOOKING_LIMITS.seatsMax). */
  seatsMax: 10,
  /** Reason for selling around a single empty seat. */
  overrideReasonMax: 200,
  phoneMax: 20,
} as const;

/**
 * UC-S04 (dropped 12/2026): percent off the seat price by audience. The counter no longer sells
 * at these prices; kept only so exchanging a ticket sold before keeps its discount (UC-M05).
 */
export const AUDIENCE_DISCOUNT_PERCENT: Readonly<Record<Audience, number>> = {
  [Audience.ADULT]: 0,
  [Audience.STUDENT]: 20,
  [Audience.CHILD_SENIOR]: 30,
};

/** VND off one seat for this audience, rounded down to a whole 1 000 đ (never more than the price). */
export const audienceDiscount = (price: number, audience: Audience): number =>
  Math.min(price, Math.floor((price * AUDIENCE_DISCOUNT_PERCENT[audience]) / 100 / 1000) * 1000);

/** One seat of a row, as the orphan-seat rule sees it. */
export interface RowSeat {
  id: string;
  row: string;
  number: number;
  /** Nobody holds it and it is on sale (AVAILABLE, or HELD past its hold). */
  free: boolean;
}

/**
 * Seats a sale would leave alone: free seats with no free neighbour in their row (a missing seat
 * or the row's end counts as a wall), next to at least one seat of `selected`. A single empty seat
 * that was already alone before the sale is not the sale's fault and is not reported.
 */
export function orphanSeats(seats: readonly RowSeat[], selected: readonly string[]): RowSeat[] {
  const chosen = new Set(selected);
  const at = new Map(seats.map((seat) => [`${seat.row}:${seat.number}`, seat]));
  const neighbours = (seat: RowSeat) =>
    [seat.number - 1, seat.number + 1].map((n) => at.get(`${seat.row}:${n}`));
  const freeAfter = (seat: RowSeat | undefined) =>
    seat !== undefined && seat.free && !chosen.has(seat.id);
  return seats.filter(
    (seat) =>
      freeAfter(seat) &&
      neighbours(seat).every((n) => !freeAfter(n)) &&
      neighbours(seat).some((n) => n !== undefined && chosen.has(n.id)),
  );
}

/** `POST /staff/pos/bookings`: hold seats (and combos) for a customer at the counter. */
export const posHoldRequestSchema = z.object({
  showtimeId: z.uuid(),
  seatIds: z.array(z.uuid()).min(1).max(POS_LIMITS.seatsMax),
  comboItems: z.array(z.object({ comboId: z.uuid(), quantity: z.number().int() })).optional(),
  customerPhone: z.string().max(POS_LIMITS.phoneMax).optional(),
});
export type PosHoldRequest = z.infer<typeof posHoldRequestSchema>;

/** Counter payment methods. */
export const PosPaymentMethod = {
  CASH: PaymentProvider.CASH,
  CARD_POS: PaymentProvider.CARD_POS,
} as const;
export type PosPaymentMethod = (typeof PosPaymentMethod)[keyof typeof PosPaymentMethod];

/** `POST /staff/pos/bookings/:id/checkout`: how the customer paid. Every seat at its price. */
export const posCheckoutRequestSchema = z.object({
  method: z.enum(PosPaymentMethod),
  /** CASH only: what the customer handed over, at least the total. */
  cashReceived: z.number().int().optional(),
  /** Selling next to a single empty seat (S8) needs a reason, recorded in the audit log. */
  orphanOverrideReason: z.string().max(POS_LIMITS.overrideReasonMax).optional(),
  /** UC-M06: a special discount approved by the cinema's manager (email + PIN), audited. */
  managerDiscount: managerDiscountSchema.optional(),
});
export type PosCheckoutRequest = z.infer<typeof posCheckoutRequestSchema>;

/** `200` body of the checkout: the confirmed booking and the change to hand back. */
export const posCheckoutResultSchema = z.object({
  booking: bookingSchema,
  method: z.enum(PosPaymentMethod),
  cashReceived: z.number().int().nullable(),
  change: z.number().int().nullable(),
});
export type PosCheckoutResult = z.infer<typeof posCheckoutResultSchema>;

/** Machine-readable `code` values of staff API errors. */
export const StaffErrorCode = {
  /** 422: CASH without `cashReceived`, or less than the total (`details.total`). */
  CASH_NOT_ENOUGH: 'CASH_NOT_ENOUGH',
  /** 422: the sale leaves single empty seats (`details.seatLabels`) and no override reason. */
  ORPHAN_SEAT: 'ORPHAN_SEAT',
  /** 404: no counter booking of this member of staff with this id. */
  POS_BOOKING_NOT_FOUND: 'POS_BOOKING_NOT_FOUND',
  /** 404: no booking with this id in the staff's rooms, or it is not CONFIRMED (print). */
  BOOKING_NOT_PRINTABLE: 'BOOKING_NOT_PRINTABLE',
  /** 409 (UC-S06): some seats are HELD or SOLD; `details.seatLabels`. Nothing was blocked. */
  SEAT_NOT_BLOCKABLE: 'SEAT_NOT_BLOCKABLE',
  /** 404: no open incident with this id in the staff's rooms. */
  SEAT_INCIDENT_NOT_FOUND: 'SEAT_INCIDENT_NOT_FOUND',
  /** 409: the booking can no longer be paid (expired, or its seats were lost). */
  POS_BOOKING_NOT_PAYABLE: 'POS_BOOKING_NOT_PAYABLE',
  /** 422 (UC-M06): the manager's special discount is larger than the amount to pay. */
  DISCOUNT_TOO_LARGE: 'DISCOUNT_TOO_LARGE',
} as const;
export type StaffErrorCode = (typeof StaffErrorCode)[keyof typeof StaffErrorCode];

// ─── Showtimes at the counter (UC-S01) ───

/**
 * The good seats of a room: the middle half of its rows and the middle half of its columns, by
 * 0-based grid position (`rowIndex(row)`, `number − 1`). `StaffService.showtimes` counts the free
 * ones in SQL from `goodSeatBounds`, so both read this one definition.
 */
export const GOOD_SEAT_ZONE = { from: 0.25, to: 0.75 } as const;

/** First and last-plus-one grid index of the zone along a side of `size` cells. */
export const goodSeatBounds = (size: number): { from: number; to: number } => ({
  from: Math.floor(size * GOOD_SEAT_ZONE.from),
  to: Math.ceil(size * GOOD_SEAT_ZONE.to),
});

export const isGoodSeat = (
  rowIndex: number,
  colIndex: number,
  room: { rows: number; cols: number },
): boolean => {
  const rows = goodSeatBounds(room.rows);
  const cols = goodSeatBounds(room.cols);
  return rowIndex >= rows.from && rowIndex < rows.to && colIndex >= cols.from && colIndex < cols.to;
};

/** `MANY`: half the good seats or more are free; `FEW`: under a fifth; `SOME` in between. */
export type GoodSeatTier = 'MANY' | 'SOME' | 'FEW';
export const goodSeatTier = (left: number, total: number): GoodSeatTier =>
  total === 0 || left * 5 < total ? 'FEW' : left * 2 >= total ? 'MANY' : 'SOME';

/** `GET /staff/showtimes`: a showtime with what the counter needs to offer it to a customer. */
export const staffShowtimeSchema = adminShowtimeSchema.extend({
  /** Seats on sale now (AVAILABLE): not sold, not held, not BLOCKED by a seat incident. */
  seatsLeft: z.number().int(),
  /** Good seats (GOOD_SEAT_ZONE) of the showtime, and how many of them are still on sale. */
  goodSeatCount: z.number().int(),
  goodSeatsLeft: z.number().int(),
});
export type StaffShowtime = z.infer<typeof staffShowtimeSchema>;

// ─── Snacks without a ticket (UC-S02) ───

/** `POST /staff/pos/concessions`: combos sold on their own, paid on the spot. */
export const concessionRequestSchema = z.object({
  /** The cinema whose stock the snacks come from; the staff must work in one of its rooms. */
  cinemaId: z.uuid(),
  items: z
    .array(z.object({ comboId: z.uuid(), quantity: z.number().int().min(1).max(20) }))
    .min(1)
    .max(10),
  method: z.enum(PosPaymentMethod),
  /** CASH only: at least the total. */
  cashReceived: z.number().int().optional(),
});
export type ConcessionRequest = z.infer<typeof concessionRequestSchema>;

/** A counter snack order, as printed on its receipt. */
export const concessionOrderSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  items: z.array(
    z.object({
      comboId: z.uuid(),
      name: z.string(),
      unitPrice: z.number().int(),
      quantity: z.number().int(),
      amount: z.number().int(),
    }),
  ),
  total: z.number().int(),
  method: z.enum(PosPaymentMethod),
  cashReceived: z.number().int().nullable(),
  change: z.number().int().nullable(),
  cashierName: z.string(),
  createdAt: z.string(),
});
export type ConcessionOrder = z.infer<typeof concessionOrderSchema>;

// ─── Look-up and printing (UC-S03) ───

/** `GET /staff/lookup?q=`: a booking code, or a customer phone (account or counter). */
export const STAFF_LOOKUP_LIMIT = 20;

/** A booking found at the desk. The phone is masked by the API (`maskPhone`), never sent whole. */
export const staffLookupHitSchema = bookingSchema.extend({ customerPhone: z.string().nullable() });
export type StaffLookupHit = z.infer<typeof staffLookupHitSchema>;

/** `GET /staff/bookings/:id/print`: everything a paper ticket and its receipt show. */
export const ticketPrintSchema = z.object({
  booking: bookingSchema,
  tickets: z.array(myTicketSchema),
  /** How the booking was paid: an online gateway or the counter. */
  paidWith: z.enum(PaymentProvider).nullable(),
  cashierName: z.string(),
  printedAt: z.string(),
});
export type TicketPrint = z.infer<typeof ticketPrintSchema>;

// ─── Broken seats (UC-S06) ───

/**
 * `POST /staff/incidents`: take seats out of sale with a reason. With `showtimeId` only for that
 * showtime; without, for the whole room: every showtime not yet over, and the ones created while
 * the incident stays open. All the seats or none: a HELD or SOLD seat refuses the lot (409).
 */
export const seatIncidentRequestSchema = z.object({
  roomId: z.uuid(),
  seatIds: z.array(z.uuid()).min(1).max(50),
  showtimeId: z.uuid().optional(),
  reason: z.string().trim().min(1).max(500),
});
export type SeatIncidentRequest = z.infer<typeof seatIncidentRequestSchema>;

/** An open incident, as listed at the door. */
export const seatIncidentSchema = z.object({
  id: z.uuid(),
  roomId: z.uuid(),
  roomName: z.string(),
  seatId: z.uuid(),
  seatLabel: z.string(),
  /** Null: the whole room. */
  showtimeId: z.uuid().nullable(),
  showtimeStartsAt: z.string().nullable(),
  movieTitle: z.string().nullable(),
  reason: z.string(),
  openedByName: z.string(),
  createdAt: z.string(),
});
export type SeatIncident = z.infer<typeof seatIncidentSchema>;
