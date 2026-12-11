import { PaymentProvider } from '@ticketify/shared';
import { z } from 'zod';
import { ReviewReason } from '../../modules/payment/seat-settlement';
import { SeatsReleasedCause } from './outbox-events';

/**
 * Shape of each outbox payload, as the writer (`confirmPayment`, `expireBooking`) stores it.
 *
 * A delivery handler parses its payload instead of casting it: the row may have been written by
 * an older build, and a handler must fail loudly (and once, `UnrecoverableError`) rather than
 * email nothing or crash on `undefined`. `confirm-payment.spec.ts` checks the writers against
 * these schemas, so the two cannot drift apart unnoticed.
 */

const uuid = z.uuid();
const seatIds = z.array(uuid);
/**
 * The gateway of the payment, and its transaction id. Added with MoMo (11/2026): events written
 * before that carry neither and are VNPay events, whose number is `vnpTransactionNo`.
 */
const provider = z.enum(PaymentProvider).default(PaymentProvider.VNPAY);
const providerTransactionId = z.string().nullable().optional();

export const seatsReleasedPayloadSchema = z.object({
  bookingId: uuid,
  showtimeId: uuid,
  seatIds: seatIds.min(1),
  cause: z.enum([SeatsReleasedCause.BOOKING_EXPIRED, SeatsReleasedCause.BOOKING_NEEDS_REVIEW]),
});
export type SeatsReleasedPayload = z.infer<typeof seatsReleasedPayloadSchema>;

export const bookingConfirmedPayloadSchema = z.object({
  bookingId: uuid,
  bookingCode: z.string().min(1),
  userId: uuid,
  showtimeId: uuid,
  paymentId: uuid,
  seatIds: seatIds.min(1),
  ticketIds: seatIds.min(1),
  /** The booking had EXPIRED and took its seats back (branch B). */
  reclaimed: z.boolean(),
});
export type BookingConfirmedPayload = z.infer<typeof bookingConfirmedPayloadSchema>;

export const bookingNeedsReviewPayloadSchema = z.object({
  bookingId: uuid,
  bookingCode: z.string().min(1),
  userId: uuid,
  showtimeId: uuid,
  paymentId: uuid,
  amount: z.number().int(),
  provider,
  /** VNPay's transaction number; always null for another gateway. */
  vnpTransactionNo: z.string().nullable(),
  providerTransactionId,
  reason: z.enum(Object.values(ReviewReason)),
  /** The seats behind `reason`; empty when the showtime itself is the problem. */
  seatIds,
  /** Seats of this booking that went back to AVAILABLE (often none). */
  releasedSeatIds: seatIds,
});
export type BookingNeedsReviewPayload = z.infer<typeof bookingNeedsReviewPayloadSchema>;

/** What happened to the booking; the notification text follows it. */
export const BookingChange = {
  ROOM_CHANGED: 'ROOM_CHANGED',
  REFUNDED: 'REFUNDED',
  EXCHANGED: 'EXCHANGED',
} as const;
export type BookingChange = (typeof BookingChange)[keyof typeof BookingChange];

export const bookingChangedPayloadSchema = z.object({
  bookingId: uuid,
  bookingCode: z.string().min(1),
  userId: uuid,
  showtimeId: uuid,
  change: z.enum(Object.values(BookingChange)),
  /** ROOM_CHANGED: the room's name before. EXCHANGED: the new booking's code. */
  previous: z.string().optional(),
  /** REFUNDED: amount refunded and how. */
  amount: z.number().int().optional(),
  method: z.string().optional(),
});
export type BookingChangedPayload = z.infer<typeof bookingChangedPayloadSchema>;

export const paymentRefundRequiredPayloadSchema = z.object({
  paymentId: uuid,
  txnRef: z.string().min(1),
  bookingId: uuid,
  bookingCode: z.string().min(1),
  userId: uuid,
  amount: z.number().int(),
  provider,
  /** VNPay's transaction number; always null for another gateway. */
  vnpTransactionNo: z.string().nullable(),
  providerTransactionId,
  /** The payment that actually paid the booking and keeps it confirmed. */
  paidPaymentId: uuid,
});
export type PaymentRefundRequiredPayload = z.infer<typeof paymentRefundRequiredPayloadSchema>;
