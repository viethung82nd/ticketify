import { HttpStatus } from '@nestjs/common';
import { PosShiftErrorCode } from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import type { Prisma } from '../../generated/prisma/client';

type Tx = Prisma.TransactionClient;

const shiftRequired = (cinemaId: string) =>
  apiException(
    HttpStatus.CONFLICT,
    PosShiftErrorCode.POS_SHIFT_REQUIRED,
    'Open your counter shift at this cinema before selling',
    { cinemaId },
  );

/**
 * The OPEN shift of `staffId`, locked FOR SHARE until the caller's transaction ends, so a close
 * request or a manager closing it waits for the money being recorded (and then counts it).
 */
async function lockOpenShift(tx: Tx, staffId: string) {
  const [row] = await tx.$queryRaw<{ id: string; cinema_id: string }[]>`
    SELECT id, cinema_id FROM pos_shifts
    WHERE staff_id = ${staffId}::uuid AND status = 'OPEN'
    FOR SHARE`;
  return row;
}

/**
 * A counter sale (UC-S01, S02): the seller's OPEN shift at `cinemaId`, or `409 POS_SHIFT_REQUIRED`
 * when they have none there (never opened, or ended: a new one has to be opened). Nothing is ever
 * sold outside a shift.
 */
export async function requireOpenShift(tx: Tx, staffId: string, cinemaId: string): Promise<string> {
  const row = await lockOpenShift(tx, staffId);
  if (!row || row.cinema_id !== cinemaId) throw shiftRequired(cinemaId);
  return row.id;
}

/**
 * UC-M04, M05 (MC-15): money a manager or seller moves outside a sale (a counter refund, an
 * exchange top-up) goes into their OPEN shift at `cinemaId`, opened now (float 0) if they have
 * none. The partial unique index keeps one OPEN shift per person; two first moves racing both end
 * up on the same one. An OPEN shift at another cinema is a 409: end it there first.
 */
export async function openShiftOf(
  tx: Tx,
  staffId: string,
  cinemaId: string,
  now: Date,
): Promise<string> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await tx.$executeRaw`
      INSERT INTO pos_shifts (id, cinema_id, staff_id, status, opening_float, opened_at)
      VALUES (gen_random_uuid(), ${cinemaId}::uuid, ${staffId}::uuid, 'OPEN', 0, ${now})
      ON CONFLICT (staff_id) WHERE status = 'OPEN' DO NOTHING`;
    const row = await lockOpenShift(tx, staffId);
    // Closed between the insert and the lock: open the next one.
    if (!row) continue;
    if (row.cinema_id !== cinemaId) throw shiftRequired(cinemaId);
    return row.id;
  }
  throw new Error(`Could not open a POS shift for ${staffId} at ${cinemaId}`);
}
