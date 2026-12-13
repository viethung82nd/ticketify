import { BookingStatus } from '@ticketify/shared';
import type { Prisma } from '../../generated/prisma/client';
import {
  OutboxEventType,
  SeatsReleasedCause,
  writeOutboxEvent,
} from '../../infra/outbox/outbox-events';
import { releaseStock } from '../combos/combo-stock';
import { releaseVoucherUse } from '../vouchers/voucher-usages';

type Tx = Prisma.TransactionClient;

/** What `expireBooking` did. Every outcome but `expired` leaves the database untouched. */
export type ExpireOutcome =
  /** Another transaction holds the booking row (the other of job/sweep): it decides. */
  | { outcome: 'skipped' }
  /** Unknown booking, or no longer PENDING (already expired, confirmed...): nothing to do. */
  | { outcome: 'noop' }
  /** `now < holdUntil`: too soon. The caller tries again at `holdUntil`. */
  | { outcome: 'early'; holdUntil: Date }
  /**
   * Booking EXPIRED; `releasedSeatIds` (sorted) are the seats of its own that went back to
   * AVAILABLE — empty when other bookings had already taken them all (lazy expiry).
   * `expiredPaymentIds` are the attempts that were still PENDING and are now EXPIRED.
   */
  | {
      outcome: 'expired';
      showtimeId: string;
      releasedSeatIds: string[];
      expiredPaymentIds: string[];
    };

export type ExpireOutcomeKind = ExpireOutcome['outcome'];

interface BookingRow {
  status: BookingStatus;
  hold_until: Date;
  showtime_id: string;
}

interface PendingPaymentRow {
  id: string;
}

/**
 * Expires one booking (PLAN §4 "Luồng hết hạn"), shared by the `expire-booking` job and the
 * per-minute sweep. Runs inside the caller's transaction, one booking per transaction.
 *
 * Takes the transaction as a parameter so the caller owns its limits (`lock_timeout`).
 *
 * Locks, in this order (PLAN §4: Payment → Booking → ShowtimeSeat):
 * 1. the booking's PENDING payments `FOR UPDATE` — the payment webhook takes the payment row first too, so
 *    the two never wait on each other in a cycle; the worker's `lock_timeout` bounds the wait;
 * 2. the booking row `FOR UPDATE SKIP LOCKED` — never waits: whoever got it first does the work;
 * 3. the booking's own HELD seats `FOR UPDATE ORDER BY seat_id`;
 * then its own `voucher_usages` row is updated (RESERVED → RELEASED), never the voucher row.
 * A hold never waits on a lock (NOWAIT) and a showtime cancel never locks `bookings`, so no flow
 * can wait on this one in a cycle.
 *
 * Seats that went back are announced through the outbox (`seats.released`), written here so it
 * commits with them: a row that exists is a change that happened.
 */
export async function expireBooking(tx: Tx, bookingId: string, now: Date): Promise<ExpireOutcome> {
  // 1. The booking's unfinished payment attempts, locked before the booking row: PLAN §4 fixes the
  //    order Payment → Booking → Seats for every flow, and the payment webhook follows it as well. Locked even
  //    when the booking turns out not to need expiring — the order cannot depend on what is read.
  const payments = await tx.$queryRaw<PendingPaymentRow[]>`
    SELECT id FROM payments
    WHERE booking_id = ${bookingId}::uuid AND status = 'PENDING'
    ORDER BY created_at, id
    FOR UPDATE`;

  // 2. Lock the booking. No row: either it does not exist or another transaction has it.
  const [booking] = await tx.$queryRaw<BookingRow[]>`
    SELECT status::text AS status, hold_until, showtime_id FROM bookings
    WHERE id = ${bookingId}::uuid
    FOR UPDATE SKIP LOCKED`;
  if (!booking) {
    const [exists] = await tx.$queryRaw<{ found: number }[]>`
      SELECT 1 AS found FROM bookings WHERE id = ${bookingId}::uuid`;
    return exists ? { outcome: 'skipped' } : { outcome: 'noop' };
  }

  // 3. Idempotent: a second run, or a booking paid in the meantime.
  if (booking.status !== BookingStatus.PENDING) return { outcome: 'noop' };

  // 4. Too soon (job ran early, clock skew): change nothing, the caller retries at holdUntil.
  if (now.getTime() < booking.hold_until.getTime()) {
    return { outcome: 'early', holdUntil: booking.hold_until };
  }

  // 5. The booking is over.
  await tx.$executeRaw`
    UPDATE bookings SET status = 'EXPIRED', updated_at = ${now}
    WHERE id = ${bookingId}::uuid`;

  // 6. Its unfinished attempts are over too (PLAN §4). EXPIRED is not a final payment status: an
  //    transfer arriving later still records its result, because
  //    money that arrives late must be accounted for (PLAN §5 step 4).
  if (payments.length > 0) {
    const expired = await tx.$executeRaw`
      UPDATE payments SET status = 'EXPIRED', updated_at = ${now}
      WHERE booking_id = ${bookingId}::uuid AND status = 'PENDING'`;
    if (expired !== payments.length) {
      throw new Error(
        `Booking ${bookingId}: expired ${expired} of ${payments.length} locked PENDING payments`,
      );
    }
  }

  // 7. Lock its seats in seat_id order, like every other flow that locks seats.
  await tx.$queryRaw`
    SELECT seat_id FROM showtime_seats
    WHERE booking_id = ${bookingId}::uuid AND status = 'HELD'
    ORDER BY seat_id
    FOR UPDATE`;

  // 8. Release only seats still HELD by THIS booking. Once holdUntil has passed, another booking
  //    may already have taken a seat (lazy expiry: the hold flow treats an expired HELD seat as
  //    free and points it at the new booking) — `booking_id = $1` leaves that seat alone. A SOLD
  //    seat is never touched either.
  const released = await tx.$queryRaw<{ seat_id: string }[]>`
    UPDATE showtime_seats
    SET status = 'AVAILABLE', booking_id = NULL, held_until = NULL
    WHERE booking_id = ${bookingId}::uuid AND status = 'HELD'
    RETURNING seat_id`;
  const releasedSeatIds = released.map((row) => row.seat_id).sort();

  // 9. Its voucher use, if any, goes back (ROADMAP 5.2): RESERVED → RELEASED, whether or not any
  //     seat was still its own. Only the booking's usage row is updated; the voucher row is not
  //     locked, since releasing a use can only lower the count a hold checks.
  await releaseVoucherUse(tx, bookingId, now);
  //     Its combo stock goes back the same way, exactly once (UC-A04).
  await releaseStock(tx, bookingId, now);

  // 10. One `seats.released` event, in this transaction, only when seats really went back
  //    (ROADMAP 4.1). The relay turns it into the `seat:released` every browser watching the
  //    showtime gets, so the news survives this worker being killed right after the commit. The
  //    caller still emits the same event itself for speed; receiving it twice changes nothing.
  if (releasedSeatIds.length > 0) {
    await writeOutboxEvent(
      tx,
      {
        type: OutboxEventType.SEATS_RELEASED,
        aggregateId: bookingId,
        payload: {
          bookingId,
          showtimeId: booking.showtime_id,
          seatIds: releasedSeatIds,
          cause: SeatsReleasedCause.BOOKING_EXPIRED,
        },
      },
      now,
    );
  }

  return {
    outcome: 'expired',
    showtimeId: booking.showtime_id,
    releasedSeatIds,
    expiredPaymentIds: payments.map((row) => row.id),
  };
}
