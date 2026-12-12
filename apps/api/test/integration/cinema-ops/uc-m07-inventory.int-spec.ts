import {
  BookingErrorCode,
  type Combo as ComboView,
  type InventoryItem,
  InventoryErrorCode,
  type InventoryTransactionView,
  Role,
} from '@ticketify/shared';
import { randomUUID } from 'node:crypto';
import { bodyOf, errorOf } from '../../support/http';
import { cinemaOpsHarness } from './harness';

/** UC-M07: the cinema's snack stock: receipts, write-offs, adjustments, pause, history. */
describe('UC-M07 inventory (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness();
  const prisma = () => h.ctx.db.prisma;

  async function setup() {
    const a = await h.cinemaWithManager();
    const product = await prisma().product.create({ data: { name: `Bắp ${randomUUID()}` } });
    const combo = await prisma().combo.create({
      data: {
        name: `Combo ${randomUUID()}`,
        price: 50_000,
        items: { create: [{ productId: product.id, quantity: 1 }] },
      },
    });
    const base = `/manager/cinemas/${a.cinema.id}/inventory`;
    const move = (body: object) => h.as(a.manager.id, 'post', `${base}/movements`, body);
    return { ...a, product, combo, base, move };
  }

  it('receipt, write-off and adjustment change the stock and are written to the history', async () => {
    const a = await setup();
    const receipt = await a.move({
      productId: a.product.id,
      type: 'RECEIPT',
      quantity: 50,
      reason: 'Nhận hàng kho tổng',
    });
    expect(receipt.status).toBe(200);
    expect(bodyOf<InventoryItem>(receipt).stockQuantity).toBe(50);
    await a.move({ productId: a.product.id, type: 'WRITE_OFF', quantity: 5, reason: 'Bắp hỏng' });
    const adjusted = await a.move({
      productId: a.product.id,
      type: 'ADJUSTMENT',
      quantity: -3,
      reason: 'Kiểm kê cuối ngày',
    });
    expect(bodyOf<InventoryItem>(adjusted).stockQuantity).toBe(42);

    const history = bodyOf<InventoryTransactionView[]>(
      await h.as(a.manager.id, 'get', `${a.base}/transactions?productId=${a.product.id}`),
    );
    expect(
      history.map(({ type, quantity, balanceAfter, reason }) => ({
        type,
        quantity,
        balanceAfter,
        reason,
      })),
    ).toEqual([
      { type: 'ADJUSTMENT', quantity: -3, balanceAfter: 42, reason: 'Kiểm kê cuối ngày' },
      { type: 'WRITE_OFF', quantity: -5, balanceAfter: 45, reason: 'Bắp hỏng' },
      { type: 'RECEIPT', quantity: 50, balanceAfter: 50, reason: 'Nhận hàng kho tổng' },
    ]);
    expect(history.every((row) => row.actorName !== null)).toBe(true);
  });

  it('3a: a write-off above the stock is refused with the stock to recount; bad quantities 400', async () => {
    const a = await setup();
    await a.move({ productId: a.product.id, type: 'RECEIPT', quantity: 10, reason: 'Nhập' });
    const over = await a.move({
      productId: a.product.id,
      type: 'WRITE_OFF',
      quantity: 11,
      reason: 'Hết hạn',
    });
    expect(over.status).toBe(422);
    expect(errorOf(over)).toMatchObject({
      code: InventoryErrorCode.STOCK_INSUFFICIENT,
      details: { stockQuantity: 10 },
    });
    const zero = await a.move({
      productId: a.product.id,
      type: 'RECEIPT',
      quantity: 0,
      reason: 'x x x',
    });
    expect(zero.status).toBe(400);
    expect(errorOf(zero).code).toBe(InventoryErrorCode.INVALID_QUANTITY);
    const negative = await a.move({
      productId: a.product.id,
      type: 'WRITE_OFF',
      quantity: -2,
      reason: 'Âm',
    });
    expect(negative.status).toBe(400);
    const stock = await prisma().productStock.findUniqueOrThrow({
      where: { productId_cinemaId: { productId: a.product.id, cinemaId: a.cinema.id } },
    });
    expect(stock.quantity).toBe(10);
    expect(await prisma().inventoryTransaction.count({ where: { productId: a.product.id } })).toBe(
      1,
    );
  });

  it('low-stock warning, and the pause switch hides the combo here only and stops counter sales', async () => {
    const a = await setup();
    const b = await setup();
    await a.move({ productId: a.product.id, type: 'RECEIPT', quantity: 10, reason: 'Nhập' });
    await b.move({ productId: a.product.id, type: 'RECEIPT', quantity: 10, reason: 'Nhập' });

    const level = await h.as(a.manager.id, 'patch', `${a.base}/${a.product.id}`, {
      minQuantity: 10,
    });
    expect(bodyOf<InventoryItem>(level)).toMatchObject({ minQuantity: 10, lowStock: true });

    const paused = await h.as(a.manager.id, 'patch', `${a.base}/${a.product.id}`, {
      salePaused: true,
    });
    expect(bodyOf<InventoryItem>(paused).salePaused).toBe(true);
    const listA = bodyOf<ComboView[]>(
      await h.as(a.manager.id, 'get', `/combos?cinemaId=${a.cinema.id}`),
    );
    expect(listA.some((combo) => combo.id === a.combo.id)).toBe(false);
    const listB = bodyOf<ComboView[]>(
      await h.as(b.manager.id, 'get', `/combos?cinemaId=${b.cinema.id}`),
    );
    expect(listB.find((combo) => combo.id === a.combo.id)?.inStock).toBe(true);

    const cashier = await h.staffOf(a.cinema.id, Role.POS_STAFF);
    const sell = () =>
      h.as(
        cashier.id,
        'post',
        '/staff/pos/concessions',
        {
          cinemaId: a.cinema.id,
          items: [{ comboId: a.combo.id, quantity: 1 }],
          method: 'CARD_POS',
        },
        { 'Idempotency-Key': randomUUID() },
      );
    const refused = await sell();
    expect(refused.status).toBe(409);
    expect(errorOf(refused).code).toBe(BookingErrorCode.COMBO_OUT_OF_STOCK);

    await h.as(a.manager.id, 'patch', `${a.base}/${a.product.id}`, { salePaused: false });
    const sold = await sell();
    expect(sold.status).toBe(201);
    // The sale is in the history too, by the system.
    const history = bodyOf<InventoryTransactionView[]>(
      await h.as(a.manager.id, 'get', `${a.base}/transactions`),
    );
    expect(history[0]).toMatchObject({ type: 'SALE', quantity: -1, balanceAfter: 9 });
    const audits = await prisma().auditLog.findMany({
      where: {
        action: 'inventory.settings_changed',
        entityId: a.product.id,
        cinemaId: a.cinema.id,
      },
    });
    expect(audits).toHaveLength(3);
  });

  it('another cinema’s manager cannot see or move this stock', async () => {
    const a = await setup();
    const b = await h.cinemaWithManager();
    expect((await h.as(b.manager.id, 'get', a.base)).status).toBe(404);
    const res = await h.as(b.manager.id, 'post', `${a.base}/movements`, {
      productId: a.product.id,
      type: 'RECEIPT',
      quantity: 5,
      reason: 'Nhập chéo',
    });
    expect(res.status).toBe(404);
  });
});
