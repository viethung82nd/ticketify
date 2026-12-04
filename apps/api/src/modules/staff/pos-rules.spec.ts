import { Audience, audienceDiscount, orphanSeats, type RowSeat } from '@ticketify/shared';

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

describe('audienceDiscount (UC-S04)', () => {
  it('takes the percent off the seat price, rounded down to 1 000 đ', () => {
    expect(audienceDiscount(95_000, Audience.ADULT)).toBe(0);
    expect(audienceDiscount(95_000, Audience.STUDENT)).toBe(19_000);
    expect(audienceDiscount(95_000, Audience.CHILD_SENIOR)).toBe(28_000);
    expect(audienceDiscount(0, Audience.CHILD_SENIOR)).toBe(0);
  });
});
