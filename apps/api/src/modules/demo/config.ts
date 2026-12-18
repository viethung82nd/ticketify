import type { SeedRoom } from './showtime-plan';

/**
 * The demo cinemas (docs/development/demo.md), DEMO-01.. in this order, the first
 * DEMO_CINEMA_COUNT of them: 1–3 rooms each, so the cinemas differ in size.
 */
export const DEMO_CINEMAS = [
  { district: 'Quận 1', rooms: 3 },
  { district: 'Quận 7', rooms: 2 },
  { district: 'Gò Vấp', rooms: 1 },
  { district: 'Bình Thạnh', rooms: 2 },
  { district: 'Quận 3', rooms: 3 },
  { district: 'Tân Bình', rooms: 1 },
  { district: 'Quận 10', rooms: 2 },
  { district: 'Phú Nhuận', rooms: 1 },
  { district: 'Thủ Đức', rooms: 3 },
] as const;

/** Room n of a demo cinema has the n-th size (rows × cols, a layout buildRoomLayout accepts). */
const ROOM_SIZES = [
  { rows: 10, cols: 12 },
  { rows: 9, cols: 10 },
  { rows: 10, cols: 14 },
] as const;

export const demoCinemaCode = (index: number) => `DEMO-${String(index + 1).padStart(2, '0')}`;

/** The rooms of the demo cinema at `index` (0-based). */
export const demoRooms = (index: number): SeedRoom[] =>
  ROOM_SIZES.slice(0, DEMO_CINEMAS[index]!.rooms).map((size, r) => ({
    cinemaCode: demoCinemaCode(index),
    name: `Phòng ${r + 1}`,
    ...size,
  }));

/**
 * Snack stock of a demo cinema: every morning each product is set back to enough for
 * `daysOfCover` days at its average net sales of the last `averageOverDays` days, never below
 * `minimum` (a new cinema has no sales yet). Keep `averageOverDays` within DEMO_RETENTION_DAYS:
 * the purge deletes older history.
 */
export const DEMO_STOCK = { daysOfCover: 3, averageOverDays: 7, minimum: 300 } as const;

/** The stock target of a product that sold `sold` units (net) in the last `averageOverDays` days. */
export const stockTarget = (sold: number): number =>
  Math.max(
    DEMO_STOCK.minimum,
    Math.ceil((DEMO_STOCK.daysOfCover * Math.max(0, sold)) / DEMO_STOCK.averageOverDays),
  );
