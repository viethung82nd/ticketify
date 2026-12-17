import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  BookingStatus,
  orphanSeats,
  PaymentProvider,
  type PosCheckoutRequest,
  type PosCheckoutResult,
  type PosPaymentMethod,
  SalesChannel,
  seatLabel,
  StaffErrorCode,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import { assertRoomInScope, type ScopedActor } from '../../common/room-scope';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { AppConfig } from '../../config/app-config.service';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BookingService, type HoldResult } from '../bookings/booking.service';
import { BookingViews } from '../bookings/booking-views';
import { settlePayment } from '../payment/confirm-payment';
import { TicketCodes } from '../payment/seat-settlement';
import { SeatEvents } from '../realtime/seat-events';
import { ManagerApprovalService } from '../cinema-ops/manager-approval.service';
import { requireOpenShift } from '../cinema-ops/pos-shift-link';

type Tx = Prisma.TransactionClient;

export interface PosHoldInput {
  showtimeId: string;
  seatIds: readonly string[];
  comboItems: readonly { comboId: string; quantity: number }[];
  customerPhone: string | null;
  idempotencyKey: string;
}

interface PosBookingRow {
  id: string;
  code: string;
  status: BookingStatus;
  showtime_id: string;
  room_id: string;
  cinema_id: string;
  subtotal: number;
  discount: number;
  total: number;
}

/** What the payment row of a counter sale keeps besides the amount (`raw_payload`). */
interface CounterPayload {
  method: PosPaymentMethod;
  cashReceived: number | null;
  change: number | null;
  staffId: string;
}

const CHECKOUT_TX = { maxWait: 5_000, timeout: 15_000 } as const;

const notFound = () =>
  apiException(
    HttpStatus.NOT_FOUND,
    StaffErrorCode.POS_BOOKING_NOT_FOUND,
    'No counter booking of yours has this id',
  );
const notPayable = (reason: string) =>
  apiException(HttpStatus.CONFLICT, StaffErrorCode.POS_BOOKING_NOT_PAYABLE, reason);

/**
 * The counter (UC-S01): a counter booking is an ordinary booking (`channel = POS`) owned by the
 * member of staff, so seats go through the very same hold as online (Postgres decides who gets a
 * seat, whoever asks first). Every seat sells at its locked price (UC-S04 audience discounts were
 * dropped in 12/2026). Checkout records the money into the seller's open shift in one transaction
 * and confirms through `settlePayment`, the path every gateway takes.
 */
@Injectable()
export class PosService {
  private readonly logger = new Logger(PosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly bookings: BookingService,
    private readonly views: BookingViews,
    private readonly seatEvents: SeatEvents,
    private readonly ticketCodes: TicketCodes,
    private readonly approvals: ManagerApprovalService,
    private readonly config: AppConfig,
  ) {}

  async hold(actor: ScopedActor, input: PosHoldInput): Promise<HoldResult> {
    const showtime = await this.prisma.showtime.findUnique({
      where: { id: input.showtimeId },
      select: { roomId: true, room: { select: { cinemaId: true } } },
    });
    // Unknown showtime: let the hold answer SHOWTIME_NOT_FOUND as it always does.
    if (showtime) {
      await assertRoomInScope(this.prisma, actor, showtime.roomId);
      // No seat is held for a sale that could not be paid: the shift is checked again at checkout.
      await this.prisma.$transaction((tx) =>
        requireOpenShift(
          tx,
          actor.id,
          showtime.room.cinemaId,
          this.clock.now(),
          this.config.get('CINEMA_TZ'),
        ),
      );
    }
    return this.bookings.hold({
      userId: actor.id,
      showtimeId: input.showtimeId,
      seatIds: input.seatIds,
      comboItems: input.comboItems,
      voucherCode: null,
      idempotencyKey: input.idempotencyKey,
      channel: SalesChannel.POS,
      customerPhone: input.customerPhone,
    });
  }

  async cancel(actor: ScopedActor, bookingId: string): Promise<void> {
    await this.bookings.cancel(actor.id, bookingId);
  }

  /**
   * Takes the customer's money for a held counter booking. Pressing the button twice is safe: a
   * booking already confirmed comes back as it is, with the change worked out the first time.
   */
  async checkout(
    actor: ScopedActor,
    bookingId: string,
    request: PosCheckoutRequest,
  ): Promise<PosCheckoutResult> {
    // UC-M06: a special discount is approved by the cinema's manager before anything is locked.
    let approverId: string | null = null;
    if (request.managerDiscount) {
      const owned = await this.prisma.booking.findFirst({
        where: { id: bookingId, userId: actor.id, channel: SalesChannel.POS },
        select: { showtime: { select: { room: { select: { cinemaId: true } } } } },
      });
      if (!owned) throw notFound();
      approverId = await this.approvals.approve(
        actor,
        owned.showtime.room.cinemaId,
        request.managerDiscount,
      );
    }
    const result = await this.prisma.$transaction(
      (tx) => this.checkoutInTransaction(tx, actor, bookingId, request, approverId),
      CHECKOUT_TX,
    );
    if (result.sold) this.seatEvents.sold(result.sold.showtimeId, result.sold.seatIds);
    return {
      booking: await this.views.byId(bookingId),
      method: result.payload.method,
      cashReceived: result.payload.cashReceived,
      change: result.payload.change,
    };
  }

  private async checkoutInTransaction(
    tx: Tx,
    actor: ScopedActor,
    bookingId: string,
    request: PosCheckoutRequest,
    approverId: string | null = null,
  ): Promise<{ payload: CounterPayload; sold: { showtimeId: string; seatIds: string[] } | null }> {
    const now = this.clock.now();

    // The booking row first, as every payment flow locks it (after its payment, which a counter
    // booking does not have yet: no other flow can be waiting on it).
    const [booking] = await tx.$queryRaw<PosBookingRow[]>`
      SELECT b.id, b.code, b.status::text AS status, b.showtime_id, s.room_id, r.cinema_id,
             b.subtotal, b.discount, b.total
      FROM bookings b JOIN showtimes s ON s.id = b.showtime_id JOIN rooms r ON r.id = s.room_id
      WHERE b.id = ${bookingId}::uuid AND b.user_id = ${actor.id}::uuid AND b.channel = 'POS'
      FOR UPDATE OF b`;
    if (!booking) throw notFound();
    await assertRoomInScope(tx, actor, booking.room_id);

    if (booking.status === BookingStatus.CONFIRMED) {
      return { payload: await this.paidPayload(tx, booking.id), sold: null };
    }
    if (booking.status !== BookingStatus.PENDING) {
      throw notPayable('The hold is over: hold the seats again');
    }

    // UC-M08: the money goes into this seller's open shift at the booking's cinema.
    const posShiftId = await requireOpenShift(
      tx,
      actor.id,
      booking.cinema_id,
      now,
      this.config.get('CINEMA_TZ'),
    );
    const beforeSpecial = booking.subtotal - booking.discount;
    const special = request.managerDiscount?.amount ?? 0;
    if (special > beforeSpecial) {
      throw apiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        StaffErrorCode.DISCOUNT_TOO_LARGE,
        'The special discount is larger than the amount to pay',
        { field: 'managerDiscount.amount', max: beforeSpecial },
      );
    }
    const total = beforeSpecial - special;
    const payload = this.payloadOf(request, total, actor.id);
    if (special > 0 && request.managerDiscount && approverId) {
      await writeAuditLog(
        tx,
        {
          action: AuditAction.POS_DISCOUNT_APPROVED,
          entityType: AuditEntity.BOOKING,
          entityId: booking.id,
          actorId: actor.id,
          note: request.managerDiscount.reason,
          before: { total: beforeSpecial },
          after: { total, discount: special, approverId },
        },
        now,
      );
    }

    await this.checkOrphans(tx, actor, booking, request.orphanOverrideReason, now);

    if (special > 0) {
      await tx.$executeRaw`
        UPDATE bookings
        SET discount = discount + ${special}, manager_discount = ${special}, total = ${total},
            updated_at = ${now}
        WHERE id = ${booking.id}::uuid`;
    }

    const txnRef = `POS-${booking.code}`;
    await tx.payment.create({
      data: {
        bookingId: booking.id,
        provider: request.method,
        txnRef,
        amount: total,
        createdAt: now,
        posShiftId,
      },
      select: { id: true },
    });
    const settled = await settlePayment(tx, {
      provider: request.method,
      txnRef,
      report: {
        amount: String(total),
        paid: true,
        responseCode: null,
        transactionStatus: null,
        bankCode: null,
        transactionNo: null,
        raw: { ...payload },
      },
      now,
      ticketCode: () => this.ticketCodes.next(),
    });
    // Anything but a confirmation (seats lost, showtime over) rolls the whole sale back: no money
    // is recorded for a ticket the customer does not get.
    if (settled.outcome !== 'confirmed') {
      this.logger.warn(`Counter checkout of ${booking.code} refused: ${settled.outcome}`);
      throw notPayable('The seats of this hold can no longer be sold: hold them again');
    }
    return { payload, sold: { showtimeId: settled.showtimeId, seatIds: settled.seatIds } };
  }

  private payloadOf(request: PosCheckoutRequest, total: number, staffId: string): CounterPayload {
    if (request.method === PaymentProvider.CARD_POS) {
      return { method: request.method, cashReceived: null, change: null, staffId };
    }
    const cash = request.cashReceived;
    if (cash === undefined || cash < total) {
      throw apiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        StaffErrorCode.CASH_NOT_ENOUGH,
        'The cash received does not cover the total',
        { total },
      );
    }
    return { method: request.method, cashReceived: cash, change: cash - total, staffId };
  }

  /** What the first checkout recorded, for a second press of the button. */
  private async paidPayload(tx: Tx, bookingId: string): Promise<CounterPayload> {
    const payment = await tx.payment.findFirst({
      where: { bookingId, status: 'SUCCESS' },
      select: { rawPayload: true },
    });
    return payment?.rawPayload as unknown as CounterPayload;
  }

  /**
   * S8: a sale that leaves a single empty seat in a row needs a reason, written to the audit log
   * in this transaction. The rows are read as they are now; the booking's own seats count as sold.
   */
  private async checkOrphans(
    tx: Tx,
    actor: ScopedActor,
    booking: PosBookingRow,
    reason: string | undefined,
    now: Date,
  ): Promise<void> {
    const rows = await tx.$queryRaw<
      { id: string; row: string; number: number; free: boolean; mine: boolean }[]
    >`
      SELECT s.id, s.row, s.number,
             (ss.status = 'AVAILABLE' OR (ss.status = 'HELD' AND ss.held_until <= ${now})) AS free,
             (ss.booking_id = ${booking.id}::uuid) AS mine
      FROM showtime_seats ss JOIN seats s ON s.id = ss.seat_id
      WHERE ss.showtime_id = ${booking.showtime_id}::uuid
        AND s.row IN (SELECT s2.row FROM booking_seats bs JOIN seats s2 ON s2.id = bs.seat_id
                      WHERE bs.booking_id = ${booking.id}::uuid)`;
    const mine = rows.filter((seat) => seat.mine).map((seat) => seat.id);
    const orphans = orphanSeats(rows, mine);
    if (orphans.length === 0) return;
    const seatLabels = orphans.map(seatLabel);
    const note = reason?.trim();
    if (!note) {
      throw apiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        StaffErrorCode.ORPHAN_SEAT,
        'This sale leaves single empty seats: give a reason to sell anyway',
        { seatLabels },
      );
    }
    await writeAuditLog(
      tx,
      {
        action: AuditAction.ORPHAN_SEAT_OVERRIDE,
        entityType: AuditEntity.BOOKING,
        entityId: booking.id,
        actorId: actor.id,
        note,
        before: {},
        after: { seatLabels },
      },
      now,
    );
  }
}
