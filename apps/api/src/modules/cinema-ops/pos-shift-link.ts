import type { Prisma } from '../../generated/prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * UC-M08 (MC-15): the OPEN shift of `staffId` at `cinemaId`, opened now (float 0) if they have
 * none, locked FOR SHARE until the caller's transaction ends, so a manager closing it waits for
 * the money being recorded (and is then counted), or the money waits for the close and goes into
 * a new shift. The partial unique index keeps one OPEN shift per person and cinema; two first
 * sales racing both end up on the same one.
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
      ON CONFLICT (staff_id, cinema_id) WHERE status = 'OPEN' DO NOTHING`;
    const [row] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM pos_shifts
      WHERE staff_id = ${staffId}::uuid AND cinema_id = ${cinemaId}::uuid AND status = 'OPEN'
      FOR SHARE`;
    // Closed between the insert and the lock: open the next one.
    if (row) return row.id;
  }
  throw new Error(`Could not open a POS shift for ${staffId} at ${cinemaId}`);
}
