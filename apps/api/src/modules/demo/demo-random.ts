/**
 * Seeded PRNG (mulberry32), so a backfill with the same DEMO_RANDOM_SEED makes the same plan.
 * Every day and every simulator tick gets its own stream (`seed` mixed with a key), so skipping a
 * day already done does not change the days after it.
 */
export class DemoRandom {
  private state: number;

  constructor(seed: number, key = '') {
    let h = seed >>> 0;
    for (const char of key) h = Math.imul(h ^ char.charCodeAt(0), 0x9e3779b1) >>> 0;
    this.state = h;
  }

  /** [0, 1) */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Integer in [min, max]. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new RangeError('pick() from an empty list');
    return items[Math.floor(this.next() * items.length)]!;
  }

  shuffle<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  }
}

/** Share of paid parties that come to the door; the rest are no-shows. */
export const CHECK_IN_RATE = 0.92;

/**
 * Whether the party whose first seat (row + number) is `seat` comes to the showtime starting at
 * `startsAt`: CHECK_IN_RATE of them. Keyed by what the backfill knows before the booking exists,
 * so the backfill, the simulator and the daily job give a party the same answer.
 */
export const comesToDoor = (seed: number, startsAt: Date, seat: string): boolean =>
  new DemoRandom(seed, `door:${startsAt.toISOString()}:${seat}`).chance(CHECK_IN_RATE);
