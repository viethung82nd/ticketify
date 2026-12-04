import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AdminPayment,
  AdminPaymentErrorCode,
  PaymentStatus,
  type RecheckOutcome,
  type RecheckResult,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BookingExpiryService, isLockTimeout } from '../bookings/booking-expiry.service';

/** Short: one row lock and one audit row; nothing here waits on a gateway. */
const REFUND_TX = { maxWait: 5_000, timeout: 10_000 } as const;

const PAYMENT_SELECT = {
  id: true,
  bookingId: true,
  provider: true,
  status: true,
  amount: true,
  txnRef: true,
  providerTransactionId: true,
  responseCode: true,
  createdAt: true,
  processedAt: true,
  reconciledAt: true,
} satisfies Prisma.PaymentSelect;

type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof PAYMENT_SELECT }>;

export const paymentNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, AdminPaymentErrorCode.PAYMENT_NOT_FOUND, 'Payment not found');

/** The admin view of one payment attempt. */
export function adminPaymentView(row: PaymentRow): AdminPayment {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    processedAt: row.processedAt?.toISOString() ?? null,
    reconciledAt: row.reconciledAt?.toISOString() ?? null,
  };
}

/**
 * Payment attempts for the admin (UC-A09): read them, ask the gateway again, and record a refund
 * made outside the system (D2). Nothing here moves money.
 */
@Injectable()
export class AdminPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly expiry: BookingExpiryService,
  ) {}

  /** Every attempt of a booking, newest first (an unknown booking simply has none). */
  async ofBooking(bookingId: string): Promise<AdminPayment[]> {
    const rows = await this.prisma.payment.findMany({
      where: { bookingId },
      select: PAYMENT_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map(adminPaymentView);
  }

  /**
   * Asks the gateway again about a PENDING attempt. This is the hold expiry itself, run now
   * (`BookingExpiryService.expire`): it asks VNPay or MoMo outside any transaction, then decides
   * under the booking's locks, exactly as the expiry job would. So a recheck racing the job, the
   * IPN or another recheck can never issue tickets twice: the loser comes back `skipped` or
   * `noop`. While the hold is still running nothing is done (`early`): the IPN or the job decides.
   */
  async recheck(paymentId: string): Promise<RecheckResult> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: { status: true, bookingId: true },
    });
    if (!payment) throw paymentNotFound();
    if (payment.status !== PaymentStatus.PENDING) {
      throw apiException(
        HttpStatus.CONFLICT,
        AdminPaymentErrorCode.PAYMENT_NOT_PENDING,
        'Only a PENDING payment can be checked again',
      );
    }
    let outcome: RecheckOutcome;
    try {
      outcome = (await this.expiry.expire(payment.bookingId)).outcome;
    } catch (error) {
      // Seats locked by another flow past the worker's lock timeout: same as "busy, try later".
      if (!isLockTimeout(error)) throw error;
      outcome = 'skipped';
    }
    const after = await this.prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: PAYMENT_SELECT,
    });
    return { outcome, payment: adminPaymentView(after) };
  }

  /**
   * REFUND_REQUIRED → REFUNDED (D2), after the money went back outside the system. The row is
   * locked first, so of two admins marking the same attempt only one succeeds; the other gets
   * 409. The note and the change are written to the audit log in the same transaction.
   */
  async markRefunded(adminId: string, paymentId: string, note: string): Promise<AdminPayment> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ status: PaymentStatus }[]>`
        SELECT status::text AS status FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
      if (!row) throw paymentNotFound();
      if (row.status !== PaymentStatus.REFUND_REQUIRED) {
        throw apiException(
          HttpStatus.CONFLICT,
          AdminPaymentErrorCode.PAYMENT_NOT_REFUND_REQUIRED,
          `Only a REFUND_REQUIRED payment can be marked refunded (this one is ${row.status})`,
        );
      }
      await tx.payment.update({
        where: { id: paymentId },
        data: { status: PaymentStatus.REFUNDED, updatedAt: now },
      });
      await writeAuditLog(
        tx,
        {
          action: AuditAction.PAYMENT_REFUNDED,
          entityType: AuditEntity.PAYMENT,
          entityId: paymentId,
          actorId: adminId,
          note,
          before: { status: PaymentStatus.REFUND_REQUIRED },
          after: { status: PaymentStatus.REFUNDED },
        },
        now,
      );
    }, REFUND_TX);
    const after = await this.prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: PAYMENT_SELECT,
    });
    return adminPaymentView(after);
  }
}
