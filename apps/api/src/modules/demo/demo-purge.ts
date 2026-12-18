import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '../../generated/prisma/client';
import { DEMO_EMAIL_LIKE } from './demo-accounts';

export interface PurgeReport {
  bookings: number;
  tills: number;
  showtimes: number;
  /** Stock history rows deleted: the demo cinemas' (by date), and old demo orders' elsewhere. */
  stockRows: number;
  /** Demo cinemas deleted (`cinemas` option). */
  cinemas: number;
}

/**
 * Deletes the demo business data from before `cutoff`, children before parents (every foreign
 * key to bookings, payments, tickets, tills and showtimes is RESTRICT): in the demo cinemas
 * (`is_demo`), every booking of a showtime that started before it, with its payments, tickets,
 * refunds, exchanges, ledger rows and outbox events, every till opened before it with its snack
 * orders, roster lines, stock history (receipts, adjustments, sales: the daily job sets the stock
 * back to its target, nothing to undo) and showtimes left without bookings; and the reviews,
 * notifications and audit rows of demo users. Rows of demo users left in a real cinema by the demo
 * runs of before 18/12/2026 go the same way, their stock history undone on `product_stocks`
 * (`undoStockOf`); nothing else of a real cinema is touched. With `cinemas` (and `cutoff` past
 * everything) the demo cinemas go too, with their rooms, seats, staff and stock. The demo users
 * stay. One transaction: all or nothing.
 */
export async function purgeDemoData(
  prisma: PrismaClient,
  cutoff: Date,
  options: { cinemas?: boolean } = {},
): Promise<PurgeReport> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`
        CREATE TEMP TABLE demo_purge_cinemas ON COMMIT DROP AS SELECT id FROM cinemas WHERE is_demo`;
      await tx.$executeRaw`
        CREATE TEMP TABLE demo_purge_bookings ON COMMIT DROP AS
        SELECT b.id FROM bookings b
        JOIN users u ON u.id = b.user_id JOIN showtimes s ON s.id = b.showtime_id
        JOIN rooms r ON r.id = s.room_id
        WHERE s.starts_at < ${cutoff}
          AND (r.cinema_id IN (SELECT id FROM demo_purge_cinemas) OR u.email LIKE ${DEMO_EMAIL_LIKE})`;
      await tx.$executeRaw`
        CREATE TEMP TABLE demo_purge_payments ON COMMIT DROP AS
        SELECT id FROM payments WHERE booking_id IN (SELECT id FROM demo_purge_bookings)`;
      await tx.$executeRaw`
        CREATE TEMP TABLE demo_purge_tills ON COMMIT DROP AS
        SELECT p.id FROM pos_shifts p JOIN users u ON u.id = p.staff_id
        WHERE p.opened_at < ${cutoff}
          AND (p.cinema_id IN (SELECT id FROM demo_purge_cinemas) OR u.email LIKE ${DEMO_EMAIL_LIKE})`;

      const stockRows =
        (await undoStockOf(tx)) +
        (await tx.$executeRaw`
          DELETE FROM inventory_transactions
          WHERE cinema_id IN (SELECT id FROM demo_purge_cinemas) AND created_at < ${cutoff}`);

      const inBookings = 'IN (SELECT id FROM demo_purge_bookings)';
      const inPayments = 'IN (SELECT id FROM demo_purge_payments)';
      // Fixed SQL only: the interpolations above are table-name fragments of this file.
      for (const statement of [
        `DELETE FROM booking_exchanges WHERE old_booking_id ${inBookings} OR new_booking_id ${inBookings} OR payment_id ${inPayments}`,
        `DELETE FROM ticket_reprints WHERE booking_id ${inBookings}`,
        `DELETE FROM cinema_feedback WHERE booking_id ${inBookings}`,
        `DELETE FROM refund_requests WHERE booking_id ${inBookings} OR payment_id ${inPayments}`,
        `DELETE FROM sepay_transactions WHERE payment_id ${inPayments}`,
        `DELETE FROM reconciliation_lines WHERE payment_id ${inPayments}`,
        `DELETE FROM payments WHERE id ${inPayments}`,
        `DELETE FROM tickets WHERE booking_id ${inBookings}`,
        `UPDATE showtime_seats SET status = 'AVAILABLE', booking_id = NULL, held_until = NULL
           WHERE booking_id ${inBookings}`,
        `DELETE FROM loyalty_point_ledger WHERE booking_id ${inBookings}`,
        `DELETE FROM outbox_events WHERE aggregate_id IN (SELECT id::text FROM demo_purge_bookings)`,
      ]) {
        await tx.$executeRawUnsafe(statement);
      }
      const bookings = await tx.$executeRawUnsafe(`DELETE FROM bookings WHERE id ${inBookings}`);

      await tx.$executeRaw`
        DELETE FROM concession_orders WHERE pos_shift_id IN (SELECT id FROM demo_purge_tills)`;
      await tx.$executeRaw`
        DELETE FROM refund_requests WHERE pos_shift_id IN (SELECT id FROM demo_purge_tills)`;
      const tills = await tx.$executeRaw`
        DELETE FROM pos_shifts p WHERE p.id IN (SELECT id FROM demo_purge_tills)
          AND NOT EXISTS (SELECT 1 FROM payments pay WHERE pay.pos_shift_id = p.id)`;

      await tx.$executeRaw`
        DELETE FROM staff_shifts ss USING users u
        WHERE u.id = ss.user_id AND ss.end_at < ${cutoff}
          AND (ss.cinema_id IN (SELECT id FROM demo_purge_cinemas) OR u.email LIKE ${DEMO_EMAIL_LIKE})`;
      const movies = await tx.$queryRaw<{ movie_id: string }[]>`
        DELETE FROM reviews r USING users u
        WHERE u.id = r.user_id AND u.email LIKE ${DEMO_EMAIL_LIKE} AND r.created_at < ${cutoff}
        RETURNING r.movie_id`;
      // Same totals as ReviewsService.recount, for the movies that lost a review.
      await tx.$executeRaw`
        UPDATE movies m SET review_count = s.count, rating_total = s.total
        FROM (
          SELECT mv.id, count(r.id)::int AS count, COALESCE(sum(r.rating), 0)::int AS total
          FROM movies mv LEFT JOIN reviews r ON r.movie_id = mv.id AND r.status = 'VISIBLE'
          WHERE mv.id = ANY(${[...new Set(movies.map((m) => m.movie_id))]}::uuid[])
          GROUP BY mv.id
        ) s
        WHERE m.id = s.id`;
      await tx.$executeRaw`
        DELETE FROM notifications n USING users u
        WHERE u.id = n.user_id AND u.email LIKE ${DEMO_EMAIL_LIKE} AND n.created_at < ${cutoff}`;
      await tx.$executeRaw`
        DELETE FROM audit_logs a USING users u
        WHERE u.id = a.actor_id AND u.email LIKE ${DEMO_EMAIL_LIKE} AND a.created_at < ${cutoff}`;

      const showtimes = await tx.$executeRaw`
        DELETE FROM showtimes s USING rooms r
        WHERE r.id = s.room_id AND r.cinema_id IN (SELECT id FROM demo_purge_cinemas)
          AND s.starts_at < ${cutoff}
          AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.showtime_id = s.id)`;
      const cinemas = options.cinemas ? await deleteDemoCinemas(tx) : 0;
      return { bookings, tills, showtimes, stockRows, cinemas };
    },
    { timeout: 10 * 60_000, maxWait: 10_000 },
  );
}

/**
 * Demo cinemas, after all their business data is gone: their staff, managers, stock, price rules,
 * roster lines and rooms (seats, room scopes, templates and counters cascade), then the cinemas.
 */
async function deleteDemoCinemas(tx: Prisma.TransactionClient): Promise<number> {
  const inCinemas = 'IN (SELECT id FROM demo_purge_cinemas)';
  // Fixed SQL only.
  for (const statement of [
    `DELETE FROM staff_shifts WHERE cinema_id ${inCinemas}`,
    `DELETE FROM cinema_staff WHERE cinema_id ${inCinemas}`,
    `DELETE FROM cinema_managers WHERE cinema_id ${inCinemas}`,
    `DELETE FROM product_stocks WHERE cinema_id ${inCinemas}`,
    `DELETE FROM inventory_transactions WHERE cinema_id ${inCinemas}`,
    `DELETE FROM price_rules WHERE cinema_id ${inCinemas}`,
    `DELETE FROM rooms WHERE cinema_id ${inCinemas}`,
  ]) {
    await tx.$executeRawUnsafe(statement);
  }
  return tx.$executeRawUnsafe(`DELETE FROM cinemas WHERE id ${inCinemas}`);
}

/**
 * Old demo orders of a real cinema (demo runs of before 18/12/2026): deletes the stock history
 * rows of the bookings and snack orders about to be purged and takes their net change back off
 * `product_stocks`, so that stock stays the sum of its history. That UPDATE writes history rows of
 * its own (the trigger): marked with a reference of this purge, they are deleted as well.
 */
async function undoStockOf(tx: Prisma.TransactionClient): Promise<number> {
  const marker = `demo-purge:${randomUUID()}`;
  await tx.$queryRaw`SELECT set_config('ticketify.inventory_ref', ${marker}, true)`;
  const [gone] = await tx.$queryRaw<{ rows: number }[]>`
    WITH gone AS (
      DELETE FROM inventory_transactions
      WHERE reference IN (
        SELECT code FROM bookings WHERE id IN (SELECT id FROM demo_purge_bookings)
        UNION ALL
        SELECT code FROM concession_orders WHERE pos_shift_id IN (SELECT id FROM demo_purge_tills))
        AND cinema_id NOT IN (SELECT id FROM demo_purge_cinemas)
      RETURNING cinema_id, product_id, quantity
    ), net AS (
      SELECT cinema_id, product_id, sum(quantity)::int AS quantity FROM gone GROUP BY 1, 2
    ), undone AS (
      UPDATE product_stocks s SET quantity = s.quantity - net.quantity, updated_at = now()
      FROM net
      WHERE s.cinema_id = net.cinema_id AND s.product_id = net.product_id AND net.quantity <> 0
    )
    SELECT count(*)::int AS rows FROM gone`;
  await tx.$executeRaw`DELETE FROM inventory_transactions WHERE reference = ${marker}`;
  return gone?.rows ?? 0;
}
