import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ComboErrorCode,
  INVENTORY_LIMITS,
  InventoryErrorCode,
  type InventoryItem,
  type InventoryMovement,
  type InventorySettings,
  type InventoryTransactionView,
  ManualInventoryType,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';

type Tx = Prisma.TransactionClient;

const byName = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });

const productNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, ComboErrorCode.PRODUCT_NOT_FOUND, 'Product not found');

/**
 * UC-M07: the snack stock of one cinema (the path's, checked by CinemaAccessGuard). Every
 * quantity change is a delta applied by one conditional UPDATE on the locked row, as the admin's
 * (UC-A04), so a manual move never undoes a concurrent sale. The history row is written by the
 * trigger `product_stocks_history` from the transaction-local settings set here (MC-23).
 */
@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async list(cinemaId: string): Promise<InventoryItem[]> {
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        name: string;
        is_active: boolean;
        quantity: number | null;
        min_quantity: number | null;
        sale_paused: boolean | null;
        reserved: number;
      }[]
    >`
      SELECT p.id, p.name, p.is_active, s.quantity, s.min_quantity, s.sale_paused,
             COALESCE((
               SELECT sum(sr.quantity)::int FROM booking_stock_reservations sr
               JOIN bookings b ON b.id = sr.booking_id
               JOIN showtimes st ON st.id = b.showtime_id
               JOIN rooms r ON r.id = st.room_id
               WHERE sr.status = 'RESERVED' AND sr.product_id = p.id
                 AND r.cinema_id = ${cinemaId}::uuid), 0) AS reserved
      FROM products p
      LEFT JOIN product_stocks s ON s.product_id = p.id AND s.cinema_id = ${cinemaId}::uuid`;
    return rows
      .map((row) => {
        const stockQuantity = row.quantity ?? 0;
        const minQuantity = row.min_quantity ?? 0;
        return {
          productId: row.id,
          name: row.name,
          isActive: row.is_active,
          stockQuantity,
          reservedQuantity: row.reserved,
          minQuantity,
          lowStock: stockQuantity <= minQuantity,
          salePaused: row.sale_paused ?? false,
        };
      })
      .sort((a, b) => byName.compare(a.name, b.name));
  }

  /**
   * A receipt, an adjustment after a count, or a write-off. Taking the stock below 0 is refused
   * (3a: 422 STOCK_INSUFFICIENT with what the system has, to recount first).
   */
  async move(actorId: string, cinemaId: string, dto: InventoryMovement): Promise<InventoryItem> {
    const delta = signedDelta(dto);
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await this.assertProduct(tx, dto.productId);
      await this.describe(tx, { type: dto.type, reason: dto.reason, actorId });
      // A cinema without a row has 0: make the row (quietly: 0 is no change), then one conditional
      // UPDATE that checks and changes the locked row.
      await this.ensureRow(tx, dto.productId, cinemaId, now);
      const updated = await tx.$executeRaw`
        UPDATE product_stocks SET quantity = quantity + ${delta}, updated_at = ${now}
        WHERE product_id = ${dto.productId}::uuid AND cinema_id = ${cinemaId}::uuid
          AND quantity + ${delta} >= 0`;
      if (updated === 0) {
        const row = await tx.productStock.findUnique({
          where: { productId_cinemaId: { productId: dto.productId, cinemaId } },
          select: { quantity: true },
        });
        throw apiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          InventoryErrorCode.STOCK_INSUFFICIENT,
          'More than the system has in stock: recount the stock first',
          { field: 'quantity', stockQuantity: row?.quantity ?? 0 },
        );
      }
    });
    return this.one(cinemaId, dto.productId);
  }

  /** Pause switch (MC-22) and warning level; audited. */
  async settings(
    actorId: string,
    cinemaId: string,
    productId: string,
    dto: InventorySettings,
  ): Promise<InventoryItem> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await this.assertProduct(tx, productId);
      await this.ensureRow(tx, productId, cinemaId, now);
      const [before] = await tx.$queryRaw<{ sale_paused: boolean; min_quantity: number }[]>`
        SELECT sale_paused, min_quantity FROM product_stocks
        WHERE product_id = ${productId}::uuid AND cinema_id = ${cinemaId}::uuid FOR UPDATE`;
      const after = {
        sale_paused: dto.salePaused ?? before!.sale_paused,
        min_quantity: dto.minQuantity ?? before!.min_quantity,
      };
      await tx.$executeRaw`
        UPDATE product_stocks
        SET sale_paused = ${after.sale_paused}, min_quantity = ${after.min_quantity},
            updated_at = ${now}
        WHERE product_id = ${productId}::uuid AND cinema_id = ${cinemaId}::uuid`;
      await writeAuditLog(
        tx,
        {
          action: AuditAction.INVENTORY_SETTINGS_CHANGED,
          entityType: AuditEntity.PRODUCT,
          entityId: productId,
          actorId,
          cinemaId,
          note:
            after.sale_paused !== before!.sale_paused
              ? after.sale_paused
                ? 'Tạm ngưng bán tại rạp'
                : 'Mở bán lại tại rạp'
              : 'Đổi mức cảnh báo tồn kho',
          before: { salePaused: before!.sale_paused, minQuantity: before!.min_quantity },
          after: { salePaused: after.sale_paused, minQuantity: after.min_quantity },
        },
        now,
      );
    });
    return this.one(cinemaId, productId);
  }

  async history(
    cinemaId: string,
    query: { productId?: string; from?: string; to?: string },
  ): Promise<InventoryTransactionView[]> {
    const rows = await this.prisma.inventoryTransaction.findMany({
      where: {
        cinemaId,
        ...(query.productId ? { productId: query.productId } : {}),
        ...(query.from || query.to
          ? {
              createdAt: {
                ...(query.from ? { gte: new Date(query.from) } : {}),
                ...(query.to ? { lte: new Date(query.to) } : {}),
              },
            }
          : {}),
      },
      include: { product: { select: { name: true } }, actor: { select: { fullName: true } } },
      orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
      take: INVENTORY_LIMITS.historyMax,
    });
    return rows.map((row) => ({
      id: row.id,
      productId: row.productId,
      productName: row.product.name,
      type: row.type,
      quantity: row.quantity,
      balanceAfter: row.balanceAfter,
      reason: row.reason,
      actorName: row.actor?.fullName ?? null,
      reference: row.reference,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  private async one(cinemaId: string, productId: string): Promise<InventoryItem> {
    const item = (await this.list(cinemaId)).find((row) => row.productId === productId);
    if (!item) throw productNotFound();
    return item;
  }

  private async assertProduct(tx: Tx, productId: string): Promise<void> {
    if ((await tx.product.count({ where: { id: productId } })) === 0) throw productNotFound();
  }

  private async ensureRow(tx: Tx, productId: string, cinemaId: string, now: Date): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO product_stocks (product_id, cinema_id, quantity, updated_at)
      VALUES (${productId}::uuid, ${cinemaId}::uuid, 0, ${now})
      ON CONFLICT (product_id, cinema_id) DO NOTHING`;
  }

  /** What the trigger writes into the history row of this transaction's changes. */
  private async describe(
    tx: Tx,
    input: { type: string; reason: string; actorId: string },
  ): Promise<void> {
    await tx.$queryRaw`
      SELECT set_config('ticketify.inventory_type', ${input.type}, true),
             set_config('ticketify.inventory_reason', ${input.reason}, true),
             set_config('ticketify.inventory_actor', ${input.actorId}, true)`;
  }
}

/** RECEIPT adds, WRITE_OFF removes (both positive), ADJUSTMENT is signed and non-zero. */
export function signedDelta(dto: Pick<InventoryMovement, 'type' | 'quantity'>): number {
  const ok = dto.type === ManualInventoryType.ADJUSTMENT ? dto.quantity !== 0 : dto.quantity > 0;
  if (!ok) {
    throw apiException(
      HttpStatus.BAD_REQUEST,
      InventoryErrorCode.INVALID_QUANTITY,
      dto.type === ManualInventoryType.ADJUSTMENT
        ? 'An adjustment needs a non-zero quantity'
        : 'A receipt or a write-off needs a positive quantity',
      { field: 'quantity' },
    );
  }
  return dto.type === ManualInventoryType.WRITE_OFF ? -dto.quantity : dto.quantity;
}
