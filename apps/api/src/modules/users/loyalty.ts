import { LOYALTY } from '@ticketify/shared';
import type { Prisma } from '../../generated/prisma/client';

type Tx = Prisma.TransactionClient;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A booking just became CONFIRMED (UC-C02): its owner earns ⌊total / 1 000⌋ points, its total is
 * added to their lifetime spend, and the tier follows (never down: GREATEST over the enum order).
 *
 * Idempotent: the EARN row is inserted with ON CONFLICT DO NOTHING on the one-EARN-per-booking
 * index, and the user row only changes when that insert did, so a confirmation replayed (two
 * IPNs, a late IPN after a review) never pays twice. ON CONFLICT rather than catching a unique
 * violation, because an error would abort the payment's transaction.
 *
 * Counter bookings (channel POS) earn nothing: they belong to the member of staff who sold them.
 *
 * Runs in the transaction that confirms the booking, after its seats, voucher and stock.
 */
export async function awardPoints(tx: Tx, bookingId: string, now: Date): Promise<number> {
  const expiresAt = new Date(now.getTime() + LOYALTY.pointsValidDays * DAY_MS);
  const [earned] = await tx.$queryRaw<{ user_id: string; delta: number; total: number }[]>`
    INSERT INTO loyalty_point_ledger (id, user_id, delta, reason, booking_id, expires_at, created_at)
    SELECT gen_random_uuid(), b.user_id, b.total / ${LOYALTY.vndPerPoint}, 'EARN', b.id,
           ${expiresAt}, ${now}
    FROM bookings b
    WHERE b.id = ${bookingId}::uuid AND b.total >= ${LOYALTY.vndPerPoint} AND b.channel <> 'POS'
    ON CONFLICT (booking_id) WHERE reason = 'EARN' DO NOTHING
    RETURNING user_id, delta, (SELECT total FROM bookings WHERE id = ${bookingId}::uuid) AS total`;
  if (!earned) return 0;
  await tx.$executeRaw`
    UPDATE users
    SET points_balance = points_balance + ${earned.delta},
        lifetime_spend = lifetime_spend + ${earned.total},
        tier = GREATEST(tier, CASE
          WHEN lifetime_spend + ${earned.total} >= ${LOYALTY.tierThresholds.VVIP} THEN 'VVIP'
          WHEN lifetime_spend + ${earned.total} >= ${LOYALTY.tierThresholds.VIP} THEN 'VIP'
          ELSE 'MEMBER' END::member_tier),
        updated_at = ${now}
    WHERE id = ${earned.user_id}::uuid`;
  return earned.delta;
}

/**
 * UC-M04 (MC-10): a refunded booking takes back the points it earned, capped at the balance (the
 * customer may have spent some), and its total leaves the lifetime spend; the tier stays (it
 * never goes down). One REFUND row per booking at most: the caller holds the booking FOR UPDATE
 * and refunds a booking once. Returns the points taken back.
 */
export async function reversePoints(tx: Tx, bookingId: string, now: Date): Promise<number> {
  const [earn] = await tx.$queryRaw<{ user_id: string; delta: number; total: number }[]>`
    SELECT l.user_id, l.delta, b.total FROM loyalty_point_ledger l JOIN bookings b ON b.id = l.booking_id
    WHERE l.booking_id = ${bookingId}::uuid AND l.reason = 'EARN'`;
  if (!earn) return 0;
  const [user] = await tx.$queryRaw<{ points_balance: number }[]>`
    SELECT points_balance FROM users WHERE id = ${earn.user_id}::uuid FOR UPDATE`;
  const taken = Math.min(earn.delta, user?.points_balance ?? 0);
  if (taken > 0) {
    await tx.loyaltyPointLedger.create({
      data: { userId: earn.user_id, delta: -taken, reason: 'REFUND', bookingId, createdAt: now },
    });
  }
  await tx.$executeRaw`
    UPDATE users SET points_balance = points_balance - ${taken},
                     lifetime_spend = GREATEST(lifetime_spend - ${earn.total}, 0),
                     updated_at = ${now}
    WHERE id = ${earn.user_id}::uuid`;
  return taken;
}
