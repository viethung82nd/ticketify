import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  Audience,
  audienceDiscount,
  BookingErrorCode,
  BookingStatus,
  ExchangeErrorCode,
  type ExchangeRequest,
  type ExchangeResult,
  orphanSeats,
  PaymentProvider,
  PaymentStatus,
  SalesChannel,
  seatLabel,
  ShowtimeErrorCode,
  TicketStatus,
} from '@ticketify/shared';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { apiException } from '../../common/errors/api-error';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { AppConfig } from '../../config/app-config.service';
import { ClockService } from '../../infra/clock/clock.service';
import { OutboxEventType, writeOutboxEvent } from '../../infra/outbox/outbox-events';
import { BookingChange } from '../../infra/outbox/outbox-payloads';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { bookingCode } from '../bookings/booking-rules';
import { TicketCodes } from '../payment/seat-settlement';
import { cashTillOf, openShiftOf } from './pos-shift-link';
import { SeatEvents } from '../realtime/seat-events';
import { ManagerApprovalService } from './manager-approval.service';

type Tx = Prisma.TransactionClient;

const fail = (status: HttpStatus, code: string, message: string, details?: object) =>
  apiException(status, code, message, details);

interface OldBooking {
  id: string;
  code: string;
  status: BookingStatus;
  channel: SalesChannel;
  user_id: string;
  customer_phone: string | null;
  total: number;
  showtime_id: string;
  cinema_id: string;
}

type Outcome = ExchangeResult & {
  released: { showtime_id: string; seat_id: string }[];
  sold: { showtimeId: string; seatIds: string[] } | null;
};

interface NewSeat {
  seat_id: string;
  row: string;
  number: number;
  status: string;
  booking_id: string | null;
  price: number;
  member_price: number | null;
}

/**
 * UC-M05: the manager moves a paid booking, not checked in, to other seats and/or another showtime
 * of the same cinema (MC-13). Never an edit in place: the old booking → EXCHANGED, its tickets VOID
 * and seats released; a new CONFIRMED booking (same customer and channel) gets the new seats and
 * new ticket codes; \`booking_exchanges\` links them.
 *
 * Money: the old value is what was paid for the seats (total − combos); each new seat takes the
 * audience of the old seat it replaces (UC-S04 discount kept) and the member price online.
 * Δ = new − old; Δ > 0 is collected at the counter (CASH / CARD_POS payment on the new booking);
 * Δ ≤ 0 keeps the value (nothing given back). The new booking's total is what it collected, so
 * revenue = old payment + Δ (reports count EXCHANGED and CONFIRMED, MC-14).
 *
 * Locks: the old booking FOR UPDATE, then the target showtime's seats FOR UPDATE in seat order
 * (as holds), then the old seats.
 */
@Injectable()
export class ExchangesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly approvals: ManagerApprovalService,
    private readonly ticketCodes: TicketCodes,
    private readonly seatEvents: SeatEvents,
    private readonly config: AppConfig,
  ) {}

  async exchange(actor: AuthUser, cinemaId: string, dto: ExchangeRequest): Promise<ExchangeResult> {
    const approverId = dto.dryRun
      ? actor.id
      : await this.approvals.approve(actor, cinemaId, { managerPin: dto.managerPin ?? '' });
    const now = this.clock.now();
    const outcome = await this.prisma.$transaction(async (tx) => {
      const old = await this.lockOld(tx, cinemaId, dto.bookingCode);
      if (old.status !== BookingStatus.CONFIRMED) {
        throw fail(
          HttpStatus.CONFLICT,
          ExchangeErrorCode.BOOKING_NOT_EXCHANGEABLE,
          `Only a paid (CONFIRMED) booking can be exchanged; this one is ${old.status}`,
        );
      }
      const scanned = await tx.ticket.findFirst({
        where: { bookingId: old.id, status: TicketStatus.CHECKED_IN },
        select: { checkedInAt: true },
      });
      if (scanned) {
        throw fail(
          HttpStatus.CONFLICT,
          ExchangeErrorCode.TICKET_CHECKED_IN,
          'A ticket of this booking was already scanned at the door',
          { checkedInAt: scanned.checkedInAt?.toISOString() ?? null },
        );
      }
      const oldSeats = await tx.$queryRaw<
        { seat_id: string; row: string; number: number; audience: Audience }[]
      >`
        SELECT bs.seat_id, s.row, s.number, bs.audience::text AS audience
        FROM booking_seats bs JOIN seats s ON s.id = bs.seat_id
        WHERE bs.booking_id = ${old.id}::uuid ORDER BY s.row, s.number`;
      const seatIds = [...new Set(dto.seatIds)];
      if (seatIds.length !== oldSeats.length) {
        throw fail(
          HttpStatus.UNPROCESSABLE_ENTITY,
          ExchangeErrorCode.SEAT_COUNT_MISMATCH,
          `Pick ${oldSeats.length} seat(s), one per ticket`,
          { field: 'seatIds', expected: oldSeats.length },
        );
      }

      const [target] = await tx.$queryRaw<{ id: string; starts_at: Date; status: string }[]>`
        SELECT s.id, s.starts_at, s.status::text AS status
        FROM showtimes s JOIN rooms r ON r.id = s.room_id
        WHERE s.id = ${dto.showtimeId}::uuid AND r.cinema_id = ${cinemaId}::uuid
        FOR KEY SHARE OF s`;
      if (!target || target.status !== 'SCHEDULED') {
        throw fail(
          HttpStatus.NOT_FOUND,
          ShowtimeErrorCode.SHOWTIME_NOT_FOUND,
          'Showtime not found',
        );
      }
      if (target.starts_at.getTime() <= now.getTime()) {
        throw fail(
          HttpStatus.CONFLICT,
          ShowtimeErrorCode.SHOWTIME_STARTED,
          'The showtime has started',
        );
      }
      const picked = await tx.$queryRaw<NewSeat[]>`
        SELECT ss.seat_id, s.row, s.number, ss.status::text AS status, ss.booking_id,
               ss.price, ss.member_price
        FROM showtime_seats ss JOIN seats s ON s.id = ss.seat_id
        WHERE ss.showtime_id = ${target.id}::uuid AND ss.seat_id = ANY(${seatIds}::uuid[])
        ORDER BY ss.seat_id
        FOR UPDATE OF ss`;
      // Free now, or already this booking's (a seat change within the same showtime).
      const usable = (seat: NewSeat) =>
        seat.status === 'AVAILABLE' || (seat.status === 'SOLD' && seat.booking_id === old.id);
      const unusable = picked.filter((seat) => !usable(seat));
      if (picked.length !== seatIds.length || unusable.length > 0) {
        throw fail(
          HttpStatus.CONFLICT,
          ExchangeErrorCode.SEATS_NOT_AVAILABLE,
          'Some of the new seats are not free',
          { seatLabels: unusable.map((seat) => seatLabel(seat)) },
        );
      }

      // 2a: single empty seats the move would leave in the target rows.
      const rows = await tx.$queryRaw<{ id: string; row: string; number: number; free: boolean }[]>`
        SELECT s.id, s.row, s.number,
               (ss.status = 'AVAILABLE' OR ss.booking_id = ${old.id}::uuid
                OR (ss.status = 'HELD' AND ss.held_until <= ${now})) AS free
        FROM showtime_seats ss JOIN seats s ON s.id = ss.seat_id
        WHERE ss.showtime_id = ${target.id}::uuid
          AND s.row IN (SELECT DISTINCT s2.row FROM seats s2 WHERE s2.id = ANY(${seatIds}::uuid[]))`;
      const orphanSeatLabels = orphanSeats(rows, seatIds).map((seat) => seatLabel(seat));
      if (orphanSeatLabels.length > 0 && !dto.orphanOverrideReason && !dto.dryRun) {
        throw fail(
          HttpStatus.UNPROCESSABLE_ENTITY,
          ExchangeErrorCode.ORPHAN_SEAT,
          'The new seats leave single empty seats: give a reason to confirm anyway',
          { seatLabels: orphanSeatLabels },
        );
      }

      // Money.
      const [combos] = await tx.$queryRaw<{ amount: number }[]>`
        SELECT coalesce(sum(unit_price * quantity), 0)::int AS amount
        FROM booking_combos WHERE booking_id = ${old.id}::uuid`;
      const oldValue = Math.max(old.total - (combos?.amount ?? 0), 0);
      const ordered = seatIds.map((id) => picked.find((seat) => seat.seat_id === id)!);
      const online = old.channel !== SalesChannel.POS;
      const lines = ordered.map((seat, index) => {
        const face = online ? (seat.member_price ?? seat.price) : seat.price;
        const audience = oldSeats[index]?.audience ?? Audience.ADULT;
        return { seat, price: face, audience, discount: audienceDiscount(face, audience) };
      });
      const newValue = lines.reduce((sum, line) => sum + line.price - line.discount, 0);
      const delta = newValue - oldValue;
      const toCollect = Math.max(delta, 0);
      const base = {
        oldBooking: { id: old.id, code: old.code },
        oldValue,
        newValue,
        delta,
        toCollect,
        orphanSeatLabels,
      };
      if (dto.dryRun) {
        const preview: Outcome = {
          ...base,
          dryRun: true,
          newBooking: null,
          change: null,
          ticketCodes: [],
          released: [],
          sold: null,
        };
        return preview;
      }

      let change: number | null = null;
      if (toCollect > 0) {
        if (!dto.paymentMethod) {
          throw fail(
            HttpStatus.UNPROCESSABLE_ENTITY,
            ExchangeErrorCode.PAYMENT_REQUIRED,
            'The new seats cost more: collect the difference (CASH or CARD_POS)',
            { field: 'paymentMethod', toCollect },
          );
        }
        if (dto.paymentMethod === PaymentProvider.CASH) {
          if (dto.cashReceived === undefined || dto.cashReceived < toCollect) {
            throw fail(
              HttpStatus.UNPROCESSABLE_ENTITY,
              ExchangeErrorCode.CASH_NOT_ENOUGH,
              'The cash received does not cover the difference',
              { toCollect },
            );
          }
          change = dto.cashReceived - toCollect;
        }
      }

      // Old booking out: tickets VOID, its seats released (the new ones may include some of them).
      await tx.booking.update({ where: { id: old.id }, data: { status: BookingStatus.EXCHANGED } });
      await tx.ticket.updateMany({
        where: { bookingId: old.id, status: { not: TicketStatus.VOID } },
        data: { status: TicketStatus.VOID },
      });
      const released = await tx.$queryRaw<{ showtime_id: string; seat_id: string }[]>`
        UPDATE showtime_seats SET status = 'AVAILABLE', booking_id = NULL, held_until = NULL
        WHERE booking_id = ${old.id}::uuid AND status = 'SOLD'
        RETURNING showtime_id, seat_id`;

      // New booking in.
      const subtotal = lines.reduce((sum, line) => sum + line.price, 0) + (combos?.amount ?? 0);
      const created = await tx.booking.create({
        data: {
          code: bookingCode(),
          userId: old.user_id,
          showtimeId: target.id,
          status: BookingStatus.CONFIRMED,
          channel: old.channel,
          customerPhone: old.customer_phone,
          subtotal,
          discount: subtotal - toCollect,
          total: toCollect,
          expiresAt: now,
          holdUntil: now,
          confirmedAt: now,
          idempotencyKey: `exchange:${randomUUID()}`,
          requestHash: `exchange:${old.id}`,
          createdAt: now,
        },
        select: { id: true, code: true },
      });
      // A seat already this booking's was just released; claim the new seats only if still free.
      const sold = await tx.$executeRaw`
        UPDATE showtime_seats SET status = 'SOLD', booking_id = ${created.id}::uuid, held_until = NULL
        WHERE showtime_id = ${target.id}::uuid AND seat_id = ANY(${seatIds}::uuid[])
          AND status = 'AVAILABLE'`;
      if (sold !== seatIds.length) {
        throw fail(
          HttpStatus.CONFLICT,
          ExchangeErrorCode.SEATS_NOT_AVAILABLE,
          'Some seats are not free',
        );
      }
      await tx.bookingSeat.createMany({
        data: lines.map((line) => ({
          bookingId: created.id,
          showtimeId: target.id,
          seatId: line.seat.seat_id,
          price: line.price,
          audience: line.audience,
          audienceDiscount: line.discount,
        })),
      });
      const ticketCodes = lines.map(() => this.ticketCodes.next());
      await tx.ticket.createMany({
        data: lines.map((line, index) => ({
          bookingId: created.id,
          showtimeId: target.id,
          seatId: line.seat.seat_id,
          code: ticketCodes[index]!,
          createdAt: now,
        })),
      });
      // The combos go with the customer (their stock was taken by the old booking).
      await tx.$executeRaw`
        INSERT INTO booking_combos (id, booking_id, combo_id, combo_name, unit_price, quantity)
        SELECT gen_random_uuid(), ${created.id}::uuid, combo_id, combo_name, unit_price, quantity
        FROM booking_combos WHERE booking_id = ${old.id}::uuid`;

      let paymentId: string | null = null;
      if (toCollect > 0) {
        const payment = await tx.payment.create({
          data: {
            bookingId: created.id,
            provider: dto.paymentMethod!,
            txnRef: `EXC-${created.code}`,
            amount: toCollect,
            // UC-M08: collected at the counter by whoever made the exchange; cash only into
            // their till at a counter.
            posShiftId:
              dto.paymentMethod === PaymentProvider.CASH
                ? await cashTillOf(
                    tx,
                    actor.id,
                    cinemaId,
                    now,
                    this.config.get('CINEMA_TZ'),
                    'Thu tiền mặt cần một ca quầy đang mở. Hãy mở ca tại một quầy rồi thử lại.',
                  )
                : await openShiftOf(tx, actor.id, cinemaId, now, this.config.get('CINEMA_TZ')),
            status: PaymentStatus.SUCCESS,
            processedAt: now,
            rawPayload: {
              exchangeOf: old.code,
              staffId: actor.id,
              cashReceived: dto.cashReceived ?? null,
            },
            createdAt: now,
          },
          select: { id: true },
        });
        paymentId = payment.id;
      }
      await tx.bookingExchange.create({
        data: {
          cinemaId,
          oldBookingId: old.id,
          newBookingId: created.id,
          oldValue,
          newValue,
          delta,
          collected: toCollect,
          paymentId,
          approvedById: approverId,
          orphanOverrideReason:
            orphanSeatLabels.length > 0 ? (dto.orphanOverrideReason ?? null) : null,
          createdAt: now,
        },
      });
      if (old.channel !== SalesChannel.POS) {
        await writeOutboxEvent(
          tx,
          {
            type: OutboxEventType.BOOKING_CHANGED,
            aggregateId: old.id,
            payload: {
              bookingId: old.id,
              bookingCode: old.code,
              userId: old.user_id,
              showtimeId: old.showtime_id,
              change: BookingChange.EXCHANGED,
              previous: created.code,
            },
          },
          now,
        );
      }
      await writeAuditLog(
        tx,
        {
          action: AuditAction.BOOKING_EXCHANGED,
          entityType: AuditEntity.BOOKING,
          entityId: old.id,
          actorId: actor.id,
          cinemaId,
          note: `booking ${old.code} → ${created.code}`,
          before: { status: old.status, showtimeId: old.showtime_id },
          after: {
            newBookingId: created.id,
            showtimeId: target.id,
            seatIds,
            approverId,
            oldValue,
            newValue,
            delta,
            collected: toCollect,
            orphanSeatLabels,
            orphanOverrideReason: dto.orphanOverrideReason ?? null,
          },
        },
        now,
      );
      const done: Outcome = {
        ...base,
        dryRun: false,
        newBooking: created,
        change,
        ticketCodes,
        released,
        sold: { showtimeId: target.id, seatIds },
      };
      return done;
    });

    const { released, sold, ...result } = outcome;
    const byShowtime = new Map<string, string[]>();
    for (const row of released) {
      byShowtime.set(row.showtime_id, [...(byShowtime.get(row.showtime_id) ?? []), row.seat_id]);
    }
    for (const [showtimeId, ids] of byShowtime) this.seatEvents.released(showtimeId, ids);
    if (sold) this.seatEvents.sold(sold.showtimeId, sold.seatIds);
    return result;
  }

  private async lockOld(tx: Tx, cinemaId: string, code: string): Promise<OldBooking> {
    const [booking] = await tx.$queryRaw<OldBooking[]>`
      SELECT b.id, b.code, b.status::text AS status, b.channel::text AS channel, b.user_id,
             b.customer_phone, b.total, b.showtime_id, r.cinema_id
      FROM bookings b JOIN showtimes s ON s.id = b.showtime_id JOIN rooms r ON r.id = s.room_id
      WHERE b.code = ${code.trim().toUpperCase()} AND r.cinema_id = ${cinemaId}::uuid
      FOR UPDATE OF b`;
    if (!booking) {
      throw fail(HttpStatus.NOT_FOUND, BookingErrorCode.BOOKING_NOT_FOUND, 'Booking not found');
    }
    return booking;
  }
}
