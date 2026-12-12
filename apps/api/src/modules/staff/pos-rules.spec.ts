import {
  Audience,
  audienceDiscount,
  goodSeatBounds,
  goodSeatTier,
  isGoodSeat,
  orphanSeats,
  type RowSeat,
} from '@ticketify/shared';

/** Seats A1..An; `taken` numbers are not free. */
const row = (n: number, taken: number[] = [], name = 'A'): RowSeat[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `${name}${i + 1}`,
    row: name,
    number: i + 1,
    free: !taken.includes(i + 1),
  }));
const labels = (seats: RowSeat[]) => seats.map((seat) => seat.id);

describe('orphanSeats (S8)', () => {
  it('reports a single free seat left between the sale and a taken seat', () => {
    // A1 sold, selling A3: A2 is left alone.
    expect(labels(orphanSeats(row(6, [1]), ['A3']))).toEqual(['A2']);
  });

  it('reports a single free seat left at the end of the row', () => {
    expect(labels(orphanSeats(row(4), ['A2', 'A3']))).toEqual(['A1', 'A4']);
  });

  it('a gap of two or more is fine, and so is selling up to the wall', () => {
    expect(orphanSeats(row(6), ['A3', 'A4'])).toEqual([]);
    expect(orphanSeats(row(6), ['A1', 'A2'])).toEqual([]);
  });

  it('a seat that was alone before the sale is not the sale’s fault', () => {
    // A2 is already alone between A1 and A3; selling A4 leaves A5–A6 together.
    expect(orphanSeats(row(6, [1, 3]), ['A4'])).toEqual([]);
  });

  it('a missing seat (switched off) counts as a wall, other rows are ignored', () => {
    const seats = row(5).filter((seat) => seat.number !== 4);
    expect(labels(orphanSeats([...seats, ...row(3, [], 'B')], ['A2']))).toEqual(['A1', 'A3']);
  });
});

describe('audienceDiscount (UC-S04, kept for exchanges of tickets sold before)', () => {
  it('takes the percent off the seat price, rounded down to 1 000 đ', () => {
    expect(audienceDiscount(95_000, Audience.ADULT)).toBe(0);
    expect(audienceDiscount(95_000, Audience.STUDENT)).toBe(19_000);
    expect(audienceDiscount(95_000, Audience.CHILD_SENIOR)).toBe(28_000);
    expect(audienceDiscount(0, Audience.CHILD_SENIOR)).toBe(0);
  });
});

describe('good seats (GOOD_SEAT_ZONE)', () => {
  it('are the middle half of the rows and of the columns', () => {
    expect(goodSeatBounds(4)).toEqual({ from: 1, to: 3 });
    expect(goodSeatBounds(10)).toEqual({ from: 2, to: 8 });
    const room = { rows: 4, cols: 6 };
    const good: string[] = [];
    for (let r = 0; r < room.rows; r += 1) {
      for (let c = 0; c < room.cols; c += 1) {
        if (isGoodSeat(r, c, room)) good.push(`${String.fromCharCode(65 + r)}${c + 1}`);
      }
    }
    expect(good).toEqual(['B2', 'B3', 'B4', 'B5', 'C2', 'C3', 'C4', 'C5']);
  });

  it('a room of one row still has a middle', () => {
    expect(isGoodSeat(0, 1, { rows: 1, cols: 4 })).toBe(true);
    expect(isGoodSeat(0, 0, { rows: 1, cols: 4 })).toBe(false);
  });

  it('tiers: half or more free is MANY, under a fifth is FEW', () => {
    expect(goodSeatTier(12, 24)).toBe('MANY');
    expect(goodSeatTier(11, 24)).toBe('SOME');
    expect(goodSeatTier(5, 24)).toBe('SOME');
    expect(goodSeatTier(4, 24)).toBe('FEW');
    expect(goodSeatTier(0, 0)).toBe('FEW');
  });
});
