import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type ApproveRefund,
  type BookingCase,
  BookingErrorCode,
  BookingStatus,
  type CreateRefundRequest,
  PaymentProvider,
  PaymentStatus,
  RefundErrorCode,
  RefundMethod,
  RefundReason,
  type RefundRequestView,
  RefundStatus,
  type RejectRefund,
  SalesChannel,
  seatLabel,
  TicketStatus,
} from '@ticketify/shared';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { apiException } from '../../common/errors/api-error';
import { AppConfig } from '../../config/app-config.service';
import { assertRoomInScope } from '../../common/room-scope';
import { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { OutboxEventType, writeOutboxEvent } from '../../infra/outbox/outbox-events';
import { BookingChange } from '../../infra/outbox/outbox-payloads';
import { PrismaErrorCode } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { returnConsumedStock } from '../combos/combo-stock';
import { refundTillOf } from './pos-shift-link';
import { SeatEvents } from '../realtime/seat-events';
import { reversePoints } from '../users/loyalty';
import { ManagerApprovalService } from './manager-approval.service';

type Tx = Prisma.TransactionClient;

/** Gateways whose money goes back through the gateway (an admin refunds and marks it, MC-9). */
const COUNTER_PROVIDERS: readonly string[] = [PaymentProvider.CASH, PaymentProvider.CARD_POS];

const bookingNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, BookingErrorCode.BOOKING_NOT_FOUND, 'Booking not found');
const requestNotFound = () =>
  apiException(
    HttpStatus.NOT_FOUND,
    RefundErrorCode.REFUND_REQUEST_NOT_FOUND,
    'No pending refund request with this id',
  );
const notRefundable = (status: string) =>
  apiException(
    HttpStatus.CONFLICT,
    RefundErrorCode.BOOKING_NOT_REFUNDABLE,
    `Only a paid booking (CONFIRMED, or paid but under review) can be refunded; this one is ${status}`,
    { status },
  );

/**
 * CONFIRMED, or NEEDS_REVIEW not yet marked handled by an admin: paid, but the seats were lost
 * before the payment was recorded (UC-M09 → UC-M04, MC-44). It has no ticket and no seat.
 */
const refundable = (booking: { status: string; review_resolved_at: Date | null }) =>
  booking.status === BookingStatus.CONFIRMED ||
  (booking.status === BookingStatus.NEEDS_REVIEW && booking.review_resolved_at === null);

interface LockedBooking {
  id: string;
  code: string;
  status: BookingStatus;
  review_resolved_at: Date | null;
  channel: SalesChannel;
  user_id: string;
  total: number;
  showtime_id: string;
  starts_at: Date;
  room_id: string;
  cinema_id: string;
}

/**
 * UC-M04: refunds asked by POS staff or the manager and approved by the manager with their PIN.
 *
 * Approving, in one transaction under the booking row lock (FOR UPDATE, as every booking flow):
 * the booking → REFUNDED, its tickets → VOID (QR codes refused at the door), its seats → AVAILABLE
 * (the maintenance trigger keeps a broken one BLOCKED), combos not handed out back to stock, earned
 * points taken back (MC-10), and the money: a counter payment (CASH / CARD_POS) → REFUNDED, given
 * back at the counter; a gateway payment → REFUND_REQUIRED for an admin to refund at the gateway and
 * mark (MC-9, never simulated). The customer of an online booking is notified (outbox).
 * After the start or a check-in, TECHNICAL_FAULT or an exception reason is required (2a, MC-11).
 */
@Injectable()
export class RefundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly config: AppConfig,
    private readonly approvals: ManagerApprovalService,
    private readonly seatEvents: SeatEvents,
  ) {}

  /** What the manager checks before deciding: status, times, tickets, payments, policy. */
  async bookingCase(cinemaId: string, code: string): Promise<BookingCase> {
    const booking = await this.prisma.booking.findFirst({
      where: { code: code.trim().toUpperCase(), showtime: { room: { cinemaId } } },
      include: {
        user: { select: { fullName: true, email: true, phone: true } },
        showtime: {
          include: { movie: { select: { title: true } }, room: { select: { name: true } } },
        },
        tickets: {
          include: { showtimeSeat: { include: { seat: true } } },
          orderBy: { code: 'asc' },
        },
        payments: { orderBy: { createdAt: 'asc' } },
        refunds: { where: { status: RefundStatus.PENDING }, select: { id: true } },
      },
    });
    if (!booking) throw bookingNotFound();
    const now = this.clock.now();
    const paid = booking.payments.find((p) => p.status === PaymentStatus.SUCCESS);
    const late =
      booking.showtime.startsAt.getTime() <= now.getTime() ||
      booking.tickets.some((t) => t.status === TicketStatus.CHECKED_IN);
    return {
      id: booking.id,
      code: booking.code,
      status: booking.status,
      channel: booking.channel,
      customer: {
        name: booking.user.fullName,
        email: booking.user.email,
        phone: booking.customerPhone ?? booking.user.phone,
      },
      total: booking.total,
      confirmedAt: booking.confirmedAt?.toISOString() ?? null,
      showtime: {
        id: booking.showtime.id,
        startsAt: booking.showtime.startsAt.toISOString(),
        endsAt: booking.showtime.endsAt.toISOString(),
        movieTitle: booking.showtime.movie.title,
        roomName: booking.showtime.room.name,
      },
      tickets: booking.tickets.map((ticket) => ({
        id: ticket.id,
        code: ticket.code,
        seatLabel: seatLabel(ticket.showtimeSeat.seat),
        status: ticket.status,
        checkedInAt: ticket.checkedInAt?.toISOString() ?? null,
        printCount: ticket.printCount,
      })),
      payments: booking.payments.map((payment) => ({
        id: payment.id,
        provider: payment.provider,
        status: payment.status,
        amount: payment.amount,
        txnRef: payment.txnRef,
        processedAt: payment.processedAt?.toISOString() ?? null,
      })),
      refund: {
        allowed: refundable({
          status: booking.status,
          review_resolved_at: booking.reviewResolvedAt,
        }),
        needsException: late,
        method: !refundable({
          status: booking.status,
          review_resolved_at: booking.reviewResolvedAt,
        })
          ? null
          : !paid
            ? RefundMethod.NONE
            : COUNTER_PROVIDERS.includes(paid.provider)
              ? RefundMethod.COUNTER
              : RefundMethod.PROVIDER,
        pendingRequestId: booking.refunds[0]?.id ?? null,
      },
    };
  }

  async list(cinemaId: string, status?: RefundStatus): Promise<RefundRequestView[]> {
    const rows = await this.prisma.refundRequest.findMany({
      where: { cinemaId, ...(status ? { status } : {}) },
      orderBy: { requestedAt: 'desc' },
      take: 200,
      select: { id: true },
    });
    return this.views(rows.map((row) => row.id));
  }

  /**
   * POS staff (scope = their cinema's rooms) or the manager (cinema from the path) ask for a refund.
   * The cinema is always the booking's, never the client's.
   */
  async request(
    actor: AuthUser,
    dto: CreateRefundRequest,
    cinemaId?: string,
  ): Promise<RefundRequestView> {
    const now = this.clock.now();
    const booking = await this.findBooking(dto.bookingCode, cinemaId);
    if (!cinemaId) await assertRoomInScope(this.prisma, actor, booking.room_id);
    if (!refundable(booking)) throw notRefundable(booking.status);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const created = await tx.refundRequest.create({
          data: {
            cinemaId: booking.cinema_id,
            bookingId: booking.id,
            reason: dto.reason,
            note: dto.note ?? null,
            requestedById: actor.id,
            requestedAt: now,
          },
          select: { id: true },
        });
        await this.audit(tx, AuditAction.REFUND_REQUESTED, created.id, actor.id, booking, now, {
          reason: dto.reason,
        });
        return created.id;
      });
      return (await this.views([id]))[0]!;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === PrismaErrorCode.uniqueViolation
      ) {
        throw apiException(
          HttpStatus.CONFLICT,
          RefundErrorCode.REFUND_ALREADY_REQUESTED,
          'A refund of this booking is already waiting for the manager',
        );
      }
      throw error;
    }
  }

  /** Approves a pending request with the manager's PIN (own PIN on the manager routes). */
  async approve(
    actor: AuthUser,
    cinemaId: string,
    requestId: string,
    dto: ApproveRefund,
  ): Promise<RefundRequestView> {
    const approverId = await this.approvals.approve(actor, cinemaId, dto);
    const now = this.clock.now();
    const released = await this.prisma.$transaction(async (tx) => {
      const [request] = await tx.$queryRaw<{ booking_id: string; reason: RefundReason }[]>`
        SELECT booking_id, reason::text AS reason FROM refund_requests
        WHERE id = ${requestId}::uuid AND cinema_id = ${cinemaId}::uuid AND status = 'PENDING'
        FOR UPDATE`;
      if (!request) throw requestNotFound();
      return this.execute(tx, {
        requestId,
        bookingId: request.booking_id,
        reason: request.reason,
        exceptionReason: dto.exceptionReason,
        actorId: actor.id,
        approverId,
        now,
      });
    });
    this.seatEvents.released(released.showtimeId, released.seatIds);
    return (await this.views([requestId]))[0]!;
  }

  /** The manager looks the booking up and refunds it at once (request + approval, one step). */
  async refundNow(
    actor: AuthUser,
    cinemaId: string,
    dto: CreateRefundRequest & ApproveRefund,
  ): Promise<RefundRequestView> {
    const approverId = await this.approvals.approve(actor, cinemaId, dto);
    const now = this.clock.now();
    const booking = await this.findBooking(dto.bookingCode, cinemaId);
    const { requestId, released } = await this.prisma.$transaction(async (tx) => {
      // A pending request of the same booking is decided by this refund.
      await tx.refundRequest.updateMany({
        where: { bookingId: booking.id, status: RefundStatus.PENDING },
        data: {
          status: RefundStatus.REJECTED,
          decidedById: approverId,
          decidedAt: now,
          decisionNote: 'Superseded by a refund made by the manager',
        },
      });
      const created = await tx.refundRequest.create({
        data: {
          cinemaId,
          bookingId: booking.id,
          reason: dto.reason,
          note: dto.note ?? null,
          requestedById: actor.id,
          requestedAt: now,
        },
        select: { id: true },
      });
      const result = await this.execute(tx, {
        requestId: created.id,
        bookingId: booking.id,
        reason: dto.reason,
        exceptionReason: dto.exceptionReason,
        actorId: actor.id,
        approverId,
        now,
      });
      return { requestId: created.id, released: result };
    });
    this.seatEvents.released(released.showtimeId, released.seatIds);
    return (await this.views([requestId]))[0]!;
  }

  async reject(
    actor: AuthUser,
    cinemaId: string,
    requestId: string,
    dto: RejectRefund,
  ): Promise<RefundRequestView> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const [request] = await tx.$queryRaw<{ booking_id: string }[]>`
        SELECT booking_id FROM refund_requests
        WHERE id = ${requestId}::uuid AND cinema_id = ${cinemaId}::uuid AND status = 'PENDING'
        FOR UPDATE`;
      if (!request) throw requestNotFound();
      await tx.refundRequest.update({
        where: { id: requestId },
        data: {
          status: RefundStatus.REJECTED,
          decidedById: actor.id,
          decidedAt: now,
          decisionNote: dto.note,
        },
      });
      const booking = await this.lockBooking(tx, request.booking_id);
      await this.audit(tx, AuditAction.REFUND_REJECTED, requestId, actor.id, booking, now, {
        note: dto.note,
      });
    });
    return (await this.views([requestId]))[0]!;
  }

  // ─── The refund itself ───

  private async execute(
    tx: Tx,
    input: {
      requestId: string;
      bookingId: string;
      reason: RefundReason;
      exceptionReason?: string;
      actorId: string;
      approverId: string;
      now: Date;
    },
  ): Promise<{ showtimeId: string; seatIds: string[] }> {
    const { now } = input;
    const booking = await this.lockBooking(tx, input.bookingId);
    if (!refundable(booking)) throw notRefundable(booking.status);

    const checkedIn = await tx.ticket.findFirst({
      where: { bookingId: booking.id, status: TicketStatus.CHECKED_IN },
      select: { checkedInAt: true },
      orderBy: { checkedInAt: 'asc' },
    });
    const late = booking.starts_at.getTime() <= now.getTime() || checkedIn !== null;
    const exception = late && input.reason !== RefundReason.TECHNICAL_FAULT;
    if (exception && !input.exceptionReason) {
      throw apiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        RefundErrorCode.REFUND_POLICY_VIOLATION,
        'Past the start of the showtime or checked in: give an exception reason to refund anyway',
        {
          field: 'exceptionReason',
          startsAt: booking.starts_at.toISOString(),
          checkedInAt: checkedIn?.checkedInAt?.toISOString() ?? null,
        },
      );
    }

    // The booking's one SUCCESS payment (partial unique index), locked before it changes.
    const [payment] = await tx.$queryRaw<{ id: string; provider: string; amount: number }[]>`
      SELECT id, provider::text AS provider, amount FROM payments
      WHERE booking_id = ${booking.id}::uuid AND status = 'SUCCESS' FOR UPDATE`;
    const method = !payment
      ? RefundMethod.NONE
      : COUNTER_PROVIDERS.includes(payment.provider)
        ? RefundMethod.COUNTER
        : RefundMethod.PROVIDER;
    if (payment) {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status:
            method === RefundMethod.COUNTER
              ? PaymentStatus.REFUNDED
              : PaymentStatus.REFUND_REQUIRED,
        },
      });
    }

    await tx.booking.update({
      where: { id: booking.id },
      data: { status: BookingStatus.REFUNDED },
    });
    await tx.ticket.updateMany({
      where: { bookingId: booking.id, status: { not: TicketStatus.VOID } },
      data: { status: TicketStatus.VOID },
    });
    const seats = await tx.$queryRaw<{ seat_id: string }[]>`
      UPDATE showtime_seats SET status = 'AVAILABLE', booking_id = NULL, held_until = NULL
      WHERE booking_id = ${booking.id}::uuid AND status = 'SOLD'
      RETURNING seat_id`;
    // Combos are handed out with the tickets: once the show started or a ticket was used they
    // are gone (MC-36).
    const stock = late ? new Map() : await returnConsumedStock(tx, booking.id, now);
    const points = await reversePoints(tx, booking.id, now);
    const amount = payment?.amount ?? 0;

    // UC-M08: counter money goes back from the till of whoever asked, else of whoever made the
    // refund; cash only from a till at a counter (refundTillOf).
    let posShiftId: string | null = null;
    if (method === RefundMethod.COUNTER) {
      const { requestedById } = await tx.refundRequest.findUniqueOrThrow({
        where: { id: input.requestId },
        select: { requestedById: true },
      });
      posShiftId = await refundTillOf(tx, {
        askerId: requestedById,
        actorId: input.actorId,
        cinemaId: booking.cinema_id,
        cash: payment!.provider === PaymentProvider.CASH,
        now,
        timeZone: this.config.get('CINEMA_TZ'),
      });
    }
    await tx.refundRequest.update({
      where: { id: input.requestId },
      data: {
        posShiftId,
        status: RefundStatus.APPROVED,
        decidedById: input.approverId,
        decidedAt: now,
        method,
        amount,
        paymentId: payment?.id ?? null,
        policyException: exception,
        exceptionReason: exception ? (input.exceptionReason ?? null) : null,
        pointsReversed: points,
        stockReturned: stock.size > 0,
      },
    });
    if (booking.channel !== SalesChannel.POS) {
      await writeOutboxEvent(
        tx,
        {
          type: OutboxEventType.BOOKING_CHANGED,
          aggregateId: booking.id,
          payload: {
            bookingId: booking.id,
            bookingCode: booking.code,
            userId: booking.user_id,
            showtimeId: booking.showtime_id,
            change: BookingChange.REFUNDED,
            amount,
            method: method === RefundMethod.PROVIDER ? 'qua cổng thanh toán' : 'tại quầy',
          },
        },
        now,
      );
    }
    await this.audit(
      tx,
      AuditAction.REFUND_APPROVED,
      input.requestId,
      input.actorId,
      booking,
      now,
      {
        approverId: input.approverId,
        method,
        amount,
        paymentId: payment?.id ?? null,
        policyException: exception,
        exceptionReason: exception ? (input.exceptionReason ?? null) : null,
        pointsReversed: points,
        stockReturned: stock.size > 0,
        seatIds: seats.map((seat) => seat.seat_id),
      },
    );
    return { showtimeId: booking.showtime_id, seatIds: seats.map((seat) => seat.seat_id) };
  }

  // ─── Helpers ───

  private async findBooking(code: string, cinemaId?: string): Promise<LockedBooking> {
    const [booking] = await this.prisma.$queryRaw<LockedBooking[]>`
      ${this.bookingSelect()}
      WHERE b.code = ${code.trim().toUpperCase()}
        AND (${cinemaId ?? null}::uuid IS NULL OR r.cinema_id = ${cinemaId ?? null}::uuid)`;
    if (!booking) throw bookingNotFound();
    return booking;
  }

  private async lockBooking(tx: Tx, id: string): Promise<LockedBooking> {
    const [booking] = await tx.$queryRaw<LockedBooking[]>`
      ${this.bookingSelect()} WHERE b.id = ${id}::uuid FOR UPDATE OF b`;
    if (!booking) throw bookingNotFound();
    return booking;
  }

  private bookingSelect() {
    return Prisma.sql`
      SELECT b.id, b.code, b.status::text AS status, b.review_resolved_at,
             b.channel::text AS channel, b.user_id, b.total,
             b.showtime_id, s.starts_at, s.room_id, r.cinema_id
      FROM bookings b JOIN showtimes s ON s.id = b.showtime_id JOIN rooms r ON r.id = s.room_id`;
  }

  private audit(
    tx: Tx,
    action: AuditAction,
    requestId: string,
    actorId: string,
    booking: LockedBooking,
    now: Date,
    after: Prisma.InputJsonObject,
  ) {
    return writeAuditLog(
      tx,
      {
        action,
        entityType: AuditEntity.REFUND_REQUEST,
        entityId: requestId,
        actorId,
        cinemaId: booking.cinema_id,
        note: `booking ${booking.code}`,
        before: { bookingStatus: booking.status },
        after,
      },
      now,
    );
  }

  private async views(ids: string[]): Promise<RefundRequestView[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.refundRequest.findMany({
      where: { id: { in: ids } },
      include: {
        booking: {
          select: {
            id: true,
            code: true,
            status: true,
            total: true,
            showtime: { select: { startsAt: true, movie: { select: { title: true } } } },
          },
        },
        requestedBy: { select: { fullName: true } },
        decidedBy: { select: { fullName: true } },
      },
      orderBy: { requestedAt: 'desc' },
    });
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      reason: row.reason,
      note: row.note,
      booking: {
        id: row.booking.id,
        code: row.booking.code,
        status: row.booking.status,
        total: row.booking.total,
      },
      showtime: {
        startsAt: row.booking.showtime.startsAt.toISOString(),
        movieTitle: row.booking.showtime.movie.title,
      },
      requestedBy: row.requestedBy.fullName,
      requestedAt: row.requestedAt.toISOString(),
      decidedBy: row.decidedBy?.fullName ?? null,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      decisionNote: row.decisionNote,
      method: row.method,
      amount: row.amount,
      policyException: row.policyException,
      exceptionReason: row.exceptionReason,
      pointsReversed: row.pointsReversed,
      stockReturned: row.stockReturned,
    }));
  }
}
