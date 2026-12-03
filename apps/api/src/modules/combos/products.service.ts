import { HttpStatus, Injectable } from '@nestjs/common';
import { ComboErrorCode, type Product as ProductView } from '@ticketify/shared';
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

const toView = (product: Product, reserved: number): ProductView => ({
  id: product.id,
  name: product.name,
  stockQuantity: product.stockQuantity,
  reservedQuantity: reserved,
  isActive: product.isActive,
  createdAt: product.createdAt.toISOString(),
  updatedAt: product.updatedAt.toISOString(),
});

/**
 * Products and their stock (UC-A04). Holds take units out of `stock_quantity` (combo-stock.ts),
 * so an admin only ever adds or removes a delta: setting an absolute number would overwrite what
 * a concurrent hold just took.
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async list(): Promise<ProductView[]> {
    const [products, reserved] = await Promise.all([
      this.prisma.product.findMany(),
      this.reservedByProduct(this.prisma),
    ]);
    return products
      .map((product) => toView(product, reserved.get(product.id) ?? 0))
      .sort((a, b) => byName.compare(a.name, b.name));
  }

  async create(dto: CreateProductDto): Promise<ProductView> {
    try {
      const product = await this.prisma.product.create({
        data: {
          name: dto.name,
          stockQuantity: dto.stockQuantity,
          isActive: dto.isActive ?? true,
        },
      });
      return toView(product, 0);
    } catch (error) {
      if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) throw nameTaken();
      throw error;
    }
  }

  async update(id: string, dto: UpdateProductDto): Promise<ProductView> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const now = this.clock.now();
        if (dto.stockDelta !== undefined && dto.stockDelta !== 0) {
          // One conditional UPDATE: the check and the change happen on the locked row, so a
          // concurrent hold can never be undone by a restock or push the stock below 0.
          const updated = await tx.$executeRaw`
            UPDATE products
            SET stock_quantity = stock_quantity + ${dto.stockDelta}, updated_at = ${now}
            WHERE id = ${id}::uuid AND stock_quantity + ${dto.stockDelta} >= 0`;
          if (updated === 0) {
            const current = await tx.product.findUnique({ where: { id } });
            if (current === null) throw productNotFound();
            throw stockNegative(current.stockQuantity);
          }
        }
        const product = await tx.product
          .update({ where: { id }, data: { name: dto.name, isActive: dto.isActive } })
          .catch((error: unknown) => {
            if (isPrismaError(error, PrismaErrorCode.recordNotFound)) throw productNotFound();
            throw error;
          });
        const reserved = await this.reservedByProduct(tx, id);
        return toView(product, reserved.get(id) ?? 0);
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

  /** Units held by unpaid bookings (RESERVED), by product. */
  private async reservedByProduct(db: Tx, productId?: string): Promise<Map<string, number>> {
    const groups = await db.bookingStockReservation.groupBy({
      by: ['productId'],
      where: { status: 'RESERVED', ...(productId === undefined ? {} : { productId }) },
      _sum: { quantity: true },
    });
    return new Map(groups.map((group) => [group.productId, group._sum.quantity ?? 0]));
  }
}
