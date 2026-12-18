import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AdminUserErrorCode,
  BookingErrorCode,
  CinemaErrorCode,
  CinemaStatus,
  type ConcessionOrder,
  type ConcessionRequest,
  PosPaymentMethod,
  StaffErrorCode,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import { roomsInScope, type ScopedActor } from '../../common/room-scope';
import type { Prisma } from '../../generated/prisma/client';
import { AppConfig } from '../../config/app-config.service';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { bookingCode } from '../bookings/booking-rules';
import { requireOpenShift } from '../cinema-ops/pos-shift-link';
import { stockNeedsOf, takeStock } from '../combos/combo-stock';

type Tx = Prisma.TransactionClient;

const ORDER_INCLUDE = {
  items: { orderBy: { id: 'asc' } },
  staff: { select: { fullName: true } },
} satisfies Prisma.ConcessionOrderInclude;
type OrderRow = Prisma.ConcessionOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

const toView = (order: OrderRow): ConcessionOrder => ({
  id: order.id,
  code: order.code,
  items: order.items.map((item) => ({
    comboId: item.comboId,
    name: item.comboName,
    unitPrice: item.unitPrice,
    quantity: item.quantity,
    amount: item.unitPrice * item.quantity,
  })),
  total: order.total,
  method: order.method as PosPaymentMethod,
  cashReceived: order.cashReceived,
  change: order.cashReceived === null ? null : order.cashReceived - order.total,
  cashierName: order.staff.fullName,
  createdAt: order.createdAt.toISOString(),
});

const hashOf = (request: ConcessionRequest): string =>
  createHash('sha256')
    .update(
      JSON.stringify({
        cinemaId: request.cinemaId,
        items: [...request.items].sort((a, b) => a.comboId.localeCompare(b.comboId)),
        method: request.method,
        cashReceived: request.cashReceived ?? null,
      }),
    )
    .digest('hex');

/**
 * Snacks sold on their own at the counter (UC-S02). The stock the combos are made of is taken in
 * the order's own transaction, with the same conditional updates in product order as a booking
 * hold, so the counter and online customers can never both get the last units.
 */
@Injectable()
export class ConcessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly config: AppConfig,
  ) {}

  /** Same key and same request: the order made the first time. Same key, other request: 422. */
  sell(
    actor: ScopedActor,
    idempotencyKey: string,
    request: ConcessionRequest,
  ): Promise<ConcessionOrder> {
    const staffId = actor.id;
    return this.prisma.$transaction(async (tx) => {
      // Two presses with one key run one after the other: the second finds the first's order.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${staffId}::text || ${idempotencyKey}))`;
      const hash = hashOf(request);
      const existing = await tx.concessionOrder.findUnique({
        where: { staffId_idempotencyKey: { staffId, idempotencyKey } },
        include: ORDER_INCLUDE,
      });
      if (existing) {
        if (existing.requestHash !== hash) {
          throw apiException(
            HttpStatus.UNPROCESSABLE_ENTITY,
            BookingErrorCode.IDEMPOTENCY_KEY_REUSED,
            'This Idempotency-Key was used for another order',
          );
        }
        return toView(existing);
      }
      await this.assertCinemaOnDuty(tx, actor, request.cinemaId);
      return toView(await this.create(tx, staffId, idempotencyKey, hash, request));
    });
  }

  /**
   * The counter sells from the stock of the cinema the staff works at (a POS_STAFF: their cinema;
   * ADMIN works everywhere), and only while that cinema is open.
   */
  private async assertCinemaOnDuty(tx: Tx, actor: ScopedActor, cinemaId: string): Promise<void> {
    const cinema = await tx.cinema.findUnique({
      where: { id: cinemaId },
      select: { status: true },
    });
    if (!cinema) {
      throw apiException(
        HttpStatus.NOT_FOUND,
        CinemaErrorCode.CINEMA_NOT_FOUND,
        'Cinema not found',
      );
    }
    const rooms = await roomsInScope(tx, actor);
    if (
      rooms !== 'ALL' &&
      (await tx.room.count({ where: { id: { in: rooms }, cinemaId } })) === 0
    ) {
      throw apiException(
        HttpStatus.FORBIDDEN,
        AdminUserErrorCode.ROOM_OUT_OF_SCOPE,
        'None of your rooms is in this cinema',
      );
    }
    if (cinema.status !== CinemaStatus.ACTIVE) {
      throw apiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        CinemaErrorCode.CINEMA_INACTIVE,
        'This cinema is not taking orders',
      );
    }
  }

  private async create(
    tx: Tx,
    staffId: string,
    idempotencyKey: string,
    hash: string,
    request: ConcessionRequest,
  ): Promise<OrderRow> {
    const now = this.clock.now();
    const ids = request.items.map((item) => item.comboId);
    const combos = await tx.combo.findMany({
      where: { id: { in: ids }, isActive: true },
      select: { id: true, name: true, price: true },
    });
    const byId = new Map(combos.map((combo) => [combo.id, combo]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      throw apiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        BookingErrorCode.COMBO_NOT_AVAILABLE,
        'Some combos do not exist or are not on sale',
        { comboIds: missing },
      );
    }
    const total = request.items.reduce(
      (sum, item) => sum + byId.get(item.comboId)!.price * item.quantity,
      0,
    );
    const cash = request.method === PosPaymentMethod.CASH ? request.cashReceived : undefined;
    if (request.method === PosPaymentMethod.CASH && (cash === undefined || cash < total)) {
      throw apiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        StaffErrorCode.CASH_NOT_ENOUGH,
        'The cash received does not cover the total',
        { total },
      );
    }

    // UC-M08: checked before any stock moves; the money goes into this seller's open shift.
    const posShiftId = await requireOpenShift(
      tx,
      staffId,
      request.cinemaId,
      now,
      this.config.get('CINEMA_TZ'),
    );
    const code = bookingCode();
    const needs = await stockNeedsOf(tx, request.items);
    const short = await takeStock(tx, request.cinemaId, needs, now, code);
    if (short.length > 0) {
      throw apiException(
        HttpStatus.CONFLICT,
        BookingErrorCode.COMBO_OUT_OF_STOCK,
        'Not enough stock left for the combos requested',
        { productIds: short },
      );
    }

    return tx.concessionOrder.create({
      data: {
        code,
        staffId,
        cinemaId: request.cinemaId,
        idempotencyKey,
        requestHash: hash,
        method: request.method,
        total,
        cashReceived: cash ?? null,
        createdAt: now,
        posShiftId,
        items: {
          create: request.items.map((item) => ({
            comboId: item.comboId,
            comboName: byId.get(item.comboId)!.name,
            unitPrice: byId.get(item.comboId)!.price,
            quantity: item.quantity,
          })),
        },
      },
      include: ORDER_INCLUDE,
    });
  }
}
