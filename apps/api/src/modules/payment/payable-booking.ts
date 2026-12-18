import { HttpStatus } from '@nestjs/common';
import { BookingStatus, PaymentErrorCode } from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import type { Prisma } from '../../generated/prisma/client';
import { customerSees } from '../cinemas/shown-cinema';

type Tx = Prisma.TransactionClient;

/** The API errors of payment creation, shared by every gateway (same codes, same statuses). */
export const PaymentErrors = {
  bookingNotFound: () =>
    apiException(HttpStatus.NOT_FOUND, PaymentErrorCode.BOOKING_NOT_FOUND, 'Booking not found'),
  notPayable: (message = 'Only a booking waiting for payment can be paid') =>
    apiException(HttpStatus.CONFLICT, PaymentErrorCode.BOOKING_NOT_PAYABLE, message),
  bookingExpired: () =>
    apiException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      PaymentErrorCode.BOOKING_EXPIRED,
      'The time to pay for this booking is over',
    ),
  alreadyPaid: () =>
    apiException(
      HttpStatus.CONFLICT,
      PaymentErrorCode.BOOKING_ALREADY_PAID,
      'This booking has already been paid',
    ),
  notConfigured: () =>
    apiException(
      HttpStatus.SERVICE_UNAVAILABLE,
      PaymentErrorCode.PAYMENT_NOT_CONFIGURED,
      'Online payment is not available right now',
    ),
} as const;

interface PayableBookingRow {
  code: string;
  cinema_is_demo: boolean;
  status: BookingStatus;
  total: number;
  expires_at: Date;
}

export interface PayableBooking {
  code: string;
  /** The amount to pay: the booking total as stored (VND, whole dong). */
  total: number;
  expiresAt: Date;
}

export interface PayableBookingInput {
  userId: string;
  bookingId: string;
  now: Date;
  /** DEMO_MODE: without it a booking at a demo cinema is "not found" (shown-cinema.ts). */
  demoMode: boolean;
}

/**
 * The user's booking, locked, if it can be paid now: it exists and is theirs (another user's is
 * "not found", never 403), it is PENDING, `expiresAt` has not passed, no payment of it succeeded,
 * and its total is a positive whole number of dong. Throws the matching API error otherwise. The
 * amount always comes from the database, never from the request.
 *
 * The row is locked FOR NO KEY UPDATE: attempts of the same booking run one after the other, so
 * two clicks cannot both open a transfer; it still does not block a foreign-key check (FOR KEY
 * SHARE). It conflicts with FOR UPDATE, so `BookingService.cancel` and `expireBooking` never run
 * at the same time as a payment creation.
 */
export async function lockPayableBooking(
  tx: Tx,
  input: PayableBookingInput,
): Promise<PayableBooking> {
  const { userId, bookingId, now } = input;
  const [booking] = await tx.$queryRaw<PayableBookingRow[]>`
    SELECT b.code, b.status::text AS status, b.total, b.expires_at, c.is_demo AS cinema_is_demo
    FROM bookings b
    JOIN showtimes s ON s.id = b.showtime_id
    JOIN rooms r ON r.id = s.room_id
    JOIN cinemas c ON c.id = r.cinema_id
    WHERE b.id = ${bookingId}::uuid AND b.user_id = ${userId}::uuid
    FOR NO KEY UPDATE OF b`;
  if (!booking || !customerSees({ isDemo: booking.cinema_is_demo }, input.demoMode)) {
    throw PaymentErrors.bookingNotFound();
  }

  if (booking.status !== BookingStatus.PENDING) throw PaymentErrors.notPayable();
  if (now >= booking.expires_at) {
    throw PaymentErrors.bookingExpired();
  }
  const [paid] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM payments
    WHERE booking_id = ${bookingId}::uuid AND status = 'SUCCESS'
    LIMIT 1`;
  if (paid) throw PaymentErrors.alreadyPaid();

  const amount = booking.total;
  if (!Number.isInteger(amount) || amount <= 0) {
    throw PaymentErrors.notPayable('This booking has nothing to pay online');
  }
  return { code: booking.code, total: amount, expiresAt: booking.expires_at };
}
