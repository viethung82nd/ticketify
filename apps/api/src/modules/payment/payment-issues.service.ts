import { HttpStatus, Injectable } from '@nestjs/common';
import {
  BookingStatus,
  PAYMENT_ISSUE_LIMITS,
  type PaymentIssue,
  PaymentIssueErrorCode,
  type PaymentIssueQuery,
  PaymentQueryOutcome,
  type PaymentQueryResult,
  PaymentStatus,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { paymentNotFound } from './admin-payments.service';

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

/**
 * UC-M09: the cinema manager's queue of payments that did not finish. Tickets are only ever
 * issued by `settlePayment` on the gateway's own verified "paid" answer (MC-43): there is no
 * button that confirms a booking without it. SePay has no status query: a transfer is recorded by
 * its webhook, and a missing one is found on the bank statement (reconciliation).
 */
@Injectable()
export class PaymentIssuesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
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
   * A settled attempt answers what was recorded, with an audit row. An open one is refused: no
   * gateway this server takes can be asked about a payment.
   */
  async query(actorId: string, cinemaId: string, paymentId: string): Promise<PaymentQueryResult> {
    const payment = await this.find(cinemaId, paymentId);
    if (!SETTLED_STATUSES.includes(payment.status)) {
      throw apiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        PaymentIssueErrorCode.GATEWAY_QUERY_UNSUPPORTED,
        `${payment.provider} has no status query: a transfer is recorded by its webhook, check the bank statement (reconciliation)`,
      );
    }
    const outcome = PaymentQueryOutcome.ALREADY_SETTLED;
    const state = { status: payment.status, bookingStatus: payment.booking.status };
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
          before: state,
          after: { ...state, outcome, resultCode: payment.responseCode },
        },
        this.clock.now(),
      ),
    );
    return {
      outcome,
      receipt: {
        provider: payment.provider,
        resultCode: payment.responseCode,
        message: `Recorded ${payment.status}`,
      },
      payment: issueView(payment),
    };
  }

  private async find(cinemaId: string, paymentId: string): Promise<IssueRow> {
    const row = await this.prisma.payment.findFirst({
      where: { id: paymentId, booking: { showtime: { room: { cinemaId } } } },
      select: ISSUE_SELECT,
    });
    if (!row) throw paymentNotFound();
    return row;
  }
}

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
