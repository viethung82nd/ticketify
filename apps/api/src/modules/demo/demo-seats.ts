import type { DemoRandom } from './demo-random';

export interface PoolSeat {
  id: string;
  row: string;
  number: number;
  type: string;
}

/** Party sizes: mostly couples, some groups, never more than the 6 seats a booking allows. */
const SIZES = [1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 6];

/**
 * Cuts the free seats of a showtime into parties of `target` seats in all, side by side from the
 * middle rows outwards, each row filled from its first seat so a sale rarely leaves a single gap.
 * Couple seats go two by two (a pair is seats 2k-1 and 2k). Parties never share a seat, so they can
 * be sold at the same time. Returns the parties and the seats nobody took.
 */
export function allocateParties(
  seats: readonly PoolSeat[],
  target: number,
  rng: DemoRandom,
): { parties: PoolSeat[][]; left: PoolSeat[] } {
  const rows = new Map<string, PoolSeat[]>();
  for (const seat of [...seats].sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number)) {
    rows.set(seat.row, [...(rows.get(seat.row) ?? []), seat]);
  }
  const names = [...rows.keys()];
  const middle = (names.length - 1) * 0.6;
  names.sort((a, b) => Math.abs(names.indexOf(a) - middle) - Math.abs(names.indexOf(b) - middle));

  const parties: PoolSeat[][] = [];
  const left: PoolSeat[] = [];
  let taken = 0;
  for (const name of names) {
    const row = rows.get(name)!;
    let cursor = 0;
    while (cursor < row.length && taken < target) {
      const couple = row[cursor]!.type === 'COUPLE';
      let size = couple ? 2 : rng.pick(SIZES);
      size = Math.min(size, row.length - cursor, couple ? 6 : target - taken);
      if (couple && size % 2 === 1) size = Math.max(size - 1, 0);
      if (size === 0) break;
      parties.push(row.slice(cursor, cursor + size));
      cursor += size;
      taken += size;
    }
    left.push(...row.slice(cursor));
  }
  return { parties, left };
}
