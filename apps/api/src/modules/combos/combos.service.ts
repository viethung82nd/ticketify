import { HttpStatus, Injectable } from '@nestjs/common';
import { type AdminCombo, type Combo as ComboView, ComboErrorCode } from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import type { Combo, ComboItem, Prisma, Product } from '../../generated/prisma/client';
import { isPrismaError, PrismaErrorCode } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { comboNameKey } from './combo-name';
import type { CreateComboDto, UpdateComboDto } from './dto/combo.dto';

type Tx = Prisma.TransactionClient;

/** Vietnamese order (Đ after D), independent of the database collation. */
const byName = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });

/** One transaction-scoped advisory lock serializes every name check + write. */
const NAME_LOCK = 'combo-name';

const comboNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, ComboErrorCode.COMBO_NOT_FOUND, 'Combo not found');

const nameTaken = () =>
  apiException(HttpStatus.CONFLICT, ComboErrorCode.COMBO_NAME_TAKEN, 'Combo name already in use', {
    field: 'name',
  });

const inUse = (bookingCount?: number) =>
  apiException(
    HttpStatus.CONFLICT,
    ComboErrorCode.COMBO_IN_USE,
    'Combo is part of existing bookings and cannot be deleted; set isActive to false instead',
    bookingCount === undefined ? undefined : { bookingCount },
  );

const invalidItems = (productIds: string[]) =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    ComboErrorCode.INVALID_ITEMS,
    'Some combo items name products that do not exist',
    { productIds },
  );

type ComboWithItems = Combo & { items: (ComboItem & { product: Product })[] };

/** Units left by product at one cinema (ROADMAP C.2); `null` = no cinema given. */
type CinemaStock = ReadonlyMap<string, number> | null;

/**
 * A combo can be sold when every product it contains is switched on and, at the cinema asked
 * about, has enough units for one combo; a combo without items has no stock limit (UC-A04).
 * Without a cinema only the switch is checked: stock exists per cinema.
 */
const inStockOf = (combo: ComboWithItems, stock: CinemaStock): boolean =>
  combo.items.every(
    (item) =>
      item.product.isActive &&
      (stock === null || (stock.get(item.productId) ?? 0) >= item.quantity),
  );

const toView = (combo: ComboWithItems, stock: CinemaStock = null): ComboView => ({
  id: combo.id,
  name: combo.name,
  description: combo.description,
  price: combo.price,
  category: combo.category,
  inStock: inStockOf(combo, stock),
});

const toAdminView = (
  combo: ComboWithItems & { _count: { bookingCombos: number } },
  stock: CinemaStock = null,
): AdminCombo => ({
  ...toView(combo, stock),
  isActive: combo.isActive,
  bookingCount: combo._count.bookingCombos,
  items: combo.items
    .map((item) => ({
      productId: item.productId,
      productName: item.product.name,
      quantity: item.quantity,
    }))
    .sort((a, b) => byName.compare(a.productName, b.productName)),
  createdAt: combo.createdAt.toISOString(),
  updatedAt: combo.updatedAt.toISOString(),
});

const WITH_ITEMS = { items: { include: { product: true } } } as const;
const WITH_COUNT = { ...WITH_ITEMS, _count: { select: { bookingCombos: true } } } as const;

/**
 * Combos (ROADMAP 1.16). A booking copies the combo's name and unit price into BookingCombo, so
 * editing or switching off a combo never changes an existing order; deleting is only possible
 * while no booking references it.
 */
@Injectable()
export class CombosService {
  constructor(private readonly prisma: PrismaService) {}

  /** `cinemaId`: `inStock` is about that cinema's stock. */
  async listPublic(cinemaId?: string): Promise<ComboView[]> {
    const [combos, stock, paused] = await Promise.all([
      this.prisma.combo.findMany({ where: { isActive: true }, include: WITH_ITEMS }),
      this.stockAt(cinemaId),
      this.pausedAt(cinemaId),
    ]);
    // UC-M07: a combo with a product paused at this cinema is hidden there (MC-22).
    return combos
      .filter((combo) => !combo.items.some((item) => paused.has(item.productId)))
      .map((combo) => toView(combo, stock))
      .sort((a, b) => byName.compare(a.name, b.name));
  }

  async listAdmin(cinemaId?: string): Promise<AdminCombo[]> {
    const [combos, stock] = await Promise.all([
      this.prisma.combo.findMany({ include: WITH_COUNT }),
      this.stockAt(cinemaId),
    ]);
    return combos
      .map((combo) => toAdminView(combo, stock))
      .sort((a, b) => byName.compare(a.name, b.name));
  }

  /** A paused product counts as none left (UC-M07), so the admin list shows it out of stock. */
  private async stockAt(cinemaId: string | undefined): Promise<CinemaStock> {
    if (cinemaId === undefined) return null;
    const rows = await this.prisma.productStock.findMany({
      where: { cinemaId },
      select: { productId: true, quantity: true, salePaused: true },
    });
    return new Map(rows.map((row) => [row.productId, row.salePaused ? 0 : row.quantity]));
  }

  private async pausedAt(cinemaId: string | undefined): Promise<Set<string>> {
    if (cinemaId === undefined) return new Set();
    const rows = await this.prisma.productStock.findMany({
      where: { cinemaId, salePaused: true },
      select: { productId: true },
    });
    return new Set(rows.map((row) => row.productId));
  }

  async create(dto: CreateComboDto): Promise<AdminCombo> {
    const combo = await this.prisma.$transaction(async (tx) => {
      await this.assertNameFree(tx, dto.name);
      const created = await tx.combo.create({
        data: {
          name: dto.name,
          description: dto.description ?? null,
          price: dto.price,
          category: dto.category,
          isActive: dto.isActive ?? true,
        },
      });
      if (dto.items !== undefined) await this.replaceItems(tx, created.id, dto.items);
      return tx.combo.findUniqueOrThrow({ where: { id: created.id }, include: WITH_COUNT });
    });
    return toAdminView(combo);
  }

  async update(id: string, dto: UpdateComboDto): Promise<AdminCombo> {
    const combo = await this.prisma.$transaction(async (tx) => {
      await this.lockCombo(tx, id);
      if (dto.name !== undefined) await this.assertNameFree(tx, dto.name, id);
      if (dto.items !== undefined) await this.replaceItems(tx, id, dto.items);
      return tx.combo.update({
        where: { id },
        data: {
          name: dto.name,
          description: dto.description,
          price: dto.price,
          category: dto.category,
          isActive: dto.isActive,
        },
        include: WITH_COUNT,
      });
    });
    return toAdminView(combo);
  }

  /** `409 COMBO_IN_USE` once any booking references the combo. */
  async remove(id: string): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        // Inserting a BookingCombo takes a key-share lock on the combo (FK check), which
        // conflicts with FOR UPDATE: a concurrent booking is either counted below or waits and
        // then fails its FK check.
        await this.lockCombo(tx, id);
        const bookingCount = await tx.bookingCombo.count({ where: { comboId: id } });
        if (bookingCount > 0) throw inUse(bookingCount);
        await tx.combo.delete({ where: { id } });
      });
    } catch (error) {
      // booking_combos.combo_id is ON DELETE RESTRICT: the database is the last line of defence.
      if (isPrismaError(error, PrismaErrorCode.foreignKeyViolation)) throw inUse();
      throw error;
    }
  }

  // ─── Helpers ───

  /**
   * Sets what the combo is made of (the whole list). Unknown products → `422 INVALID_ITEMS`.
   * Holds read the items when they take stock, so a change applies to the next hold only.
   */
  private async replaceItems(
    tx: Tx,
    comboId: string,
    items: readonly { productId: string; quantity: number }[],
  ): Promise<void> {
    const ids = items.map((item) => item.productId);
    const found = await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true } });
    const known = new Set(found.map((product) => product.id));
    const missing = ids.filter((productId) => !known.has(productId));
    if (missing.length > 0) throw invalidItems(missing);
    await tx.comboItem.deleteMany({ where: { comboId } });
    if (items.length > 0) {
      await tx.comboItem.createMany({
        data: items.map((item) => ({
          comboId,
          productId: item.productId,
          quantity: item.quantity,
        })),
      });
    }
  }

  private async lockCombo(tx: Tx, id: string): Promise<void> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM combos WHERE id = ${id}::uuid FOR UPDATE`;
    if (rows.length === 0) throw comboNotFound();
  }

  /**
   * Names are unique ignoring case and diacritics (`comboNameKey`). The table has no unique
   * index for that (no schema change this phase), so every check runs under one advisory lock:
   * two concurrent creates of "Bắp rang" and "bap rang" run one after the other and the second
   * sees the first. Combos are few, so comparing in memory is cheap.
   */
  private async assertNameFree(tx: Tx, name: string, exceptId?: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${NAME_LOCK}))`;
    const key = comboNameKey(name);
    const combos = await tx.combo.findMany({ select: { id: true, name: true } });
    if (combos.some((combo) => combo.id !== exceptId && comboNameKey(combo.name) === key)) {
      throw nameTaken();
    }
  }
}
