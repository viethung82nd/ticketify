import { HttpStatus, Injectable } from '@nestjs/common';
import { CinemaErrorCode, ComboErrorCode, type Product as ProductView } from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import type { Prisma, Product } from '../../generated/prisma/client';
import { ClockService } from '../../infra/clock/clock.service';
import { isPrismaError, PrismaErrorCode } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import type { CreateProductDto, UpdateProductDto } from './dto/product.dto';

type Tx = Prisma.TransactionClient;

const byName = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });

const productNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, ComboErrorCode.PRODUCT_NOT_FOUND, 'Product not found');

const nameTaken = () =>
  apiException(
    HttpStatus.CONFLICT,
    ComboErrorCode.PRODUCT_NAME_TAKEN,
    'Product name already in use',
    { field: 'name' },
  );

const inUse = () =>
  apiException(
    HttpStatus.CONFLICT,
    ComboErrorCode.PRODUCT_IN_USE,
    'Product is part of a combo or a booking and cannot be deleted; set isActive to false instead',
  );

const stockNegative = (stockQuantity: number) =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    ComboErrorCode.STOCK_NEGATIVE,
    'Stock cannot go below 0',
    { stockQuantity },
  );

const cinemaNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, CinemaErrorCode.CINEMA_NOT_FOUND, 'Cinema not found');

/** UC-M07: what the history trigger records for this transaction's stock changes (MC-23). */
async function describeStockChange(tx: Tx, type: string, reason: string, actorId?: string) {
  await tx.$queryRaw`
    SELECT set_config('ticketify.inventory_type', ${type}, true),
           set_config('ticketify.inventory_reason', ${reason}, true),
           set_config('ticketify.inventory_actor', ${actorId ?? ''}, true)`;
}

const toView = (product: Product, stock: number, reserved: number): ProductView => ({
  id: product.id,
  name: product.name,
  stockQuantity: stock,
  reservedQuantity: reserved,
  isActive: product.isActive,
  createdAt: product.createdAt.toISOString(),
  updatedAt: product.updatedAt.toISOString(),
});

/**
 * Products and their stock (UC-A04), counted per cinema in `product_stocks` (ROADMAP C.2): every
 * view and stock change is for one cinema. Holds take units out of that stock (combo-stock.ts), so
 * an admin only ever adds or removes a delta: setting an absolute number would overwrite what a
 * concurrent hold just took.
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async list(cinemaId: string): Promise<ProductView[]> {
    await this.assertCinema(this.prisma, cinemaId);
    const [products, stock, reserved] = await Promise.all([
      this.prisma.product.findMany(),
      this.stockAt(this.prisma, cinemaId),
      this.reservedAt(this.prisma, cinemaId),
    ]);
    return products
      .map((product) => toView(product, stock.get(product.id) ?? 0, reserved.get(product.id) ?? 0))
      .sort((a, b) => byName.compare(a.name, b.name));
  }

  /** A new product starts with `stockQuantity` at `cinemaId` and none anywhere else. */
  async create(cinemaId: string, dto: CreateProductDto, actorId?: string): Promise<ProductView> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.assertCinema(tx, cinemaId);
        const product = await tx.product.create({
          data: { name: dto.name, isActive: dto.isActive ?? true },
        });
        if (dto.stockQuantity > 0) {
          await describeStockChange(tx, 'RECEIPT', 'Tồn đầu khi tạo sản phẩm', actorId);
          await tx.productStock.create({
            data: { productId: product.id, cinemaId, quantity: dto.stockQuantity },
          });
        }
        return toView(product, dto.stockQuantity, 0);
      });
    } catch (error) {
      if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) throw nameTaken();
      throw error;
    }
  }

  async update(
    id: string,
    cinemaId: string,
    dto: UpdateProductDto,
    actorId?: string,
  ): Promise<ProductView> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const now = this.clock.now();
        await this.assertCinema(tx, cinemaId);
        if (dto.stockDelta !== undefined && dto.stockDelta !== 0) {
          if ((await tx.product.count({ where: { id } })) === 0) throw productNotFound();
          await describeStockChange(tx, 'ADJUSTMENT', 'Điều chỉnh bởi quản trị', actorId);
          // A cinema without a row has 0: make that row, then one conditional UPDATE, so the
          // check and the change happen on the locked row and a concurrent hold can never be
          // undone by a restock or push the stock below 0.
          await tx.$executeRaw`
            INSERT INTO product_stocks (product_id, cinema_id, quantity, updated_at)
            VALUES (${id}::uuid, ${cinemaId}::uuid, 0, ${now})
            ON CONFLICT (product_id, cinema_id) DO NOTHING`;
          const updated = await tx.$executeRaw`
            UPDATE product_stocks
            SET quantity = quantity + ${dto.stockDelta}, updated_at = ${now}
            WHERE product_id = ${id}::uuid AND cinema_id = ${cinemaId}::uuid
              AND quantity + ${dto.stockDelta} >= 0`;
          if (updated === 0) {
            throw stockNegative((await this.stockAt(tx, cinemaId, id)).get(id) ?? 0);
          }
        }
        const product = await tx.product
          .update({ where: { id }, data: { name: dto.name, isActive: dto.isActive } })
          .catch((error: unknown) => {
            if (isPrismaError(error, PrismaErrorCode.recordNotFound)) throw productNotFound();
            throw error;
          });
        const [stock, reserved] = await Promise.all([
          this.stockAt(tx, cinemaId, id),
          this.reservedAt(tx, cinemaId, id),
        ]);
        return toView(product, stock.get(id) ?? 0, reserved.get(id) ?? 0);
      });
    } catch (error) {
      if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) throw nameTaken();
      throw error;
    }
  }

  /** `409 PRODUCT_IN_USE` while a combo contains it or a booking reserved it. */
  async remove(id: string): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM products WHERE id = ${id}::uuid FOR UPDATE`;
        if (rows.length === 0) throw productNotFound();
        const [items, reservations] = await Promise.all([
          tx.comboItem.count({ where: { productId: id } }),
          tx.bookingStockReservation.count({ where: { productId: id } }),
        ]);
        if (items > 0 || reservations > 0) throw inUse();
        await tx.product.delete({ where: { id } });
      });
    } catch (error) {
      // combo_items / booking_stock_reservations reference products ON DELETE RESTRICT.
      if (isPrismaError(error, PrismaErrorCode.foreignKeyViolation)) throw inUse();
      throw error;
    }
  }

  private async assertCinema(db: Tx, cinemaId: string): Promise<void> {
    if ((await db.cinema.count({ where: { id: cinemaId } })) === 0) throw cinemaNotFound();
  }

  /** Units left at `cinemaId`, by product (no row = 0). */
  private async stockAt(
    db: Tx,
    cinemaId: string,
    productId?: string,
  ): Promise<Map<string, number>> {
    const rows = await db.productStock.findMany({
      where: { cinemaId, ...(productId === undefined ? {} : { productId }) },
      select: { productId: true, quantity: true },
    });
    return new Map(rows.map((row) => [row.productId, row.quantity]));
  }

  /** Units held by unpaid bookings (RESERVED) of showtimes at `cinemaId`, by product. */
  private async reservedAt(
    db: Tx,
    cinemaId: string,
    productId?: string,
  ): Promise<Map<string, number>> {
    const rows = await db.$queryRaw<{ product_id: string; quantity: number }[]>`
      SELECT sr.product_id, sum(sr.quantity)::int AS quantity
      FROM booking_stock_reservations sr
      JOIN bookings b ON b.id = sr.booking_id
      JOIN showtimes s ON s.id = b.showtime_id
      JOIN rooms r ON r.id = s.room_id
      WHERE sr.status = 'RESERVED' AND r.cinema_id = ${cinemaId}::uuid
        AND (${productId ?? null}::uuid IS NULL OR sr.product_id = ${productId ?? null}::uuid)
      GROUP BY sr.product_id`;
    return new Map(rows.map((row) => [row.product_id, row.quantity]));
  }
}
