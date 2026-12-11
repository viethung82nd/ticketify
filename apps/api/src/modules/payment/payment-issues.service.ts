import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  BookingStatus,
  PAYMENT_ISSUE_LIMITS,
  type PaymentIssue,
  PaymentIssueErrorCode,
  type PaymentIssueQuery,
  PaymentProvider,
  PaymentQueryOutcome,
  type PaymentQueryResult,
  PaymentStatus,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { SeatEvents } from '../realtime/seat-events';
import { paymentNotFound } from './admin-payments.service';
import { type ConfirmOutcome, confirmPayment, settlePayment } from './confirm-payment';
import { MomoClient, MomoQueryVerdict } from './momo/momo.client';
import { TicketCodes } from './seat-settlement';
import { QuerydrVerdict } from './vnpay/vnpay-querydr';
import { VnpayQuerydrClient } from './vnpay/vnpay-querydr.client';

/** The same budget as an IPN: locks of one payment, its booking and its seats. */
const SETTLE_TX = { maxWait: 5_000, timeout: 15_000 } as const;

/** Attempts worth a look: not finished, failed, or paid for a booking that lost its seats. */
const OPEN_STATUSES = [PaymentStatus.PENDING, PaymentStatus.FAILED, PaymentStatus.EXPIRED];
const SETTLED_STATUSES: readonly string[] = [
  PaymentStatus.SUCCESS,
  PaymentStatus.REFUND_REQUIRED,
  PaymentStatus.REFUNDED,
];

const ISSUE_SELECT = {
  id: true,
  provider: true,
  status: true,
  amount: true,
  txnRef: true,
  providerTransactionId: true,
  responseCode: true,
  createdAt: true,
  processedAt: true,
  booking: {
    select: {
      id: true,
      code: true,
      status: true,
      channel: true,
      customerPhone: true,
      user: { select: { phone: true, fullName: true } },
      showtime: { select: { startsAt: true, movie: { select: { title: true } } } },
    },
  },
} satisfies Prisma.PaymentSelect;

type IssueRow = Prisma.PaymentGetPayload<{ select: typeof ISSUE_SELECT }>;

interface GatewayAnswer {
  paid: boolean;
  /** Not a clear answer (network, timeout, not final yet). */
  unknown: boolean;
  resultCode: string | null;
  message: string;
  settle?: (tx: Prisma.TransactionClient) => Promise<ConfirmOutcome>;
}

/**
 * UC-M09: the cinema manager's queue of payments that did not finish, and asking the gateway
 * about one of them. Tickets are only ever issued by `settlePayment` on the gateway's own
 * verified "paid" answer (MC-43): there is no button that confirms a booking without it.
 */
@Injectable()
export class PaymentIssuesService {
  private readonly logger = new Logger(PaymentIssuesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly seatEvents: SeatEvents,
    private readonly momo: MomoClient,
    private readonly querydr: VnpayQuerydrClient,
    private readonly ticketCodes: TicketCodes,
  ) {}

  /** Newest first, at most a page; the cinema is the path's, checked by CinemaAccessGuard. */
  async list(cinemaId: string, query: PaymentIssueQuery): Promise<PaymentIssue[]> {
    const q = query.q?.trim();
    const createdAt =
      query.from || query.to
        ? {
            ...(query.from ? { gte: new Date(query.from) } : {}),
            ...(query.to ? { lte: new Date(query.to) } : {}),
          }
        : undefined;
    const rows = await this.prisma.payment.findMany({
      where: {
        booking: { showtime: { room: { cinemaId } } },
        OR: [
          { status: { in: OPEN_STATUSES } },
          { booking: { status: BookingStatus.NEEDS_REVIEW } },
        ],
        ...(createdAt ? { createdAt } : {}),
        ...(q
          ? {
              AND: [
                {
                  OR: [
                    { txnRef: { equals: q, mode: 'insensitive' as const } },
                    { providerTransactionId: q },
                    { booking: { code: { equals: q, mode: 'insensitive' as const } } },
                    { booking: { customerPhone: q } },
                    { booking: { user: { phone: q } } },
                  ],
                },
              ],
            }
          : {}),
      },
      select: ISSUE_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PAYMENT_ISSUE_LIMITS.pageSize,
    });
    return rows.map(issueView);
  }

  /**
   * Asks the attempt's gateway (sandbox settings of this server) and acts only on a verified
   * "paid": `settlePayment` then confirms the booking when its seats are still free (tickets,
   * QR sent through the outbox) or sends it to review when they are gone, exactly as the
   * gateway's own callback would. Anything else changes nothing and comes back as a receipt.
   */
  async query(actorId: string, cinemaId: string, paymentId: string): Promise<PaymentQueryResult> {
    const before = await this.find(cinemaId, paymentId);
    let outcome: PaymentQueryOutcome;
    let receipt: PaymentQueryResult['receipt'];

    if (SETTLED_STATUSES.includes(before.status)) {
      outcome = PaymentQueryOutcome.ALREADY_SETTLED;
      receipt = {
        provider: before.provider,
        resultCode: before.responseCode,
        message: `Recorded ${before.status}`,
      };
    } else {
      const answer = await this.ask(before);
      receipt = {
        provider: before.provider,
        resultCode: answer.resultCode,
        message: answer.message,
      };
      if (answer.paid && answer.settle) {
        const settle = answer.settle;
        const confirmation = await this.prisma.$transaction((tx) => settle(tx), SETTLE_TX);
        outcome = this.announce(before, confirmation);
      } else if (
        before.status === PaymentStatus.PENDING &&
        before.booking.status === BookingStatus.PENDING &&
        !answer.paid
      ) {
        // The hold or the gateway's callback still decides; nothing is expired from here.
        outcome = answer.unknown ? PaymentQueryOutcome.EARLY : PaymentQueryOutcome.NOT_PAID;
      } else {
        outcome = answer.unknown ? PaymentQueryOutcome.UNKNOWN : PaymentQueryOutcome.NOT_PAID;
      }
    }

    const after = await this.find(cinemaId, paymentId);
    await this.prisma.$transaction((tx) =>
      writeAuditLog(
        tx,
        {
          action: AuditAction.PAYMENT_QUERIED,
          entityType: AuditEntity.PAYMENT,
          entityId: paymentId,
          actorId,
          cinemaId,
          note: `Truy vấn cổng thanh toán: ${outcome}`,
          before: { status: before.status, bookingStatus: before.booking.status },
          after: {
            status: after.status,
            bookingStatus: after.booking.status,
            outcome,
            resultCode: receipt.resultCode,
          },
        },
        this.clock.now(),
      ),
    );
    return { outcome, receipt, payment: issueView(after) };
  }

  private async find(cinemaId: string, paymentId: string): Promise<IssueRow> {
    const row = await this.prisma.payment.findFirst({
      where: { id: paymentId, booking: { showtime: { room: { cinemaId } } } },
      select: ISSUE_SELECT,
    });
    if (!row) throw paymentNotFound();
    return row;
  }

  /** Outside any transaction (PLAN §4): a gateway call never holds a lock. */
  private async ask(payment: IssueRow): Promise<GatewayAnswer> {
    const now = this.clock.now();
    if (payment.provider === PaymentProvider.MOMO) {
      if (!this.momo.configured) throw notConfigured('MoMo');
      const answer = await this.momo.query(payment.txnRef);
      const report = answer.report;
      return {
        paid: answer.verdict === MomoQueryVerdict.PAID && report !== null,
        unknown: answer.verdict === MomoQueryVerdict.UNKNOWN,
        resultCode: answer.resultCode === null ? null : String(answer.resultCode),
        message: answer.reason,
        settle: report
          ? (tx) =>
              settlePayment(tx, {
                provider: PaymentProvider.MOMO,
                txnRef: payment.txnRef,
                report,
                now: this.clock.now(),
                ticketCode: () => this.ticketCodes.next(),
              })
          : undefined,
      };
    }
    if (payment.provider === PaymentProvider.VNPAY) {
      if (!this.querydr.configured) throw notConfigured('VNPay');
      const answer = await this.querydr.lookUp({
        txnRef: payment.txnRef,
        paymentCreatedAt: payment.createdAt,
        orderInfo: `Truy van thanh toan ve ${payment.booking.code}`,
        now,
      });
      return {
        paid: answer.verdict === QuerydrVerdict.PAID,
        unknown: answer.verdict === QuerydrVerdict.UNKNOWN,
        resultCode: answer.transactionStatus ?? answer.responseCode,
        message: answer.reason,
        settle: (tx) =>
          confirmPayment(tx, {
            txnRef: payment.txnRef,
            params: answer.params,
            now: this.clock.now(),
            ticketCode: () => this.ticketCodes.next(),
          }),
      };
    }
    // SePay (bank transfer) and the counter's own methods have no status query.
    throw apiException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      PaymentIssueErrorCode.GATEWAY_QUERY_UNSUPPORTED,
      `${payment.provider} has no status query: a transfer is recorded by its webhook, check the bank statement (reconciliation)`,
    );
  }

  private announce(payment: IssueRow, confirmation: ConfirmOutcome): PaymentQueryOutcome {
    switch (confirmation.outcome) {
      case 'confirmed':
        this.seatEvents.sold(confirmation.showtimeId, confirmation.seatIds);
        this.logger.log(
          `Manager query: payment ${payment.id} paid, booking ${payment.booking.code} CONFIRMED`,
        );
        return PaymentQueryOutcome.CONFIRMED;
      case 'needs_review':
        this.seatEvents.released(confirmation.showtimeId, confirmation.releasedSeatIds);
        return PaymentQueryOutcome.NEEDS_REVIEW;
      case 'paid_twice':
        return PaymentQueryOutcome.PAID_TWICE;
      case 'already_processed':
        return PaymentQueryOutcome.ALREADY_SETTLED;
      default:
        this.logger.error(
          `Manager query: gateway says payment ${payment.id} paid but it could not be recorded ` +
            `(${confirmation.outcome})`,
        );
        return PaymentQueryOutcome.UNKNOWN;
    }
  }
}

const notConfigured = (gateway: string) =>
  apiException(
    HttpStatus.SERVICE_UNAVAILABLE,
    PaymentIssueErrorCode.GATEWAY_NOT_CONFIGURED,
    `${gateway} merchant settings are not configured on this server`,
  );

function issueView(row: IssueRow): PaymentIssue {
  const { booking } = row;
  return {
    paymentId: row.id,
    provider: row.provider,
    status: row.status,
    amount: row.amount,
    txnRef: row.txnRef,
    providerTransactionId: row.providerTransactionId,
    responseCode: row.responseCode,
    createdAt: row.createdAt.toISOString(),
    processedAt: row.processedAt?.toISOString() ?? null,
    booking: {
      id: booking.id,
      code: booking.code,
      status: booking.status,
      channel: booking.channel,
      phone: booking.customerPhone ?? booking.user.phone ?? null,
      customerName: booking.user.fullName ?? null,
      movieTitle: booking.showtime.movie.title,
      startsAt: booking.showtime.startsAt.toISOString(),
    },
  };
}
