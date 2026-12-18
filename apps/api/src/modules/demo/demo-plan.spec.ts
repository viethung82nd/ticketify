import { DEMO_CINEMAS, DEMO_STOCK, demoCinemaCode, demoRooms, stockTarget } from './config';
import { DemoClock } from './demo-clock';
import { CHECK_IN_RATE, comesToDoor, DemoRandom } from './demo-random';
import { allocateParties, type PoolSeat } from './demo-seats';
import { runStories, STORY_WINDOW_MS, type Story } from './demo-stories';
import { buildRoomLayout } from './showtime-plan';

const seatsOf = (rows: string[], cols: number, coupleRow?: string): PoolSeat[] =>
  rows.flatMap((row) =>
    Array.from({ length: cols }, (_, i) => ({
      id: `${row}${i + 1}`,
      row,
      number: i + 1,
      type: row === coupleRow ? 'COUPLE' : 'STANDARD',
    })),
  );

describe('DemoRandom', () => {
  it('makes the same sequence for the same seed and key, another for another key', () => {
    const a = new DemoRandom(42, '2026-12-01');
    const b = new DemoRandom(42, '2026-12-01');
    const c = new DemoRandom(42, '2026-12-02');
    const seq = (r: DemoRandom) => Array.from({ length: 5 }, () => r.int(0, 1000));
    expect(seq(a)).toEqual(seq(b));
    expect(seq(new DemoRandom(42, '2026-12-01'))).not.toEqual(seq(c));
  });

  it('stays in range', () => {
    const r = new DemoRandom(1);
    for (let i = 0; i < 1000; i++) {
      const n = r.int(3, 7);
      expect(n >= 3 && n <= 7).toBe(true);
      expect(r.next()).toBeLessThan(1);
    }
  });
});

describe('allocateParties', () => {
  it('sells about the target, never a seat twice, parties of 1–6 side by side in one row', () => {
    const seats = seatsOf(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'], 12, 'I');
    const { parties, left } = allocateParties(seats, 60, new DemoRandom(7));
    const sold = parties.flat();
    expect(sold.length).toBeGreaterThanOrEqual(58);
    expect(sold.length).toBeLessThanOrEqual(61);
    expect(new Set(sold.map((s) => s.id)).size).toBe(sold.length);
    expect(sold.length + left.length).toBe(seats.length);
    for (const party of parties) {
      expect(party.length).toBeGreaterThanOrEqual(1);
      expect(party.length).toBeLessThanOrEqual(6);
      expect(new Set(party.map((s) => s.row)).size).toBe(1);
      party.forEach((seat, i) => i > 0 && expect(seat.number).toBe(party[i - 1]!.number + 1));
    }
  });

  it('sells couple seats by whole pairs', () => {
    const seats = seatsOf(['A'], 10, 'A');
    const { parties } = allocateParties(seats, 10, new DemoRandom(3));
    for (const party of parties) {
      expect(party.length % 2).toBe(0);
      expect(party[0]!.number % 2).toBe(1);
    }
  });
});

describe('comesToDoor', () => {
  const starts = Array.from({ length: 50 }, (_, i) => new Date(Date.UTC(2026, 11, 1, 2 + i)));
  const seats = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].flatMap((row) =>
    Array.from({ length: 12 }, (_, i) => `${row}${i + 1}`),
  );

  it('lets in 88–96 % of the parties, the same answer every time', () => {
    const answers = starts.flatMap((start) => seats.map((seat) => comesToDoor(7, start, seat)));
    const share = answers.filter(Boolean).length / answers.length;
    expect(share).toBeGreaterThan(0.88);
    expect(share).toBeLessThan(0.96);
    expect(Math.abs(share - CHECK_IN_RATE)).toBeLessThan(0.02);
    expect(starts.flatMap((start) => seats.map((seat) => comesToDoor(7, start, seat)))).toEqual(
      answers,
    );
  });

  it('gives another seed other no-shows', () => {
    const noShows = (seed: number) =>
      seats.filter((seat) => !comesToDoor(seed, starts[0]!, seat)).join();
    expect(noShows(1)).not.toEqual(noShows(2));
  });
});

describe('runStories', () => {
  const at = (minutes: number) => new Date(Date.UTC(2026, 11, 1, 10) + minutes * 60_000);

  it('runs each step at its own time on the demo clock, a story in order', async () => {
    const clock = new DemoClock();
    const seen: string[] = [];
    const step = (label: string, minutes: number) => ({
      at: at(minutes),
      label,
      run: () => {
        seen.push(`${label}@${clock.now().toISOString().slice(11, 16)}`);
        return Promise.resolve();
      },
    });
    const stories: Story[] = [
      { lane: 'a', steps: [step('hold', 0), step('pay', 3)] },
      { lane: 'b', steps: [step('open', 1)] },
    ];
    const report = await runStories(clock, stories, 2);
    expect(report).toEqual({ hold: 1, pay: 1, open: 1 });
    expect(seen).toContain('hold@10:00');
    expect(seen).toContain('open@10:01');
    expect(seen.indexOf('pay@10:03')).toBeGreaterThan(seen.indexOf('hold@10:00'));
  });

  it('a refused step ends its story and is counted with its error code', async () => {
    const clock = new DemoClock();
    const refused = Object.assign(new Error('no'), {
      getResponse: () => ({ code: 'SEAT_TAKEN' }),
    });
    const stories: Story[] = [
      {
        lane: 'a',
        steps: [
          { at: at(0), label: 'hold', run: () => Promise.reject(refused) },
          { at: at(STORY_WINDOW_MS / 60_000 + 5), label: 'pay', run: () => Promise.resolve() },
        ],
      },
    ];
    expect(await runStories(clock, stories, 1)).toEqual({ 'hold refused: SEAT_TAKEN': 1 });
  });

  it('never runs two stories of one lane at once', async () => {
    const clock = new DemoClock();
    let running = 0;
    let most = 0;
    const slow = () => async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
    };
    const stories: Story[] = Array.from({ length: 4 }, () => ({
      lane: 'cashier',
      steps: [{ at: at(0), label: 'sale', run: slow() }],
    }));
    await runStories(clock, stories, 4);
    expect(most).toBe(1);
  });
});

describe('demo cinemas (config.ts)', () => {
  it('are DEMO-01.. with 1–3 rooms of layouts buildRoomLayout accepts', () => {
    expect(DEMO_CINEMAS.map((_, i) => demoCinemaCode(i))).toEqual(
      Array.from({ length: 9 }, (_, i) => `DEMO-0${i + 1}`),
    );
    for (const [i, cinema] of DEMO_CINEMAS.entries()) {
      const rooms = demoRooms(i);
      expect(rooms).toHaveLength(cinema.rooms);
      expect(new Set(rooms.map((room) => room.name)).size).toBe(rooms.length);
      for (const room of rooms) {
        expect(room.cinemaCode).toBe(demoCinemaCode(i));
        expect(buildRoomLayout(room.rows, room.cols)).toHaveLength(room.rows * room.cols);
      }
    }
    // The default four differ in size.
    expect(new Set(DEMO_CINEMAS.slice(0, 4).map((c) => c.rooms)).size).toBeGreaterThan(1);
  });

  it('stock target: days of cover at the average sales, never below the minimum', () => {
    const { daysOfCover, averageOverDays, minimum } = DEMO_STOCK;
    expect(stockTarget(0)).toBe(minimum);
    expect(stockTarget(-50)).toBe(minimum); // more returned than sold
    const sold = 200 * averageOverDays; // 200 a day
    expect(stockTarget(sold)).toBe(Math.max(minimum, 200 * daysOfCover));
    expect(stockTarget(sold + 1)).toBeGreaterThan(stockTarget(sold));
  });
});
