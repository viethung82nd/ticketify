import { BookingStatus, PaymentProvider, PaymentStatus, TicketStatus } from '@ticketify/shared';
import type { Prisma } from '../../generated/prisma/client';
import {
  OutboxEventType,
  SeatsReleasedCause,
  writeOutboxEvent,
} from '../../infra/outbox/outbox-events';
import { lockSeatsOfBooking, type ShowtimeState, showtimeOf } from './booking-seats';
import { gatewayAmount, type PaymentReport } from './payment-report';
import { reclaimSeatsForExpiredBooking } from './reclaim-seats';
import { heldSeatsProblem, type SeatProblem, showtimeProblem } from './seat-settlement';
import {
  consumeVoucherUse,
  releaseVoucherUse,
  type VoucherUseOnConfirm,
} from '../vouchers/voucher-usages';
import { consumeStock, releaseStock } from '../combos/combo-stock';
import { awardPoints } from '../users/loyalty';
import { readVnpayReport } from './vnpay/vnpay-ipn';

type Tx = Prisma.TransactionClient;

/** A payment in one of these has had its IPN recorded: any later IPN for it answers `02`. */
const FINAL_STATUSES: ReadonlySet<PaymentStatus> = new Set([
  PaymentStatus.SUCCESS,
  PaymentStatus.FAILED,
  PaymentStatus.REFUND_REQUIRED,
]);

/**
 * Final statuses that a later, verified **paid** answer of the same gateway still reopens, so the
 * money is recorded instead of being dropped (review H2, 11/2026). The paid answer then goes
 * through exactly the steps of a PENDING payment: the booking lock, "paid twice" →
 * REFUND_REQUIRED, otherwise branch A, B or C.
 * - VNPay: none. A FAILED VNPay payment stays FAILED and a later success answers `02` (ROADMAP
 *   3.4, unchanged).
 * - MoMo: FAILED. Only `resultCode 0` is "paid", and the list of codes MoMo documents as not
 *   final could not be read in full, so a code recorded as a failure may not have been final;
 *   an attempt can also be FAILED by a refused create call. If MoMo then reports the same order
 *   paid, the customer was charged. A FAILED MoMo payment is never reopened by anything but a
 *   paid answer (a repeated failure still changes nothing), and the amount check above comes
 *   first.
 */
const REOPENED_BY_A_PAYMENT: Readonly<Record<PaymentProvider, ReadonlySet<PaymentStatus>>> = {
  [PaymentProvider.VNPAY]: new Set(),
  [PaymentProvider.MOMO]: new Set([PaymentStatus.FAILED]),
  // SePay never records a failure (no such message): nothing to reopen.
  [PaymentProvider.SEPAY]: new Set(),
  // Counter payments are settled once, by the member of staff who took the money (UC-S01).
  [PaymentProvider.CASH]: new Set(),
  [PaymentProvider.CARD_POS]: new Set(),
};

/** A VNPay IPN or querydr answer (ROADMAP 3.4, 3.7): `confirmPayment`. */
export interface ConfirmPaymentInput {
  /** `vnp_TxnRef`. */
  txnRef: string;
  /** Every parameter of the IPN, signature already checked; stored as `raw_payload`. */
  params: Readonly<Record<string, string>>;
  now: Date;
  /** Draws one ticket code (`TicketCodes.next`). */
  ticketCode: () => string;
}

/** Any gateway's final answer about one attempt: `settlePayment`. */
export interface SettlePaymentInput {
  /** The gateway that answered; a payment of another gateway with this reference is not found. */
  provider: PaymentProvider;
  /**
   * Our order reference at that gateway (`txn_ref`: VNPay `vnp_TxnRef`, MoMo `orderId`, SePay
   * the payment code in the transfer content).
   */
  txnRef: string;
  /** What the gateway reported, read from an answer whose signature was checked. */
  report: PaymentReport;
  now: Date;
  /** Draws one ticket code (`TicketCodes.next`). */
  ticketCode: () => string;
}

/** What `confirmPayment` did. Only `failed`, `confirmed` and `needs_review` wrote anything. */
export type ConfirmOutcome =
  /** No payment of this gateway has this reference (`01`). */
  | { outcome: 'not_found' }
  /** The reported amount ≠ the payment amount (VNPay: `vnp_Amount` ≠ amount × 100) (`04`). */
  | { outcome: 'invalid_amount'; paymentId: string; expected: string; received: string | null }
  /** The payment is SUCCESS, FAILED or REFUND_REQUIRED already, e.g. a repeated IPN (`02`). */
  | { outcome: 'already_processed'; paymentId: string; status: PaymentStatus }
  /**
   * VNPay reports this payment paid, but another payment of the same booking already succeeded
   * (two payment pages, both paid). The payment becomes REFUND_REQUIRED with what VNPay sent, and
   * the outbox gets `payment.refund_required`; the booking and its seats do not change (`00`).
   * The refund itself is done by hand (ROADMAP 3.8).
   */
  | {
      outcome: 'paid_twice';
      paymentId: string;
      bookingId: string;
      paidPaymentId: string;
      transactionNo: string | null;
      /** The payment was FAILED before this paid answer (MoMo only, see REOPENED_BY_A_PAYMENT). */
      afterFailure?: true;
    }
  /** Payment FAILED; the booking stays as it was, PENDING until it expires (`00`). */
  | {
      outcome: 'failed';
      paymentId: string;
      bookingId: string;
      responseCode: string | null;
      transactionStatus: string | null;
    }
  /** Payment SUCCESS, seats SOLD, booking CONFIRMED, tickets ISSUED (`00`). */
  | {
      outcome: 'confirmed';
      paymentId: string;
      bookingId: string;
      showtimeId: string;
      seatIds: string[];
      ticketIds: string[];
      /** What happened to the booking's voucher use (ROADMAP 5.2). */
      voucherUse: VoucherUseOnConfirm;
      /** Branch B: the booking had EXPIRED and took its seats back. */
      reclaimed: boolean;
      /** The showtime had already started (owner decision pending, ROADMAP "Quyết định chờ"). */
      showtimeStarted: boolean;
      /** The payment was FAILED before this paid answer (MoMo only, see REOPENED_BY_A_PAYMENT). */
      afterFailure?: true;
    }
  /**
   * Payment SUCCESS, booking NEEDS_REVIEW, no ticket (`00`). The booking's own seats that were
   * still HELD for it are released; no other seat changes.
   */
  | {
      outcome: 'needs_review';
      paymentId: string;
      bookingId: string;
      showtimeId: string;
      problem: SeatProblem;
      /** Seats of this booking that went back to AVAILABLE (sorted; often none). */
      releasedSeatIds: string[];
      showtimeStarted: boolean;
      /** The payment was FAILED before this paid answer (MoMo only, see REOPENED_BY_A_PAYMENT). */
      afterFailure?: true;
    };

interface PaymentRow {
  id: string;
  booking_id: string;
  amount: number;
  status: PaymentStatus;
}

interface BookingRow {
  id: string;
  code: string;
  user_id: string;
  showtime_id: string;
  status: BookingStatus;
}

/** How the booking's seats turned out once locked (branch A, B or C of PLAN §5 step 6). */
interface Settlement {
  showtime: ShowtimeState;
  /** Seats HELD by the booking, ready to be sold; empty when `problem` is set. */
  seatIds: string[];
  problem: SeatProblem | null;
  reclaimed: boolean;
}

/**
 * Records one VNPay IPN (PLAN §5 "IPN", ROADMAP 3.4) inside the caller's transaction, after the
 * caller has checked the signature. One transaction per IPN; it either commits every change of
 * the outcome or, on any error, none of them (the caller answers 500 and VNPay calls again).
 *
 * Locks, in the order every flow uses (PLAN §4: Payment → Booking → ShowtimeSeat):
 * 1. the payment row `FOR UPDATE`: repeated IPNs of one payment run one after the other, and the
 *    later ones find it SUCCESS or FAILED (`02`);
 * 2. the booking row `FOR UPDATE` (successful payments only): an expiry (`FOR UPDATE SKIP
 *    LOCKED`) skips the booking meanwhile, a cancel and a payment creation wait; a cancel that got
 *    the row first sees this payment PENDING and refuses (`BookingService.cancel`);
 * 3. the booking's seats `FOR UPDATE ORDER BY seat_id` (`lockSeatsOfBooking`), as a hold
 *    (NOWAIT), a cancel, an expiry and a showtime cancel do;
 * then the booking's own `voucher_usages` row is updated (CONSUMED, or RELEASED for review), never
 * the voucher row: no limit is checked here (ROADMAP 5.2, `VoucherUseOnConfirm`).
 * No other flow locks a payment row, and none waits for the booking row while holding a seat, so
 * no flow waits on this one in a cycle.
 *
 * The partial unique indexes are the last line of defence: a second SUCCESS for the booking
 * (`payments_booking_id_success_key`) or a second live ticket for a seat
 * (`tickets_showtime_id_seat_id_live_key`) fails the statement and the whole transaction.
 */
export function confirmPayment(tx: Tx, input: ConfirmPaymentInput): Promise<ConfirmOutcome> {
  return settlePayment(tx, {
    provider: PaymentProvider.VNPAY,
    txnRef: input.txnRef,
    report: readVnpayReport(input.params),
    now: input.now,
    ticketCode: input.ticketCode,
  });
}

/**
 * Records one gateway's final answer about one payment attempt: the provider-neutral core of
 * `confirmPayment` (VNPay) and of the MoMo IPN and query. Same transaction, same locks, same
 * outcomes for every gateway; the gateway only decides how its answer was read into
 * `input.report`, and VNPay's transaction number also goes into its own legacy column
 * `vnp_transaction_no` (every gateway's goes into `provider_transaction_id`).
 */
export async function settlePayment(tx: Tx, input: SettlePaymentInput): Promise<ConfirmOutcome> {
  const { provider, txnRef, report, now } = input;

  // 1. The payment of this gateway, locked. A reference is unique across gateways, so an answer
  //    can never settle another gateway's payment.
  const [payment] = await tx.$queryRaw<PaymentRow[]>`
    SELECT id, booking_id, amount, status::text AS status FROM payments
    WHERE txn_ref = ${txnRef} AND provider = ${provider}::payment_provider
    FOR UPDATE`;
  if (!payment) return { outcome: 'not_found' };

  // 2. Amount: exactly what this gateway must report for it, compared as text (VNPay: amount ×
  //    100 as VNPay sent it; MoMo: the amount in dong).
  const expected = gatewayAmount(provider, payment.amount);
  const received = report.amount;
  if (received !== expected) {
    return { outcome: 'invalid_amount', paymentId: payment.id, expected, received };
  }

  // 3. Already recorded. EXPIRED is not final here: money that arrives after the booking gave up
  //    on this attempt must still be recorded. Nor is a FAILED MoMo payment that MoMo now reports
  //    paid (REOPENED_BY_A_PAYMENT); VNPay keeps FAILED final.
  const reopened = report.paid && REOPENED_BY_A_PAYMENT[provider].has(payment.status);
  if (FINAL_STATUSES.has(payment.status) && !reopened) {
    return { outcome: 'already_processed', paymentId: payment.id, status: payment.status };
  }
  const after = reopened ? { afterFailure: true as const } : {};

  const raw = JSON.stringify(report.raw);
  // vnp_transaction_no is VNPay's own column (payments_vnp_transaction_no_provider_check);
  // provider_transaction_id is every gateway's, unique per gateway.
  const transactionNo = report.transactionNo;
  const vnpTransactionNo = provider === PaymentProvider.VNPAY ? transactionNo : null;

  // 4. Not paid: the payment FAILED, the booking is left alone (the user may pay again before
  //    expiresAt). The transaction number is not stored for a failure: VNPay may send `0` for a
  //    cancelled payment and the columns are unique; it stays in raw_payload.
  if (!report.paid) {
    await tx.$executeRaw`
      UPDATE payments
      SET status = 'FAILED', bank_code = ${report.bankCode}, response_code = ${report.responseCode},
          raw_payload = ${raw}::jsonb, processed_at = ${now}, updated_at = ${now}
      WHERE id = ${payment.id}::uuid`;
    return {
      outcome: 'failed',
      paymentId: payment.id,
      bookingId: payment.booking_id,
      responseCode: report.responseCode,
      transactionStatus: report.transactionStatus,
    };
  }

  // 5. Paid. The booking, locked.
  const [booking] = await tx.$queryRaw<BookingRow[]>`
    SELECT id, code, user_id, showtime_id, status::text AS status FROM bookings
    WHERE id = ${payment.booking_id}::uuid
    FOR UPDATE`;
  if (!booking)
    throw new Error(`Booking ${payment.booking_id} of payment ${payment.id} is missing`);

  // 6. Paid twice: another payment of this booking already succeeded, and a booking is paid at
  //    most once (payments_booking_id_success_key). This money goes back to the customer: the
  //    payment is recorded as REFUND_REQUIRED, with everything the gateway sent (the refund needs
  //    its transaction number), and an admin is told through the outbox. Booking and seats stay.
  const [paid] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM payments
    WHERE booking_id = ${booking.id}::uuid AND status = 'SUCCESS'
    LIMIT 1`;
  if (paid) {
    await tx.$executeRaw`
      UPDATE payments
      SET status = 'REFUND_REQUIRED', vnp_transaction_no = ${vnpTransactionNo},
          provider_transaction_id = ${transactionNo},
          bank_code = ${report.bankCode}, response_code = ${report.responseCode},
          raw_payload = ${raw}::jsonb, processed_at = ${now}, updated_at = ${now}
      WHERE id = ${payment.id}::uuid`;
    await writeOutboxEvent(
      tx,
      {
        type: OutboxEventType.PAYMENT_REFUND_REQUIRED,
        aggregateId: payment.id,
        payload: {
          paymentId: payment.id,
          txnRef,
          bookingId: booking.id,
          bookingCode: booking.code,
          userId: booking.user_id,
          amount: payment.amount,
          provider,
          vnpTransactionNo,
          providerTransactionId: transactionNo,
          paidPaymentId: paid.id,
        },
      },
      now,
    );
    return {
      outcome: 'paid_twice',
      paymentId: payment.id,
      bookingId: booking.id,
      paidPaymentId: paid.id,
      transactionNo,
      ...after,
    };
  }
  // CONFIRMED and NEEDS_REVIEW only ever follow a SUCCESS payment, which step 6 would have found.
  if (booking.status !== BookingStatus.PENDING && booking.status !== BookingStatus.EXPIRED) {
    throw new Error(`Booking ${booking.id} is ${booking.status} without a SUCCESS payment`);
  }

  // 7. The money is ours whatever happens to the seats.
  await tx.$executeRaw`
    UPDATE payments
    SET status = 'SUCCESS', vnp_transaction_no = ${vnpTransactionNo},
        provider_transaction_id = ${transactionNo}, bank_code = ${report.bankCode},
        response_code = ${report.responseCode}, raw_payload = ${raw}::jsonb,
        processed_at = ${now}, updated_at = ${now}
    WHERE id = ${payment.id}::uuid`;

  // 8. The seats decide: A (still held), B (expired, taken back) or C (review).
  const settlement =
    booking.status === BookingStatus.PENDING
      ? await settleHeldSeats(tx, booking, now)
      : await settleExpiredBooking(tx, booking, now);
  const showtimeStarted = settlement.showtime.startsAt.getTime() <= now.getTime();

  if (settlement.problem) {
    const releasedSeatIds = await sendToReview(
      tx,
      { booking, payment, provider, transactionNo, problem: settlement.problem },
      now,
    );
    return {
      outcome: 'needs_review',
      paymentId: payment.id,
      bookingId: booking.id,
      showtimeId: booking.showtime_id,
      problem: settlement.problem,
      releasedSeatIds,
      showtimeStarted,
      ...after,
    };
  }

  const { ticketIds, voucherUse } = await confirmBooking(
    tx,
    { booking, payment, seatIds: settlement.seatIds, reclaimed: settlement.reclaimed },
    input,
  );
  return {
    outcome: 'confirmed',
    paymentId: payment.id,
    bookingId: booking.id,
    showtimeId: booking.showtime_id,
    seatIds: settlement.seatIds,
    ticketIds,
    voucherUse,
    reclaimed: settlement.reclaimed,
    showtimeStarted,
    ...after,
  };
}

/**
 * Branch A (or C) for a PENDING booking: its seats must all still be HELD by it, even past
 * `heldUntil` (nobody took them), and the showtime neither cancelled nor over. A showtime that
 * has started but not ended is still confirmed (late entry); the caller logs a warning.
 */
async function settleHeldSeats(tx: Tx, booking: BookingRow, now: Date): Promise<Settlement> {
  const seats = await lockSeatsOfBooking(tx, booking.id);
  const showtime = await showtimeOf(tx, booking.showtime_id);
  const problem = showtimeProblem(showtime, now) ?? heldSeatsProblem(seats, booking.id);
  return {
    showtime,
    seatIds: problem ? [] : seats.map((seat) => seat.seatId),
    problem,
    reclaimed: false,
  };
}

/** Branch B (or C) for an EXPIRED booking: take every seat back, or none (ROADMAP 3.5). */
async function settleExpiredBooking(tx: Tx, booking: BookingRow, now: Date): Promise<Settlement> {
  const result = await reclaimSeatsForExpiredBooking(tx, booking.id, now);
  return result.reclaimed
    ? { showtime: result.showtime, seatIds: result.seatIds, problem: null, reclaimed: true }
    : { showtime: result.showtime, seatIds: [], problem: result.problem, reclaimed: false };
}

/**
 * Branches A and B: seats SOLD, booking CONFIRMED, one ISSUED ticket per seat, outbox
 * `booking.confirmed`, voucher use CONSUMED. Returns the ticket ids and what happened to the use.
 * Every count is checked: anything off rolls the whole IPN back rather than confirming a booking
 * that does not own all of its seats.
 */
async function confirmBooking(
  tx: Tx,
  ctx: { booking: BookingRow; payment: PaymentRow; seatIds: string[]; reclaimed: boolean },
  input: Pick<SettlePaymentInput, 'now' | 'ticketCode'>,
): Promise<{ ticketIds: string[]; voucherUse: VoucherUseOnConfirm }> {
  const { booking, payment, seatIds, reclaimed } = ctx;
  const { now } = input;

  const sold = await tx.$executeRaw`
    UPDATE showtime_seats SET status = 'SOLD', held_until = NULL
    WHERE showtime_id = ${booking.showtime_id}::uuid AND seat_id = ANY(${seatIds}::uuid[])
      AND status = 'HELD' AND booking_id = ${booking.id}::uuid`;
  if (sold !== seatIds.length) {
    throw new Error(`Booking ${booking.id}: ${sold} of ${seatIds.length} seats could be sold`);
  }

  const confirmed = await tx.$executeRaw`
    UPDATE bookings SET status = 'CONFIRMED', confirmed_at = ${now}, updated_at = ${now}
    WHERE id = ${booking.id}::uuid AND status IN ('PENDING', 'EXPIRED')`;
  if (confirmed !== 1) throw new Error(`Booking ${booking.id} could not be confirmed`);

  // Its voucher use, if any, is spent (ROADMAP 5.2): RESERVED → CONSUMED, or RELEASED → CONSUMED
  // when an expired booking is confirmed again (branch B; see VoucherUseOnConfirm).
  const voucherUse = await consumeVoucherUse(tx, booking.id, now);
  // Its combo stock is spent too (UC-A04); units an expiry gave back are taken again.
  await consumeStock(tx, booking.id, now);
  // UC-C02: points and tier, once per booking whatever replays the confirmation.
  await awardPoints(tx, booking.id, now);

  // No skipDuplicates: ON CONFLICT DO NOTHING would also swallow a violation of the partial
  // unique index on (showtime_id, seat_id) and confirm a booking with a ticket missing.
  const tickets = await tx.ticket.createManyAndReturn({
    data: seatIds.map((seatId) => ({
      bookingId: booking.id,
      showtimeId: booking.showtime_id,
      seatId,
      code: input.ticketCode(),
      status: TicketStatus.ISSUED,
      createdAt: now,
      updatedAt: now,
    })),
    select: { id: true },
  });
  const ticketIds = tickets.map((ticket) => ticket.id);

  await writeOutboxEvent(
    tx,
    {
      type: OutboxEventType.BOOKING_CONFIRMED,
      aggregateId: booking.id,
      payload: {
        bookingId: booking.id,
        bookingCode: booking.code,
        userId: booking.user_id,
        showtimeId: booking.showtime_id,
        paymentId: payment.id,
        seatIds,
        ticketIds,
        reclaimed,
      },
    },
    now,
  );
  return { ticketIds, voucherUse };
}

/**
 * Branch C (and a failed branch B): booking NEEDS_REVIEW, outbox `booking.needs_review`, no ticket.
 * The booking's own seats still HELD for it go back to AVAILABLE at once (outbox `seats.released`,
 * once, only when there are some): a booking under review will never use them, and left HELD they
 * would block a showtime cancel and wait for nobody. Its voucher use is RELEASED. Returns those
 * seat ids, sorted.
 *
 * Every one of them is already locked: a seat HELD by the booking is one of its booking_seats,
 * which `lockSeatsOfBooking` locked FOR UPDATE ORDER BY seat_id in both branches. A SOLD seat and
 * a seat of another booking are never touched (`booking_id` and `status = 'HELD'` in the update).
 */
async function sendToReview(
  tx: Tx,
  ctx: {
    booking: BookingRow;
    payment: PaymentRow;
    provider: PaymentProvider;
    transactionNo: string | null;
    problem: SeatProblem;
  },
  now: Date,
): Promise<string[]> {
  const { booking, payment, provider, transactionNo, problem } = ctx;
  const updated = await tx.$executeRaw`
    UPDATE bookings SET status = 'NEEDS_REVIEW', updated_at = ${now}
    WHERE id = ${booking.id}::uuid AND status IN ('PENDING', 'EXPIRED')`;
  if (updated !== 1) throw new Error(`Booking ${booking.id} could not be sent to review`);

  const released = await tx.$queryRaw<{ seat_id: string }[]>`
    UPDATE showtime_seats
    SET status = 'AVAILABLE', booking_id = NULL, held_until = NULL
    WHERE showtime_id = ${booking.showtime_id}::uuid AND booking_id = ${booking.id}::uuid
      AND status = 'HELD'
    RETURNING seat_id`;
  const releasedSeatIds = released.map((row) => row.seat_id).sort();

  // The voucher use goes back (ROADMAP 5.2, awaiting the owner's review): the booking will never
  // be served and its money is refunded by hand, so the customer keeps their use. A use already
  // RELEASED by an earlier expiry stays so.
  await releaseVoucherUse(tx, booking.id, now);
  // Same for its combo stock (UC-A04): the booking will never be served.
  await releaseStock(tx, booking.id, now);

  await writeOutboxEvent(
    tx,
    {
      type: OutboxEventType.BOOKING_NEEDS_REVIEW,
      aggregateId: booking.id,
      payload: {
        bookingId: booking.id,
        bookingCode: booking.code,
        userId: booking.user_id,
        showtimeId: booking.showtime_id,
        paymentId: payment.id,
        amount: payment.amount,
        provider,
        vnpTransactionNo: provider === PaymentProvider.VNPAY ? transactionNo : null,
        providerTransactionId: transactionNo,
        reason: problem.reason,
        seatIds: problem.seatIds,
        releasedSeatIds,
      },
    },
    now,
  );
  if (releasedSeatIds.length > 0) {
    await writeOutboxEvent(
      tx,
      {
        type: OutboxEventType.SEATS_RELEASED,
        aggregateId: booking.id,
        payload: {
          bookingId: booking.id,
          showtimeId: booking.showtime_id,
          seatIds: releasedSeatIds,
          cause: SeatsReleasedCause.BOOKING_NEEDS_REVIEW,
        },
      },
      now,
    );
  }
  return releasedSeatIds;
}
