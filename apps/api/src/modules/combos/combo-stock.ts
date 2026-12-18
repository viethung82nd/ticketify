import { StockReservationStatus } from '@ticketify/shared';
import type { Prisma } from '../../generated/prisma/client';

type Tx = Prisma.TransactionClient;

/** Units of each product a set of combo lines needs, by product id. */
export type StockNeeds = Map<string, number>;

/**
 * What the combo lines of a hold need (UC-A04): Σ combo quantity × item quantity per product.
 * A combo without items needs nothing (no stock limit), so combos from before 12/2026 behave as
 * they always did.
 */
export async function stockNeedsOf(
  tx: Tx,
  lines: readonly { comboId: string; quantity: number }[],
): Promise<StockNeeds> {
  const needs: StockNeeds = new Map();
  if (lines.length === 0) return needs;
  const items = await tx.comboItem.findMany({
    where: { comboId: { in: lines.map((line) => line.comboId) } },
    select: { comboId: true, productId: true, quantity: true },
  });
  for (const line of lines) {
    for (const item of items) {
      if (item.comboId !== line.comboId) continue;
      needs.set(item.productId, (needs.get(item.productId) ?? 0) + item.quantity * line.quantity);
    }
  }
  return needs;
}

/**
 * Names the order (booking or snack order code) in the `reference` of the history rows the
 * trigger writes for this transaction's next stock changes (MC-23), so they can be traced to it.
 */
async function referTo(tx: Tx, code: string): Promise<void> {
  await tx.$queryRaw`SELECT set_config('ticketify.inventory_ref', ${code}, true)`;
}

/** Product ids in a fixed order, so every flow locks product rows in the same order. */
const ordered = (needs: StockNeeds): [string, number][] =>
  [...needs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/**
 * Takes `needs` out of `cinemaId`'s stock (ROADMAP C.2) with one conditional UPDATE per product, in
 * id order: `quantity >= n` is checked on the row the UPDATE locks, so two holds racing for the
 * last units can never both get them (the loser re-reads the committed row and matches nothing).
 * A product switched off, paused at that cinema (UC-M07), or without a stock row there, is short
 * too. Returns the ids of
 * the short products; the caller then throws, which rolls back the units already taken. Nothing
 * is taken for an empty `needs`. `orderCode`: the booking or snack order taking them.
 */
export async function takeStock(
  tx: Tx,
  cinemaId: string,
  needs: StockNeeds,
  now: Date,
  orderCode: string,
): Promise<string[]> {
  const short: string[] = [];
  if (needs.size > 0) await referTo(tx, orderCode);
  for (const [productId, quantity] of ordered(needs)) {
    const updated = await tx.$executeRaw`
      UPDATE product_stocks s
      SET quantity = s.quantity - ${quantity}, updated_at = ${now}
      FROM products p
      WHERE s.product_id = ${productId}::uuid AND s.cinema_id = ${cinemaId}::uuid
        AND p.id = s.product_id AND p.is_active AND NOT s.sale_paused
        AND s.quantity >= ${quantity}`;
    if (updated === 0) short.push(productId);
  }
  return short;
}

/**
 * The cinema of a booking (showtime → room → cinema): its stock is that cinema's. The booking's
 * code is named in the history rows of the changes that follow (`referTo`).
 */
async function cinemaOfBooking(tx: Tx, bookingId: string): Promise<string> {
  const [row] = await tx.$queryRaw<{ cinema_id: string; code: string }[]>`
    SELECT r.cinema_id, b.code FROM bookings b
    JOIN showtimes s ON s.id = b.showtime_id JOIN rooms r ON r.id = s.room_id
    WHERE b.id = ${bookingId}::uuid`;
  if (!row) throw new Error(`Booking ${bookingId} not found`);
  await referTo(tx, row.code);
  return row.cinema_id;
}

/**
 * Adds `quantity` to a product's stock at a cinema, creating the row if the cinema had none.
 * `floorAtZero` = a take-back that must not fail (stops at 0).
 */
async function addStock(
  tx: Tx,
  productId: string,
  cinemaId: string,
  quantity: number,
  now: Date,
  floorAtZero = false,
): Promise<void> {
  const start = floorAtZero ? Math.max(quantity, 0) : quantity;
  await tx.$executeRaw`
    INSERT INTO product_stocks (product_id, cinema_id, quantity, updated_at)
    VALUES (${productId}::uuid, ${cinemaId}::uuid, ${start}, ${now})
    ON CONFLICT (product_id, cinema_id) DO UPDATE
    SET quantity = CASE WHEN ${floorAtZero}
                        THEN GREATEST(product_stocks.quantity + ${quantity}, 0)
                        ELSE product_stocks.quantity + ${quantity} END,
        updated_at = ${now}`;
}

/** Records what a new booking took, as RESERVED (same transaction as `takeStock`). */
export async function recordStock(
  tx: Tx,
  bookingId: string,
  needs: StockNeeds,
  now: Date,
): Promise<void> {
  if (needs.size === 0) return;
  await tx.bookingStockReservation.createMany({
    data: ordered(needs).map(([productId, quantity]) => ({
      bookingId,
      productId,
      quantity,
      status: StockReservationStatus.RESERVED,
      createdAt: now,
      updatedAt: now,
    })),
  });
}

/**
 * Booking EXPIRED (expiry, cancel) or NEEDS_REVIEW → its RESERVED units go back to stock, exactly
 * once: the RESERVED → RELEASED update is what decides, so a second expiry finds nothing. The
 * caller holds the booking row FOR UPDATE (every flow that changes these rows does).
 * Returns the units given back, by product.
 */
export async function releaseStock(tx: Tx, bookingId: string, now: Date): Promise<StockNeeds> {
  const rows = await tx.$queryRaw<{ product_id: string; quantity: number }[]>`
    UPDATE booking_stock_reservations SET status = 'RELEASED', updated_at = ${now}
    WHERE booking_id = ${bookingId}::uuid AND status = 'RESERVED'
    RETURNING product_id, quantity`;
  const back: StockNeeds = new Map(rows.map((row) => [row.product_id, row.quantity]));
  if (back.size === 0) return back;
  const cinemaId = await cinemaOfBooking(tx, bookingId);
  for (const [productId, quantity] of ordered(back)) {
    await addStock(tx, productId, cinemaId, quantity, now);
  }
  return back;
}

/**
 * Booking CONFIRMED → its units are CONSUMED. Units an earlier expiry had RELEASED are taken out
 * of stock again (late payment, 3.7 branch B): the customer paid for them. That take-back never
 * fails the payment: it stops at 0 (GREATEST), and the shortfall is served at the counter, the
 * same trade-off as the voucher take-back (ROADMAP "Đã chốt").
 */
export async function consumeStock(tx: Tx, bookingId: string, now: Date): Promise<void> {
  const rows = await tx.$queryRaw<
    { product_id: string; quantity: number; previous: StockReservationStatus }[]
  >`
    UPDATE booking_stock_reservations r SET status = 'CONSUMED', updated_at = ${now}
    FROM booking_stock_reservations old
    WHERE r.id = old.id AND r.booking_id = ${bookingId}::uuid AND r.status <> 'CONSUMED'
    RETURNING r.product_id, r.quantity, old.status::text AS previous`;
  const takenBack: StockNeeds = new Map(
    rows
      .filter((row) => row.previous === StockReservationStatus.RELEASED)
      .map((row) => [row.product_id, row.quantity]),
  );
  if (takenBack.size === 0) return;
  const cinemaId = await cinemaOfBooking(tx, bookingId);
  for (const [productId, quantity] of ordered(takenBack)) {
    await addStock(tx, productId, cinemaId, -quantity, now, true);
  }
}

/**
 * UC-M04: a refunded booking whose combos were not handed out gives its CONSUMED units back to the
 * cinema's stock, exactly once (CONSUMED → RELEASED decides). Returns the units given back.
 */
export async function returnConsumedStock(
  tx: Tx,
  bookingId: string,
  now: Date,
): Promise<StockNeeds> {
  const rows = await tx.$queryRaw<{ product_id: string; quantity: number }[]>`
    UPDATE booking_stock_reservations SET status = 'RELEASED', updated_at = ${now}
    WHERE booking_id = ${bookingId}::uuid AND status = 'CONSUMED'
    RETURNING product_id, quantity`;
  const back: StockNeeds = new Map(rows.map((row) => [row.product_id, row.quantity]));
  if (back.size === 0) return back;
  const cinemaId = await cinemaOfBooking(tx, bookingId);
  for (const [productId, quantity] of ordered(back)) {
    await addStock(tx, productId, cinemaId, quantity, now);
  }
  return back;
}
