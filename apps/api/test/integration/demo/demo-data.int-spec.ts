import { addDays, cinemaDateOf, cinemaDayRange, DayType, SeatType } from '@ticketify/shared';
import { Test, type TestingModule } from '@nestjs/testing';
import { buildRoomLayout } from '../../../prisma/seed/data';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { CinemasService } from '../../../src/modules/cinemas/cinemas.service';
import { DEMO_STOCK } from '../../../src/modules/demo/config';
import { DEMO_EMAIL_LIKE } from '../../../src/modules/demo/demo-accounts';
import { DemoClock } from '../../../src/modules/demo/demo-clock';
import { DemoModeRefused } from '../../../src/modules/demo/demo-guard';
import { DemoRunner } from '../../../src/modules/demo/demo-runner';
import { ROSTER_DAYS_AHEAD, rosterShifts } from '../../../src/modules/demo/roster';
import {
  plannedMovies,
  scheduleShowtimes,
  SHOWTIME_DAYS,
} from '../../../src/modules/demo/showtime-plan';
import { appTestEnv } from '../../support/app-env';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { createTestRedis, type TestRedis } from '../../support/redis';
import { SEPAY_TEST_ENV } from '../../support/sepay';

const TZ = 'Asia/Ho_Chi_Minh';
/** 12:00 in the cinema: the morning cashiers are on shift, the simulator works. */
const NOW = new Date('2026-12-01T05:00:00.000Z');

const DAY = 86_400_000;

/**
 * Demo data (docs/development/demo.md) on a real Postgres + Redis, through the real services: the
 * demo writes only into its own cinemas (MAIN and THUDUC, real ones, are left exactly as they
 * were), seed planning and backfill are idempotent, the daily job keeps 14 days ahead, purges only
 * old demo rows and keeps the stock on target, one simulator round makes valid orders inside the
 * till rules.
 */
describe('Demo data (real Postgres + Redis)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let moduleRef: TestingModule;
  let runner: DemoRunner;
  const clock = new DemoClock();
  const at = <T>(time: Date, fn: () => Promise<T>) => clock.at(time, fn);
  const count = async (sql: TemplateStringsArray, ...values: unknown[]) =>
    Number((await db.prisma.$queryRaw<{ n: bigint }[]>(sql, ...values))[0]!.n);
  /** Runs `fn` with some settings changed (AppConfig.get), as another environment would. */
  const withConfig = async <T>(changed: Record<string, unknown>, fn: () => Promise<T>) => {
    const { AppConfig } = await import('../../../src/config/app-config.service.js');
    const config = moduleRef.get(AppConfig);
    const original = config.get.bind(config);
    const spy = jest
      .spyOn(config, 'get')
      .mockImplementation((key: string) =>
        key in changed ? (changed[key] as never) : original(key as never),
      );
    try {
      return await fn();
    } finally {
      spy.mockRestore();
    }
  };
  /** Everything of the real cinemas the demo could have touched. */
  const real = { cinema: { isDemo: false } };
  const realState = async () => ({
    managers: await db.prisma.cinemaManager.findMany({ where: real, orderBy: { id: 'asc' } }),
    showtimes: await db.prisma.showtime.findMany({
      where: { room: real },
      select: { id: true, status: true, startsAt: true, updatedAt: true },
      orderBy: { id: 'asc' },
    }),
    bookings: await db.prisma.booking.findMany({
      where: { showtime: { room: real } },
      select: { id: true, status: true, updatedAt: true },
      orderBy: { id: 'asc' },
    }),
    seatsTaken: await db.prisma.showtimeSeat.count({
      where: { showtime: { room: real }, status: { not: 'AVAILABLE' } },
    }),
    stock: await db.prisma.productStock.findMany({ where: real, orderBy: { productId: 'asc' } }),
    stockRows: await db.prisma.inventoryTransaction.count({ where: real }),
    staff: await db.prisma.cinemaStaff.count({ where: real }),
    shifts: await db.prisma.staffShift.count({ where: { member: real } }),
    tills: await db.prisma.posShift.count({ where: real }),
  });
  let realBefore: Awaited<ReturnType<typeof realState>>;

  beforeAll(async () => {
    [db, redis] = await Promise.all([createTestDatabase(), createTestRedis()]);
    Object.assign(
      process.env,
      appTestEnv(
        { databaseUrl: db.url, redisUrl: redis.url },
        {
          ...SEPAY_TEST_ENV,
          DEMO_MODE: 'true',
          DEMO_DATABASES: new URL(db.url).pathname.slice(1),
          DEMO_RETENTION_DAYS: '90',
          // DEMO-01 alone, with one small room (below): a backfill of two days stays short.
          DEMO_CINEMA_COUNT: '1',
          DEMO_MANAGER_PIN: '135790',
          DEMO_SEPAY_WEBHOOK_SECRET: 'integration-test-demo-sepay-secret-0123',
        },
      ),
    );
    const { AppModule } = await import('../../../src/app.module.js');
    const { DemoModule } = await import('../../../src/modules/demo/demo.module.js');
    moduleRef = await Test.createTestingModule({ imports: [AppModule, DemoModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .compile();
    moduleRef.useLogger(false);
    await moduleRef.init();
    runner = moduleRef.get(DemoRunner);
    // The smallest layout buildRoomLayout takes (54 seats), instead of DEMO-01's 3 big rooms.
    runner.cinemaRooms = () => [{ cinemaCode: 'DEMO-01', name: 'Phòng 1', rows: 9, cols: 6 }];

    // Static data, as the seed makes it: prices, the real cinemas MAIN (from the migrations) and
    // THUDUC with their managers, a seeded room of MAIN, a film on show.
    const thuduc = await db.prisma.cinema.create({
      data: { code: 'THUDUC', name: 'Ticketify Thủ Đức', address: 'Thủ Đức', status: 'ACTIVE' },
    });
    for (const [code, cinemaId] of [
      ['main', (await db.prisma.cinema.findUniqueOrThrow({ where: { code: 'MAIN' } })).id],
      ['thuduc', thuduc.id],
    ] as const) {
      const manager = await db.prisma.user.create({
        data: {
          email: `quanly.${code}@test.local`,
          fullName: `Quản lý ${code}`,
          passwordHash: 'x',
          role: 'CINEMA_MANAGER',
        },
      });
      await db.prisma.cinemaManager.create({ data: { cinemaId, userId: manager.id } });
    }
    await db.prisma.seatPrice.createMany({
      data: Object.values(SeatType).flatMap((seatType) =>
        Object.values(DayType).map((dayType) => ({ seatType, dayType, price: 80_000 })),
      ),
    });
    const room = await db.prisma.room.create({
      data: { name: 'Phòng 1', rows: 9, cols: 6, cinema: { connect: { code: 'MAIN' } } },
    });
    await db.prisma.seat.createMany({
      data: buildRoomLayout(9, 6).map((seat) => ({ roomId: room.id, ...seat })),
    });
    await db.prisma.movie.create({
      data: {
        title: 'Phim demo',
        slug: 'phim-demo',
        duration: 100,
        ageRating: 'P',
        releaseDate: new Date('2026-11-20'),
        scheduleOpen: true,
        status: 'NOW_SHOWING',
      },
    });
    // A combo of one product, in stock at MAIN; the demo cinemas get theirs from the daily target.
    const popcorn = await db.prisma.product.create({ data: { name: 'Bắp demo' } });
    await db.prisma.combo.create({
      data: {
        name: 'Combo demo',
        price: 50_000,
        items: { create: [{ productId: popcorn.id, quantity: 1 }] },
      },
    });
    await db.prisma.productStock.create({
      data: {
        product: { connect: { id: popcorn.id } },
        cinema: { connect: { code: 'MAIN' } },
        quantity: 200,
      },
    });
  }, 60_000);

  afterAll(async () => {
    await moduleRef?.close();
    await Promise.all([db?.drop(), redis?.close()]);
  });

  it('refuses to run without DEMO_MODE', async () => {
    await withConfig({ DEMO_MODE: false }, async () => {
      expect(() => runner.assertSafe()).toThrow(DemoModeRefused);
      await expect(runner.purge(0)).rejects.toThrow(DemoModeRefused);
    });
  });

  it('seed planning twice makes the same showtimes and roster (no duplicates)', async () => {
    const plan = async () =>
      scheduleShowtimes(db.prisma, {
        now: NOW,
        timeZone: TZ,
        cleanupMinutes: 15,
        movies: await plannedMovies(db.prisma),
      });
    await plan();
    const showtimes = await db.prisma.showtime.count();
    expect(showtimes).toBeGreaterThan(SHOWTIME_DAYS); // several a day, today → +14
    await plan();
    expect(await db.prisma.showtime.count()).toBe(showtimes);

    const cashier = await db.prisma.user.create({
      data: { email: 'quay.seed@test.local', fullName: 'Q', passwordHash: 'x', role: 'POS_STAFF' },
    });
    const main = await db.prisma.cinema.findUniqueOrThrow({ where: { code: 'MAIN' } });
    await db.prisma.cinemaStaff.create({ data: { userId: cashier.id, cinemaId: main.id } });
    const lines = [{ userId: cashier.id, cinemaId: main.id, shifts: ['Sáng'] }];
    const first = await rosterShifts(db.prisma, { now: NOW, timeZone: TZ, lines });
    expect(first).toBe(ROSTER_DAYS_AHEAD + 2);
    expect(await rosterShifts(db.prisma, { now: NOW, timeZone: TZ, lines })).toBe(0);

    // A real customer's booking at MAIN: the demo must never touch it.
    const showtime = await db.prisma.showtime.findFirstOrThrow({ orderBy: { startsAt: 'asc' } });
    const customer = await db.prisma.user.create({
      data: { email: 'khach.that@test.local', fullName: 'Khách thật', passwordHash: 'x' },
    });
    await db.prisma.booking.create({
      data: {
        code: 'REALBK01',
        userId: customer.id,
        showtimeId: showtime.id,
        subtotal: 80_000,
        total: 80_000,
        expiresAt: showtime.startsAt,
        holdUntil: showtime.startsAt,
        idempotencyKey: 'real-1',
        requestHash: 'x',
        status: 'EXPIRED',
      },
    });
  });

  it('backfills past days through the services, and a second run adds nothing', async () => {
    realBefore = await realState();
    const report = await at(NOW, () => runner.backfill(2));
    expect(report.days).toBe(2);
    expect(report.steps['online paid (SePay)']).toBeGreaterThan(0);
    expect(report.steps['counter sale']).toBeGreaterThan(0);
    const closed =
      (report.steps['till handed over and closed'] ?? 0) +
      (report.steps['till closed for the cashier'] ?? 0);
    expect(report.steps['till opened']).toBe(closed);
    const refused = Object.keys(report.steps).filter((label) => label.includes('refused'));
    expect(refused.filter((label) => !label.includes('REVIEW_EXISTS'))).toEqual([]);

    const snapshot = async () => ({
      bookings: await db.prisma.booking.count(),
      payments: await db.prisma.payment.count(),
      tills: await db.prisma.posShift.count(),
      showtimes: await db.prisma.showtime.count(),
    });
    const before = await snapshot();
    const again = await at(NOW, () => runner.backfill(2));
    expect(again).toMatchObject({ days: 0, skipped: 2 });
    expect(await snapshot()).toEqual(before);

    // The demo cinema, approved by its own demo branch manager: no demo ADMIN.
    const demo = await db.prisma.cinema.findUniqueOrThrow({ where: { code: 'DEMO-01' } });
    expect(demo).toMatchObject({ isDemo: true, status: 'ACTIVE' });
    expect(await db.prisma.room.count({ where: { cinemaId: demo.id } })).toBe(1);
    expect(
      await db.prisma.user.count({ where: { email: { endsWith: '@demo.local' }, role: 'ADMIN' } }),
    ).toBe(0);
    const manager = await db.prisma.cinemaManager.findFirstOrThrow({
      where: { cinemaId: demo.id, unassignedAt: null },
      include: { user: { select: { email: true, role: true } } },
    });
    expect(manager.user).toEqual({ email: 'quanly.demo-01@demo.local', role: 'CINEMA_MANAGER' });
    // Snacks were sold out of a stock the demo manager set each morning.
    expect(
      await db.prisma.inventoryTransaction.count({
        where: { cinemaId: demo.id, type: 'ADJUSTMENT', actorId: manager.userId },
      }),
    ).toBeGreaterThan(0);
    expect(
      await db.prisma.inventoryTransaction.count({ where: { cinemaId: demo.id, type: 'SALE' } }),
    ).toBeGreaterThan(0);

    // Every demo till is closed; every paid booking has its tickets; nothing left half done.
    expect(await db.prisma.posShift.count({ where: { status: { not: 'CLOSED' } } })).toBe(0);
    expect(
      await count`SELECT count(*) AS n FROM bookings b WHERE b.status = 'CONFIRMED'
        AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.booking_id = b.id)`,
    ).toBe(0);
    expect(await count`SELECT count(*) AS n FROM bookings WHERE status = 'PENDING'`).toBe(0);
  }, 180_000);

  it('the daily job leaves the no-shows: 88–96 % of the tickets checked in', async () => {
    await at(NOW, () => runner.daily());
    const [row] = await db.prisma.$queryRaw<{ checked: bigint; total: bigint }[]>`
      SELECT count(*) FILTER (WHERE t.status = 'CHECKED_IN') AS checked, count(*) AS total
      FROM tickets t JOIN bookings b ON b.id = t.booking_id JOIN users u ON u.id = b.user_id
      JOIN showtimes s ON s.id = b.showtime_id
      WHERE u.email LIKE ${DEMO_EMAIL_LIKE} AND b.status = 'CONFIRMED' AND s.starts_at < ${NOW}`;
    const share = Number(row!.checked) / Number(row!.total);
    expect(Number(row!.total)).toBeGreaterThan(50);
    expect(share).toBeGreaterThanOrEqual(0.88);
    expect(share).toBeLessThanOrEqual(0.96);
  }, 120_000);

  it('the daily job keeps 14 days ahead and purges only old demo data', async () => {
    // 100 days later every backfilled row is past the 90-day retention.
    const later = new Date(NOW.getTime() + 100 * DAY);
    const result = await at(later, () => runner.daily());
    expect(result.purged.bookings).toBeGreaterThan(0);
    expect(result.purged.tills).toBeGreaterThan(0);
    expect(result.purged.stockRows).toBeGreaterThan(0);
    expect(result.purged.cinemas).toBe(0);

    const cutoff = cinemaDayRange(addDays(cinemaDateOf(later, TZ), -90), TZ).from;
    const demo = { cinema: { isDemo: true } };
    expect(
      await db.prisma.inventoryTransaction.count({ where: { ...demo, createdAt: { lt: cutoff } } }),
    ).toBe(0);
    expect(
      await db.prisma.booking.count({
        where: { showtime: { room: demo, startsAt: { lt: cutoff } } },
      }),
    ).toBe(0);
    expect(await db.prisma.posShift.count()).toBe(0);
    expect(await db.prisma.productStock.count({ where: { quantity: { lt: 0 } } })).toBe(0);

    // Showtimes and the demo roster on every day from today to +14, in the demo cinema only.
    const today = cinemaDateOf(later, TZ);
    for (let d = 0; d <= ROSTER_DAYS_AHEAD; d++) {
      const day = cinemaDayRange(addDays(today, d), TZ);
      expect(
        await db.prisma.showtime.count({
          where: { startsAt: { gte: day.from, lt: day.to }, room: demo },
        }),
      ).toBeGreaterThan(0);
      expect(
        await db.prisma.staffShift.count({
          where: {
            startAt: { gte: day.from, lt: day.to },
            member: { user: { email: { endsWith: '@demo.local' } } },
          },
        }),
      ).toBeGreaterThanOrEqual(3);
    }
  }, 180_000);

  it('backfill, daily job and purge left MAIN and THUDUC exactly as they were', async () => {
    expect(await realState()).toEqual(realBefore);
    expect(
      await db.prisma.booking.findUniqueOrThrow({ where: { code: 'REALBK01' } }),
    ).toMatchObject({ status: 'EXPIRED' });
    // No demo account works at a real cinema.
    expect(
      await db.prisma.cinemaStaff.count({
        where: { ...real, user: { email: { endsWith: '@demo.local' } } },
      }),
    ).toBe(0);
  });

  it('a simulator round sells within the till rules', async () => {
    const now = new Date(NOW.getTime() + 100 * DAY);
    await at(now, () => runner.planAhead());
    const first = await at(now, () => runner.simulate());
    expect(first['till opened']).toBeGreaterThan(0);
    const second = await at(new Date(now.getTime() + 5 * 60_000), () => runner.simulate());
    const all = { ...first, ...second };
    const refused = Object.keys(all).filter((label) => label.includes('refused'));
    expect(
      refused.filter((label) => label.includes('POS_SHIFT') || label.includes('COUNTER')),
    ).toEqual([]);
    expect(
      (second['online sale'] ?? 0) + (second['online hold left to expire'] ?? 0),
    ).toBeGreaterThan(0);

    // Every counter payment went into an OPEN till of its seller, opened inside their shift.
    expect(
      await count`SELECT count(*) AS n FROM payments p
        JOIN bookings b ON b.id = p.booking_id
        JOIN pos_shifts ps ON ps.id = p.pos_shift_id
        JOIN staff_shifts ss ON ss.id = ps.shift_assignment_id
        WHERE ps.staff_id <> b.user_id OR ps.opened_at < ss.start_at OR ps.opened_at > ss.end_at
           OR ps.counter_id IS NULL`,
    ).toBe(0);
    expect(
      await count`SELECT count(*) AS n FROM bookings b JOIN users u ON u.id = b.user_id
        WHERE u.email LIKE ${DEMO_EMAIL_LIKE} AND b.status = 'CONFIRMED'`,
    ).toBeGreaterThan(0);
  }, 120_000);

  it('the daily job keeps the stock on target over 30 days, purge included', async () => {
    // Every day at noon each product sells SOLD units; the daily job runs at 03:00 the next day.
    // Retention 10 days: the purge deletes history (adjustments included) along the way.
    const SOLD = 150;
    const demo = await db.prisma.cinema.findUniqueOrThrow({ where: { code: 'DEMO-01' } });
    const start = cinemaDayRange(addDays(cinemaDateOf(NOW, TZ), 200), TZ).from;
    await withConfig({ DEMO_RETENTION_DAYS: 10 }, async () => {
      for (let k = 0; k < 30; k++) {
        const morning = new Date(start.getTime() + k * DAY + 3 * 3_600_000);
        await at(morning, () => runner.daily());
        const expected = Math.max(
          DEMO_STOCK.minimum,
          Math.ceil(
            (DEMO_STOCK.daysOfCover * SOLD * Math.min(k, DEMO_STOCK.averageOverDays)) /
              DEMO_STOCK.averageOverDays,
          ),
        );
        const stock = await db.prisma.productStock.findMany({ where: { cinemaId: demo.id } });
        expect(stock.length).toBeGreaterThan(0);
        for (const row of stock) {
          expect(row.quantity).toBeGreaterThanOrEqual(expected * 0.8);
          expect(row.quantity).toBeLessThanOrEqual(expected * 1.2);
        }
        const noon = new Date(morning.getTime() + 9 * 3_600_000);
        await db.prisma.$executeRaw`
          UPDATE product_stocks SET quantity = quantity - ${SOLD}, updated_at = ${noon}
          WHERE cinema_id = ${demo.id}::uuid`;
      }
    });
    const last = new Date(start.getTime() + 29 * DAY);
    const cutoff = cinemaDayRange(addDays(cinemaDateOf(last, TZ), -10), TZ).from;
    expect(
      await db.prisma.inventoryTransaction.count({
        where: { cinemaId: demo.id, createdAt: { lt: cutoff } },
      }),
    ).toBe(0);
  }, 300_000);

  it('refuses to write once a cast cinema is no longer a demo one', async () => {
    await db.prisma.cinema.update({ where: { code: 'DEMO-01' }, data: { isDemo: false } });
    try {
      await expect(at(NOW, () => runner.planAhead())).rejects.toThrow(DemoModeRefused);
    } finally {
      await db.prisma.cinema.update({ where: { code: 'DEMO-01' }, data: { isDemo: true } });
    }
  });

  it('customers see the demo cinemas only with DEMO_MODE', async () => {
    const cinemas = moduleRef.get(CinemasService);
    const demo = await db.prisma.cinema.findUniqueOrThrow({ where: { code: 'DEMO-01' } });
    expect((await cinemas.listActive()).map((c) => c.code)).toContain('DEMO-01');
    await withConfig({ DEMO_MODE: false }, async () => {
      const codes = (await cinemas.listActive()).map((c) => c.code);
      expect(codes).toEqual(expect.arrayContaining(['MAIN', 'THUDUC']));
      expect(codes).not.toContain('DEMO-01');
      await expect(cinemas.getActive(demo.id)).rejects.toThrow();
    });
  });

  it('purge --cinemas deletes the demo cinemas and leaves the real ones as they were', async () => {
    const report = await runner.purge(0, { cinemas: true });
    expect(report.cinemas).toBe(1);
    expect(await db.prisma.cinema.count({ where: { isDemo: true } })).toBe(0);
    expect(await db.prisma.cinema.count({ where: { code: { in: ['MAIN', 'THUDUC'] } } })).toBe(2);
    // The simulator's showtimes and holds were in the demo cinema only.
    expect(await realState()).toEqual(realBefore);
  }, 120_000);
});
