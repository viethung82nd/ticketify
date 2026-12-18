import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  addDays,
  cinemaDateOf,
  cinemaDayRange,
  cinemaInstantOf,
  cinemaTimeOf,
  Role,
} from '@ticketify/shared';
import { AppConfig } from '../../config/app-config.service';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BookingQueueProducer } from '../../infra/queue/booking-queue.producer';
import { expireBookingJobId } from '../../infra/queue/booking-queue';
import { PasswordHasher } from '../auth/password/password-hasher';
import { BookingExpiryService } from '../bookings/booking-expiry.service';
import { BookingService } from '../bookings/booking.service';
import { ExchangesService } from '../cinema-ops/exchanges.service';
import { InventoryService } from '../cinema-ops/inventory.service';
import { PosShiftsService } from '../cinema-ops/pos-shifts.service';
import { RefundsService } from '../cinema-ops/refunds.service';
import { SepayConfig } from '../payment/sepay/sepay.config';
import { SepayPaymentService } from '../payment/sepay/sepay-payment.service';
import { SEPAY_HEADERS, signSepayWebhook } from '../payment/sepay/sepay-webhook.validator';
import { reviewRateKey, ReviewsService } from '../reviews/reviews.service';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { bookingRateKey } from '../bookings/booking-rate-limiter';
import { pinKey } from '../cinema-ops/manager-approval.service';
import { paymentCreateRateKey } from '../payment/payment-rate-limiter';
import { checkInCodeKey } from '../tickets/check-in-code-limiter';
import { ConcessionsService } from '../staff/concessions.service';
import { PosService } from '../staff/pos.service';
import { CheckInService } from '../tickets/check-in.service';
import {
  DEMO_EMAIL_LIKE,
  type DemoCast,
  type DemoCinema,
  demoRosterLines,
  ensureDemoCast,
} from './demo-accounts';
import { DEMO_STOCK, demoRooms, stockTarget } from './config';
import { DemoClock } from './demo-clock';
import { assertDemoMode, DemoModeRefused } from './demo-guard';
import { type PurgeReport, purgeDemoData } from './demo-purge';
import { comesToDoor, DemoRandom } from './demo-random';
import { allocateParties, type PoolSeat } from './demo-seats';
import { runStories, STORY_WINDOW_MS, type Story, type StoryReport } from './demo-stories';
import { rosterShifts } from './roster';
import { plannedMovies, scheduleShowtimes, type SeedRoom } from './showtime-plan';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const OPENING_FLOAT = 1_000_000;
/** The simulator stops selling a showtime past this share of its seats. */
const FILL_CAP = 0.85;
/** The simulator works the cinemas' opening hours, cinema time. */
const SIM_OPEN = '08:00';
const SIM_CLOSE = '23:30';

const RATES = {
  pos: 0.3,
  combo: 0.25,
  abandoned: 0.08,
  refund: 0.02,
  exchange: 0.01,
  review: 0.12,
  tillDiff: 0.05,
  tillClosedForStaff: 0.02,
} as const;

const REVIEWS = [
  null,
  'Phim hay, đáng tiền vé.',
  'Hình ảnh đẹp, âm thanh tốt.',
  'Kịch bản hơi dài nhưng vẫn cuốn.',
  'Cả nhà đều thích.',
  'Diễn xuất ổn, cái kết bất ngờ.',
  'Xem lần hai vẫn thấy hay.',
];

interface ShowtimeRow {
  id: string;
  starts_at: Date;
  ends_at: Date;
  cinema_id: string;
  movie_slug: string;
  release_date: Date;
}

interface Till {
  cinemaId: string;
  cashierId: string;
  from: Date;
  to: Date;
}

export interface BackfillReport {
  days: number;
  skipped: number;
  showtimes: number;
  steps: StoryReport;
}

/**
 * Makes and keeps the demo data (docs/development/demo.md) in the demo cinemas (`is_demo`, never
 * a real one) through the API's own services, so every rule is checked as for a real user: holds,
 * SePay webhooks (signed here with DEMO_SEPAY_WEBHOOK_SECRET, never sent to SePay), counter sales
 * and tills, check-ins, refunds, exchanges, stock, reviews. Only the plan (showtimes, roster) and
 * the static data (cinemas, accounts) are written directly, as the seed does. Every public method
 * checks the guard first.
 */
@Injectable()
export class DemoRunner {
  private readonly logger = new Logger('Demo');
  private castCache?: DemoCast;
  /**
   * The rooms of each demo cinema: config.ts. The integration test gives one small room so it runs
   * fast; a forked backfill shard always uses config.ts.
   */
  cinemaRooms: (index: number) => SeedRoom[] = demoRooms;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly config: AppConfig,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** The services live in their feature modules: found anywhere in the application. */
  private service<T>(type: Type<T>): T {
    return this.moduleRef.get(type, { strict: false });
  }

  private get demoClock(): DemoClock {
    if (!(this.clock instanceof DemoClock)) throw new Error('The demo tools need DemoClock');
    return this.clock;
  }

  /** Lanes run side by side, a little below the Prisma pool (DATABASE_POOL_MAX). */
  private get concurrency(): number {
    return Math.max(2, this.config.get('DATABASE_POOL_MAX') - 2);
  }

  private get tz(): string {
    return this.config.get('CINEMA_TZ');
  }

  /** Throws `DemoModeRefused` unless this is plainly a local dev/demo database with DEMO_MODE. */
  assertSafe(): string {
    return assertDemoMode({
      demoMode: this.config.get('DEMO_MODE'),
      nodeEnv: this.config.get('NODE_ENV'),
      databaseUrl: this.config.get('DATABASE_URL'),
      allowedDatabases: this.config.get('DEMO_DATABASES'),
      webhookSecret: this.config.get('SEPAY_WEBHOOK_SECRET'),
      demoWebhookSecret: this.config.get('DEMO_SEPAY_WEBHOOK_SECRET'),
    });
  }

  /** DEMO_MANAGER_PIN: the demo managers' PIN, never written in code or docs. */
  private get managerPin(): string {
    const pin = this.config.get('DEMO_MANAGER_PIN');
    if (!pin) throw new Error('Set DEMO_MANAGER_PIN (6 digits): the demo managers approve with it');
    return pin;
  }

  /**
   * The demo cinemas and accounts, made on first use (a parallel backfill makes them before
   * forking). Every call checks again that the cinemas are still demo ones: `DemoModeRefused`
   * before anything is written into a real cinema.
   */
  async cast(): Promise<DemoCast> {
    this.assertSafe();
    this.castCache ??= await ensureDemoCast(this.prisma, this.service(PasswordHasher), {
      managerPin: this.managerPin,
      cinemaCount: this.config.get('DEMO_CINEMA_COUNT'),
      now: this.clock.now(),
      rooms: this.cinemaRooms,
    });
    const real = await this.prisma.cinema.findMany({
      where: { id: { in: this.castCache.cinemas.map((c) => c.id) }, isDemo: false },
      select: { code: true },
    });
    if (real.length > 0) {
      throw new DemoModeRefused(
        `Refusing to touch demo data: ${real.map((c) => c.code).join(', ')} not a demo cinema`,
      );
    }
    return this.castCache;
  }

  /** The branch manager approving at `cinemaId` (its one active manager). */
  private managerOf(cinemaId: string): { id: string; role: Role } {
    const cinema = this.castCache?.cinemas.find((c) => c.id === cinemaId);
    if (!cinema) throw new Error(`Cinema ${cinemaId} has no demo manager`);
    return { id: cinema.managerId, role: Role.CINEMA_MANAGER };
  }

  // ─── Plan ───

  /**
   * Showtimes today → +14 days and the demo roster yesterday → +14 days in the demo cinemas
   * (both idempotent).
   */
  async planAhead(): Promise<{ showtimes: number; shifts: number }> {
    this.assertSafe();
    const now = this.clock.now();
    const { cinemas } = await this.cast();
    const showtimes = await this.schedule(cinemas, { now });
    // Yesterday (its evening shift runs past midnight) to ROSTER_DAYS_AHEAD days ahead.
    const shifts = await rosterShifts(this.prisma, {
      now,
      timeZone: this.tz,
      lines: demoRosterLines(cinemas),
    });
    return { showtimes, shifts };
  }

  /** Showtimes in the rooms of `cinemas`, planned cinema by cinema (each opens at 09:00). */
  private async schedule(
    cinemas: DemoCinema[],
    options: { now: Date; from?: string; days?: number },
  ): Promise<number> {
    const movies = await plannedMovies(this.prisma);
    let created = 0;
    for (const cinema of cinemas) {
      const made = await scheduleShowtimes(this.prisma, {
        ...options,
        timeZone: this.tz,
        cleanupMinutes: this.config.get('SHOWTIME_CLEANUP_MINUTES'),
        movies,
        rooms: cinema.rooms,
      });
      created += made.created;
    }
    return created;
  }

  // ─── Backfill ───

  /**
   * The `days` days before today, oldest first, at the cinemas of `shard` (every n-th demo cinema):
   * showtimes, roster, then the day's sales, tills, check-ins, refunds, exchanges and reviews at
   * their own past times (DemoClock). A cinema day that already has demo bookings is skipped, so
   * running it again adds nothing.
   *
   * Refused while a worker serves the booking queue: its sweep would expire, in real time, the
   * past holds between their hold and their payment.
   */
  async backfill(days: number, shard = { index: 0, count: 1 }): Promise<BackfillReport> {
    this.assertSafe();
    const queue = this.service(BookingQueueProducer).queue;
    // CLIENT LIST is server-wide: only workers on this Redis database count.
    const db = new URL(this.config.get('REDIS_URL')).pathname.slice(1) || '0';
    const workers = (await queue.getWorkers()) as { db?: string }[];
    if (workers.some((worker) => (worker.db ?? '0') === db)) {
      throw new Error('Stop the worker (pnpm dev:worker) during the backfill, then start it again');
    }
    const today = cinemaDateOf(this.clock.now(), this.tz);
    const report: BackfillReport = { days: 0, skipped: 0, showtimes: 0, steps: {} };
    // A shard (one process of a parallel backfill) takes whole cinemas: no two processes share
    // a cashier, a counter, a door, a manager or a showtime.
    const cinemas = (await this.cast()).cinemas.filter((_, i) => i % shard.count === shard.index);
    if (cinemas.length === 0) return report;
    // A new cinema's first stock, before the first online holds (up to 3 days before a show).
    const historyStart = cinemaDayRange(addDays(today, -days - 4), this.tz).from;
    await this.demoClock.at(historyStart, () => this.firstStock(cinemas));
    for (let d = days; d >= 1; d--) {
      const date = addDays(today, -d);
      if (await this.hasDemoBookings(date, cinemas)) {
        report.skipped++;
        continue;
      }
      const made = await this.backfillDay(date, cinemas, report.steps);
      report.days++;
      report.showtimes += made;
      this.logger.log(`Backfilled ${date}: ${made} showtimes`);
    }
    return report;
  }

  private async hasDemoBookings(date: string, cinemas: DemoCinema[]): Promise<boolean> {
    const { from, to } = cinemaDayRange(date, this.tz);
    const [row] = await this.prisma.$queryRaw<{ found: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM bookings b JOIN users u ON u.id = b.user_id
        JOIN showtimes s ON s.id = b.showtime_id JOIN rooms r ON r.id = s.room_id
        WHERE u.email LIKE ${DEMO_EMAIL_LIKE} AND s.starts_at >= ${from} AND s.starts_at < ${to}
          AND r.cinema_id = ANY(${cinemas.map((c) => c.id)}::uuid[])
      ) AS found`;
    return row?.found ?? false;
  }

  private async backfillDay(
    date: string,
    cinemas: DemoCinema[],
    report: StoryReport,
  ): Promise<number> {
    const cast = await this.cast();
    const tz = this.tz;
    const dayStart = cinemaDayRange(date, tz).from;
    await this.schedule(cinemas, {
      now: new Date(dayStart.getTime() - 24 * HOUR),
      from: date,
      days: 1,
    });
    await rosterShifts(this.prisma, {
      now: new Date(dayStart.getTime() - 24 * HOUR),
      timeZone: tz,
      lines: demoRosterLines(cinemas),
      from: date,
      days: 1,
    });
    const showtimes = await this.showtimesBetween(dayStart, cinemaDayRange(date, tz).to);

    const stories: Story[] = [];
    const bookingIds: string[] = [];
    let made = 0;
    for (const cinema of cinemas) {
      // One stream per cinema day: the same day comes out the same however the cinemas are split.
      const rng = new DemoRandom(this.config.get('DEMO_RANDOM_SEED'), `${date}:${cinema.code}`);
      const tills: Till[] = [];
      stories.push(this.stockStory(cinema, cinemaInstantOf(date, '07:00', tz)));
      stories.push(...(await this.tillStories(cinema, date, rng, tills)));
      stories.push(...this.concessionStories(tills, rng));
      let customer = rng.int(0, cast.customerIds.length - 1);
      for (const showtime of showtimes.filter((s) => s.cinema_id === cinema.id)) {
        made++;
        const free = await this.freeSeats(showtime.id);
        const target = Math.round(free.length * this.fillRate(showtime, rng));
        const { parties, left } = allocateParties(free, target, rng);
        for (const party of parties) {
          const till = this.tillFor(tills, showtime, rng);
          if (till) {
            stories.push(this.posStory(cinema, showtime, party, till, rng, bookingIds));
          } else {
            const userId = cast.customerIds[customer++ % cast.customerIds.length]!;
            stories.push(this.onlineStory(cinema, showtime, party, userId, rng, bookingIds, left));
          }
        }
      }
    }
    await runStories(this.demoClock, stories, this.concurrency, report);
    // Tills still open (a refused close, the manager's refund till) would hold their counter.
    const dayOver = new Date(cinemaDayRange(date, tz).to.getTime() + 2 * HOUR);
    await this.demoClock.at(dayOver, () => this.closeLeftTills(cinemas.map((c) => c.id)));
    await this.quietHistory(bookingIds);
    await this.resetRateLimits(cast);
    return made;
  }

  /** Busier at weekends, 18–22 h and in a film's first two weeks: 20–90 % of the seats. */
  private fillRate(showtime: ShowtimeRow, rng: DemoRandom): number {
    const date = cinemaDateOf(showtime.starts_at, this.tz);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const hour = Number(cinemaTimeOf(showtime.starts_at, this.tz).slice(0, 2));
    const sinceRelease =
      (showtime.starts_at.getTime() - showtime.release_date.getTime()) / (24 * HOUR);
    let rate = 0.2 + rng.next() * 0.25;
    if (weekday === 0 || weekday === 6) rate += 0.15;
    else if (weekday === 5) rate += 0.05;
    if (hour >= 18 && hour < 22) rate += 0.2;
    else if (hour >= 12) rate += 0.05;
    if (sinceRelease <= 14) rate += 0.15;
    else if (sinceRelease <= 30) rate += 0.05;
    return Math.min(0.9, Math.max(0.2, rate));
  }

  private async showtimesBetween(from: Date, to: Date): Promise<ShowtimeRow[]> {
    return this.prisma.$queryRaw<ShowtimeRow[]>`
      SELECT s.id, s.starts_at, s.ends_at, r.cinema_id, m.slug AS movie_slug, m.release_date
      FROM showtimes s JOIN rooms r ON r.id = s.room_id JOIN movies m ON m.id = s.movie_id
      JOIN cinemas c ON c.id = r.cinema_id
      WHERE s.starts_at >= ${from} AND s.starts_at < ${to} AND s.status = 'SCHEDULED'
        AND c.is_demo
      ORDER BY s.starts_at, s.id`;
  }

  private freeSeats(showtimeId: string): Promise<PoolSeat[]> {
    return this.prisma.$queryRaw<PoolSeat[]>`
      SELECT ss.seat_id AS id, s.row, s.number, ss.seat_type::text AS type
      FROM showtime_seats ss JOIN seats s ON s.id = ss.seat_id
      WHERE ss.showtime_id = ${showtimeId}::uuid AND ss.status = 'AVAILABLE'
      ORDER BY s.row, s.number`;
  }

  /** A till open at the showtime's cinema some time in the 3 h before it, for 30 % of parties. */
  private tillFor(tills: Till[], showtime: ShowtimeRow, rng: DemoRandom): Till | null {
    if (!rng.chance(RATES.pos)) return null;
    const latest = showtime.starts_at.getTime() - 10 * MINUTE;
    const earliest = latest - 3 * HOUR;
    const open = tills.filter(
      (t) =>
        t.cinemaId === showtime.cinema_id && t.from.getTime() < latest && t.to.getTime() > earliest,
    );
    if (open.length === 0) return null;
    const till = rng.pick(open);
    const from = Math.max(till.from.getTime(), earliest);
    const to = Math.min(till.to.getTime(), latest);
    if (to <= from) return null;
    return { ...till, from: new Date(from + rng.next() * (to - from)) };
  }

  /** Stock at its target for each cinema that has none yet (a new demo cinema). */
  private async firstStock(cinemas: DemoCinema[]): Promise<void> {
    for (const cinema of cinemas) {
      const rows = await this.prisma.productStock.count({ where: { cinemaId: cinema.id } });
      if (rows === 0) await this.topUpStock(cinema);
    }
  }

  /** The stock set to its target before the doors open (`topUpStock`). */
  private stockStory(cinema: DemoCinema, at: Date): Story {
    return {
      lane: `stock:${cinema.id}`,
      steps: [{ at, label: 'stock set to target', run: () => this.topUpStock(cinema) }],
    };
  }

  /**
   * Sets each active product's stock at the cinema to its target (config.ts: enough for
   * DEMO_STOCK.daysOfCover days at the average net sales of the last averageOverDays days), with
   * one ADJUSTMENT by the cinema's demo manager, as a recount would; stock never drifts. Returns
   * how many products it adjusted.
   */
  private async topUpStock(cinema: DemoCinema): Promise<number> {
    const now = this.clock.now();
    const since = new Date(now.getTime() - DEMO_STOCK.averageOverDays * 24 * HOUR);
    const rows = await this.prisma.$queryRaw<
      { product_id: string; quantity: number; sold: number }[]
    >`
      SELECT p.id AS product_id, COALESCE(s.quantity, 0)::int AS quantity,
             COALESCE((SELECT -sum(t.quantity) FROM inventory_transactions t
               WHERE t.cinema_id = ${cinema.id}::uuid AND t.product_id = p.id
                 AND t.type IN ('SALE', 'RETURN')
                 AND t.created_at >= ${since} AND t.created_at < ${now}), 0)::int AS sold
      FROM products p
      LEFT JOIN product_stocks s ON s.product_id = p.id AND s.cinema_id = ${cinema.id}::uuid
      WHERE p.is_active
      ORDER BY p.name`;
    let adjusted = 0;
    for (const row of rows) {
      const delta = stockTarget(row.sold) - row.quantity;
      if (delta === 0) continue;
      await this.service(InventoryService).move(cinema.managerId, cinema.id, {
        productId: row.product_id,
        type: 'ADJUSTMENT',
        quantity: delta,
        reason: 'Đưa tồn kho về mức mục tiêu (demo)',
      });
      adjusted++;
    }
    return adjusted;
  }

  /**
   * One till per roster assignment of the day: opened a few minutes into the shift at a free
   * counter, handed over 10–20 minutes before its end and closed by the manager. 5 % of handovers
   * are a little off; 2 % of tills are never handed over and are closed for the cashier.
   */
  private async tillStories(
    cinema: DemoCinema,
    date: string,
    rng: DemoRandom,
    tills: Till[],
  ): Promise<Story[]> {
    const { from, to } = cinemaDayRange(date, this.tz);
    const assignments = await this.prisma.staffShift.findMany({
      where: {
        cinemaId: cinema.id,
        userId: { in: cinema.cashiers.map((c) => c.id) },
        status: 'ACTIVE',
        startAt: { gte: from, lt: to },
      },
      orderBy: { startAt: 'asc' },
    });
    // Least recently used first, so consecutive tills alternate counters.
    const counterFree = new Map(cinema.counterIds.map((id) => [id, 0]));
    const stories: Story[] = [];
    for (const assignment of assignments) {
      const openAt = new Date(assignment.startAt.getTime() + rng.int(2, 8) * MINUTE);
      const closeAt = new Date(assignment.endAt.getTime() - rng.int(10, 20) * MINUTE);
      // A counter is reused one window after its last till closed (they may run side by side).
      const counterId = [...counterFree].find(
        ([, freeAt]) => freeAt + STORY_WINDOW_MS <= openAt.getTime(),
      )?.[0];
      if (!counterId) continue;
      counterFree.delete(counterId);
      counterFree.set(counterId, closeAt.getTime());
      tills.push({
        cinemaId: cinema.id,
        cashierId: assignment.userId,
        from: new Date(openAt.getTime() + STORY_WINDOW_MS),
        to: new Date(closeAt.getTime() - STORY_WINDOW_MS),
      });
      const actor = { id: assignment.userId, role: Role.POS_STAFF };
      const forStaff = rng.chance(RATES.tillClosedForStaff);
      const diff = rng.chance(RATES.tillDiff)
        ? rng.pick([-50_000, -20_000, -10_000, 10_000, 20_000])
        : 0;
      let tillId = '';
      stories.push({
        lane: assignment.userId,
        steps: [
          {
            at: openAt,
            label: 'till opened',
            run: async () => {
              tillId = (
                await this.service(PosShiftsService).open(actor, {
                  cinemaId: cinema.id,
                  counterId,
                  openingFloat: OPENING_FLOAT,
                })
              ).id;
            },
          },
          {
            at: closeAt,
            label: forStaff ? 'till closed for the cashier' : 'till handed over and closed',
            run: () => this.closeTill(cinema.id, tillId, forStaff ? null : actor, diff),
          },
        ],
      });
    }
    return stories;
  }

  /**
   * Ends a till. With `cashier`: they hand over `diff` off the system's cash, then the manager
   * counts the same and closes. Without: a till already handed over is closed at the cash handed
   * over; one still OPEN is closed for the cashier ("đóng hộ").
   */
  private async closeTill(
    cinemaId: string,
    tillId: string,
    cashier: { id: string; role: Role } | null,
    diff: number,
  ): Promise<void> {
    const tillsService = this.service(PosShiftsService);
    const view = await tillsService.get(cinemaId, tillId);
    let counted = view.summary.cashSystem + diff;
    if (cashier) {
      await tillsService.requestClose(cashier, tillId, {
        countedCash: counted,
        note: diff === 0 ? undefined : 'Lệch tiền lẻ khi kiểm két',
      });
    } else if (view.handover) {
      counted = view.handover.countedCash;
    }
    const handedOver = cashier !== null || view.handover !== null;
    await tillsService.close(this.managerOf(cinemaId), cinemaId, tillId, {
      managerPin: this.managerPin,
      cashActual: counted,
      explanation: !handedOver
        ? 'Đóng hộ: thu ngân quên kết ca'
        : counted === view.summary.cashSystem
          ? undefined
          : 'Lệch nhỏ: thối nhầm tiền lẻ',
    });
  }

  /** A few snack orders per till. */
  private concessionStories(tills: Till[], rng: DemoRandom): Story[] {
    return tills.flatMap((till) =>
      Array.from({ length: rng.int(3, 8) }, () => {
        const at = new Date(
          till.from.getTime() + rng.next() * (till.to.getTime() - till.from.getTime()),
        );
        const cash = rng.chance(0.7);
        const quantity = rng.int(1, 2);
        const pick = rng.next();
        return {
          lane: till.cashierId,
          steps: [
            {
              at,
              label: 'snacks sold',
              run: async () => {
                const combos = await this.activeCombos();
                if (combos.length === 0) return;
                const combo = combos[Math.floor(pick * combos.length)]!;
                await this.service(ConcessionsService).sell(
                  { id: till.cashierId, role: Role.POS_STAFF },
                  randomUUID(),
                  {
                    cinemaId: till.cinemaId,
                    items: [{ comboId: combo.id, quantity }],
                    method: cash ? 'CASH' : 'CARD_POS',
                    cashReceived: cash ? roundUp(combo.price * quantity) : undefined,
                  },
                );
              },
            },
          ],
        };
      }),
    );
  }

  private combos?: Promise<{ id: string; price: number }[]>;
  private activeCombos() {
    this.combos ??= this.prisma.combo.findMany({
      where: { isActive: true },
      select: { id: true, price: true },
      orderBy: { name: 'asc' },
    });
    return this.combos;
  }

  private async comboItems(rng: DemoRandom) {
    if (!rng.chance(RATES.combo)) return [];
    const combos = await this.activeCombos();
    return combos.length === 0 ? [] : [{ comboId: rng.pick(combos).id, quantity: rng.int(1, 2) }];
  }

  /** A walk-in party at the counter: hold, paid in cash or by card, then the door. */
  private posStory(
    cinema: DemoCinema,
    showtime: ShowtimeRow,
    party: PoolSeat[],
    till: Till,
    rng: DemoRandom,
    bookingIds: string[],
    door = true,
  ): Story {
    const actor = { id: till.cashierId, role: Role.POS_STAFF };
    const cash = rng.chance(0.7);
    const comboRng = new DemoRandom(rng.int(0, 2 ** 31), 'combo');
    const ref = { id: '', code: '', paidAt: till.from };
    return {
      lane: till.cashierId,
      steps: [
        {
          at: till.from,
          label: 'counter sale',
          run: async () => {
            const pos = this.service(PosService);
            const { booking } = await pos.hold(actor, {
              showtimeId: showtime.id,
              seatIds: party.map((seat) => seat.id),
              comboItems: await this.comboItems(comboRng),
              customerPhone: null,
              idempotencyKey: randomUUID(),
            });
            bookingIds.push(booking.id);
            Object.assign(ref, { id: booking.id, code: booking.code });
            await pos.checkout(actor, booking.id, {
              method: cash ? 'CASH' : 'CARD_POS',
              cashReceived: cash ? roundUp(booking.total) : undefined,
              orphanOverrideReason: 'Khách chọn ghế',
            });
          },
        },
        ...(door ? this.doorSteps(cinema, showtime, party, till.from, ref, rng) : []),
      ],
    };
  }

  /** An online customer: hold, SePay transfer; some never pay, a few refund or change seats. */
  private onlineStory(
    cinema: DemoCinema,
    showtime: ShowtimeRow,
    party: PoolSeat[],
    userId: string,
    rng: DemoRandom,
    bookingIds: string[],
    left: PoolSeat[],
  ): Story {
    const start = showtime.starts_at.getTime();
    // Online sales close 30 min before the start (BOOKING_LIMITS.onlineSalesCutoffMinutes).
    const lead = 35 * MINUTE + rng.next() ** 2 * 3 * 24 * HOUR;
    const holdAt = new Date(start - lead);
    const payAt = new Date(holdAt.getTime() + rng.int(1, 4) * MINUTE);
    const comboRng = new DemoRandom(rng.int(0, 2 ** 31), 'combo');
    const ref = { id: '', code: '', paidAt: payAt };
    const hold: Story['steps'][number] = {
      at: holdAt,
      label: 'online hold',
      run: async () => {
        const { booking } = await this.service(BookingService).hold({
          userId,
          showtimeId: showtime.id,
          seatIds: party.map((seat) => seat.id),
          comboItems: await this.comboItems(comboRng),
          voucherCode: null,
          idempotencyKey: randomUUID(),
        });
        bookingIds.push(booking.id);
        Object.assign(ref, { id: booking.id, code: booking.code });
      },
    };
    if (rng.chance(RATES.abandoned)) {
      const graceMs =
        (this.config.get('HOLD_TTL_SECONDS') + this.config.get('PAYMENT_GRACE_SECONDS')) * 1000;
      return {
        lane: userId,
        steps: [
          hold,
          {
            at: new Date(holdAt.getTime() + graceMs + MINUTE),
            label: 'hold expired',
            run: () => this.service(BookingExpiryService).expire(ref.id),
          },
        ],
      };
    }
    const steps: Story['steps'] = [
      hold,
      { at: payAt, label: 'online paid (SePay)', run: () => this.payBySepay(userId, ref.id) },
    ];
    const latest = start - 2 * HOUR;
    const changeAt = new Date(payAt.getTime() + rng.next() * Math.max(0, latest - payAt.getTime()));
    if (latest > payAt.getTime() + HOUR && rng.chance(RATES.refund)) {
      steps.push({
        at: changeAt,
        label: 'refunded',
        run: async () =>
          this.service(RefundsService).refundNow(this.managerOf(cinema.id), cinema.id, {
            bookingCode: ref.code,
            reason: 'CUSTOMER_CANCEL',
            managerPin: this.managerPin,
          }),
      });
      return { lane: userId, steps };
    }
    const swap = left.filter((seat) => seat.type === party[0]!.type).slice(0, party.length);
    if (
      latest > payAt.getTime() + HOUR &&
      swap.length === party.length &&
      rng.chance(RATES.exchange)
    ) {
      left.splice(0, left.length, ...left.filter((seat) => !swap.includes(seat)));
      steps.push({
        at: changeAt,
        label: 'seats exchanged',
        run: async () =>
          this.service(ExchangesService).exchange(this.managerOf(cinema.id), cinema.id, {
            bookingCode: ref.code,
            showtimeId: showtime.id,
            seatIds: swap.map((seat) => seat.id),
            orphanOverrideReason: 'Khách đổi chỗ',
            paymentMethod: 'CARD_POS',
            managerPin: this.managerPin,
          }),
      });
      return { lane: userId, steps };
    }
    steps.push(...this.doorSteps(cinema, showtime, party, payAt, ref, rng, userId));
    return { lane: userId, steps };
  }

  /** Whether a party comes (`comesToDoor`), by its first seat. */
  private comes(startsAt: Date, seats: readonly { row: string; number: number }[]): boolean {
    const first = [...seats].sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number)[0];
    return (
      first !== undefined &&
      comesToDoor(this.config.get('DEMO_RANDOM_SEED'), startsAt, `${first.row}${first.number}`)
    );
  }

  /** Most parties come to the door 1–20 min before the start; some review the film afterwards. */
  private doorSteps(
    cinema: DemoCinema,
    showtime: ShowtimeRow,
    party: PoolSeat[],
    paidAt: Date,
    ref: { code: string },
    rng: DemoRandom,
    reviewerId?: string,
  ): Story['steps'] {
    if (!this.comes(showtime.starts_at, party)) return [];
    const at = new Date(
      Math.max(
        paidAt.getTime() + 2 * MINUTE,
        showtime.starts_at.getTime() - rng.int(1, 20) * MINUTE,
      ),
    );
    const steps: Story['steps'] = [
      {
        at,
        label: 'checked in',
        run: () =>
          this.service(CheckInService).check({
            code: ref.code,
            showtimeId: showtime.id,
            staffId: cinema.doorStaffId,
            staffRole: Role.TICKET_CHECKER,
          }),
      },
    ];
    if (reviewerId && rng.chance(RATES.review)) {
      const rating = rng.pick([3, 4, 4, 4, 5, 5, 5, 5, 2]);
      const content = rng.pick(REVIEWS) ?? undefined;
      steps.push({
        at: new Date(showtime.ends_at.getTime() + rng.int(30, 48 * 60) * MINUTE),
        label: 'reviewed',
        // One review per customer and film: a regular who saw it before has had their say.
        run: async () => {
          const said = await this.prisma.review.count({
            where: { userId: reviewerId, movie: { slug: showtime.movie_slug } },
          });
          if (said === 0) {
            await this.service(ReviewsService).create(reviewerId, showtime.movie_slug, {
              rating,
              content,
            });
          }
        },
      });
    }
    return steps;
  }

  /**
   * The customer's transfer: the payment code from `SepayPaymentService.create`, then the webhook
   * SePay would send, signed with DEMO_SEPAY_WEBHOOK_SECRET (accepted for demo orders only, with
   * DEMO_MODE), straight into the webhook handler.
   */
  private async payBySepay(userId: string, bookingId: string): Promise<void> {
    const sepay = this.service(SepayPaymentService);
    const settings = this.service(SepayConfig).settings();
    if (!settings) throw new Error('SEPAY_* not configured: the demo pays online orders by SePay');
    const payment = await sepay.create({ userId, bookingId });
    const now = this.clock.now();
    const digits = payment.transferContent.replace(/\D/g, '');
    const body = {
      // Far above SePay's own ids, unique like the payment code it is made from.
      id: 9_000_000_000_000 + Number(digits),
      gateway: settings.bankCode,
      transactionDate: `${cinemaDateOf(now, this.tz)} ${cinemaTimeOf(now, this.tz)}:00`,
      accountNumber: settings.accountNumber,
      subAccount: '',
      code: payment.transferContent,
      content: `${payment.transferContent} thanh toan ve`,
      transferType: 'in',
      transferAmount: payment.amount,
      referenceCode: `DEMO${digits}`,
      description: 'Demo transfer',
    };
    const rawBody = Buffer.from(JSON.stringify(body));
    const timestamp = String(Math.floor(now.getTime() / 1000));
    const result = await sepay.webhook({
      body,
      rawBody,
      contentType: 'application/json',
      headers: {
        [SEPAY_HEADERS.signature]: signSepayWebhook(
          this.config.get('DEMO_SEPAY_WEBHOOK_SECRET')!,
          timestamp,
          rawBody,
        ),
        [SEPAY_HEADERS.timestamp]: timestamp,
      },
    });
    if (result.status !== 200 || result.outcome !== 'SETTLED') {
      throw new Error(
        `SePay webhook ${result.status} ${'outcome' in result ? result.outcome : result.reason}`,
      );
    }
  }

  /**
   * Past days need no e-mail, PDF, notification or expiry job: their outbox events are marked
   * published and their expiry jobs removed, so the worker does not replay months of history.
   */
  private async quietHistory(bookingIds: string[]): Promise<void> {
    if (bookingIds.length === 0) return;
    await this.prisma.$executeRaw`
      UPDATE outbox_events SET status = 'PUBLISHED'
      WHERE status = 'PENDING' AND aggregate_id = ANY(${bookingIds}::text[])`;
    const queue = this.service(BookingQueueProducer).queue;
    for (let i = 0; i < bookingIds.length; i += 500) {
      await Promise.all(
        bookingIds.slice(i, i + 500).map((id) => queue.remove(expireBookingJobId(id))),
      );
    }
  }

  // ─── Daily ───

  /**
   * The 03:00 job: plan ahead, finish what the simulator left (check-ins of past showtimes, tills
   * still open), delete demo data older than DEMO_RETENTION_DAYS, then set the stock of every
   * demo cinema to its target (`topUpStock`).
   */
  async daily(): Promise<{
    showtimes: number;
    shifts: number;
    checkedIn: number;
    tillsClosed: number;
    purged: PurgeReport;
    stockAdjusted: number;
  }> {
    this.assertSafe();
    const planned = await this.planAhead();
    const checkedIn = await this.checkInPast();
    const tillsClosed = await this.closeLeftTills();
    const purged = await this.purge(this.config.get('DEMO_RETENTION_DAYS'));
    let stockAdjusted = 0;
    for (const cinema of (await this.cast()).cinemas) {
      stockAdjusted += await this.topUpStock(cinema);
    }
    return { ...planned, checkedIn, tillsClosed, purged, stockAdjusted };
  }

  /**
   * Paid demo bookings of showtimes that started up to two days ago, never scanned: the parties
   * that came (`comes`, as the backfill and the simulator decide) are let in; no-shows stay.
   */
  private async checkInPast(): Promise<number> {
    const now = this.clock.now();
    const cast = await this.cast();
    const rows = await this.unscanned(new Date(now.getTime() - 48 * HOUR), now);
    let done = 0;
    for (const row of rows) {
      const cinema = cast.cinemas.find((c) => c.id === row.cinema_id);
      if (!cinema || !this.comes(row.starts_at, [row])) continue;
      // At the door before the start, as it would have been.
      await this.demoClock.at(new Date(row.starts_at.getTime() - 5 * MINUTE), () =>
        this.service(CheckInService).check({
          code: row.code,
          showtimeId: row.showtime_id,
          staffId: cinema.doorStaffId,
          staffRole: Role.TICKET_CHECKER,
        }),
      );
      done++;
    }
    return done;
  }

  /**
   * Rate limits count in real time (Redis TTL): a backfill makes days of history in seconds, so
   * the demo cast's counters start each day afresh. Only demo accounts' keys are touched.
   */
  private async resetRateLimits(cast: DemoCast): Promise<void> {
    const limits = this.service(RateLimitService);
    const staff = cast.cinemas.flatMap((cinema) => [
      cinema.doorStaffId,
      ...cinema.cashiers.map((c) => c.id),
    ]);
    const keys = [
      ...cast.customerIds.flatMap((id) => [
        bookingRateKey(id),
        paymentCreateRateKey(id),
        reviewRateKey(id),
      ]),
      ...staff.flatMap((id) => [bookingRateKey(id), checkInCodeKey(id)]),
      ...cast.cinemas.map((cinema) => pinKey(cinema.managerId)),
    ];
    await Promise.all(keys.map((key) => limits.reset(key)));
  }

  /**
   * Tills of the demo cinemas (`cinemaIds`, default all) whose shift is over: handed over →
   * closed; still OPEN → closed for the cashier.
   */
  private async closeLeftTills(cinemaIds?: string[]): Promise<number> {
    const now = this.clock.now();
    const ids = cinemaIds ?? (await this.cast()).cinemas.map((cinema) => cinema.id);
    const tills = await this.prisma.posShift.findMany({
      where: {
        status: { not: 'CLOSED' },
        openedAt: { lt: now },
        cinemaId: { in: ids },
        OR: [{ shiftAssignment: { endAt: { lte: now } } }, { shiftAssignmentId: null }],
      },
      select: { id: true, cinemaId: true },
    });
    let closed = 0;
    for (const till of tills) {
      try {
        await this.closeTill(till.cinemaId, till.id, null, 0);
        closed++;
      } catch (error) {
        // One till that will not close (closed meanwhile, say) must not stop the job.
        this.logger.warn(`Till ${till.id} not closed: ${(error as Error).message}`);
      }
    }
    return closed;
  }

  /**
   * Deletes demo data older than `days` days (all of it with 0), and with `cinemas` (`days` 0
   * only) the demo cinemas themselves.
   */
  async purge(days: number, options: { cinemas?: boolean } = {}): Promise<PurgeReport> {
    this.assertSafe();
    if (options.cinemas && days !== 0) throw new Error('Demo cinemas go only with all their data');
    const cutoff =
      days === 0
        ? new Date(8.64e15)
        : cinemaDayRange(addDays(cinemaDateOf(this.clock.now(), this.tz), -days), this.tz).from;
    const report = await purgeDemoData(this.prisma, cutoff, options);
    if (options.cinemas) this.castCache = undefined;
    return report;
  }

  // ─── Simulator ───

  /**
   * One round of the simulator (DEMO_SIMULATOR), in real time and opening hours only: cashiers on
   * shift open their till, sell and hand over at the end; customers book and mostly pay by SePay
   * (the rest is left to expire); the door lets in the parties of showtimes about to start. No
   * showtime is sold past FILL_CAP.
   */
  async simulate(): Promise<StoryReport> {
    this.assertSafe();
    const now = this.clock.now();
    const report: StoryReport = {};
    const time = cinemaTimeOf(now, this.tz);
    if (time < SIM_OPEN || time > SIM_CLOSE) return report;
    const cast = await this.cast();
    await this.firstStock(cast.cinemas);
    const rng = new DemoRandom(this.config.get('DEMO_RANDOM_SEED'), now.toISOString());
    const stories: Story[] = [];

    for (const cinema of cast.cinemas) {
      for (const cashier of cinema.cashiers) {
        const step = await this.simTill(cinema, cashier.id, now, rng);
        if (step) stories.push({ lane: cashier.id, steps: step });
      }
    }
    const upcoming = await this.showtimesBetween(
      new Date(now.getTime() + 35 * MINUTE),
      new Date(now.getTime() + 48 * HOUR),
    );
    const open = await this.prisma.posShift.findMany({
      where: {
        status: 'OPEN',
        cinemaId: { in: cast.cinemas.map((cinema) => cinema.id) },
        shiftAssignment: { endAt: { gt: new Date(now.getTime() + 20 * MINUTE) } },
      },
      select: { staffId: true, cinemaId: true },
    });
    for (const till of open) {
      const soon = upcoming.filter(
        (s) => s.cinema_id === till.cinemaId && s.starts_at.getTime() < now.getTime() + 3 * HOUR,
      );
      const cinema = cast.cinemas.find((c) => c.id === till.cinemaId)!;
      const t: Till = { cinemaId: till.cinemaId, cashierId: till.staffId, from: now, to: now };
      for (let k = rng.int(0, 2); k > 0 && soon.length > 0; k--) {
        const showtime = rng.pick(soon);
        const party = await this.simParty(showtime.id, rng);
        if (party) stories.push(this.posStory(cinema, showtime, party, t, rng, [], false));
      }
      if (rng.chance(0.5)) stories.push(...this.concessionStories([t], rng).slice(0, 1));
    }
    for (let k = rng.int(1, 4); k > 0 && upcoming.length > 0; k--) {
      const showtime = rng.pick(upcoming);
      const party = await this.simParty(showtime.id, rng);
      if (!party) continue;
      const userId = rng.pick(cast.customerIds);
      stories.push(this.simOnline(showtime, party, userId, now, rng));
    }
    stories.push(...(await this.simDoor(cast, now)));
    // Everything at "now": the stories run as they would right now.
    for (const story of stories) for (const step of story.steps) step.at = now;
    return runStories(this.demoClock, stories, this.concurrency, report);
  }

  /** Opens the till of a cashier on shift, or hands it over in the last 15 minutes. */
  private async simTill(
    cinema: DemoCinema,
    cashierId: string,
    now: Date,
    rng: DemoRandom,
  ): Promise<Story['steps'] | null> {
    const actor = { id: cashierId, role: Role.POS_STAFF };
    const till = await this.prisma.posShift.findFirst({
      where: { staffId: cashierId, status: { not: 'CLOSED' } },
      include: { shiftAssignment: { select: { endAt: true } } },
    });
    if (till) {
      if (till.status === 'CLOSE_REQUESTED') {
        return [
          {
            at: now,
            label: 'till closed',
            run: () => this.closeTill(cinema.id, till.id, null, 0),
          },
        ];
      }
      const end = till.shiftAssignment?.endAt.getTime() ?? 0;
      if (end - now.getTime() > 15 * MINUTE) return null;
      const diff = rng.chance(RATES.tillDiff) ? rng.pick([-20_000, 10_000]) : 0;
      return [
        {
          at: now,
          label: 'till handed over and closed',
          run: () => this.closeTill(cinema.id, till.id, actor, diff),
        },
      ];
    }
    const assignment = await this.prisma.staffShift.findFirst({
      where: {
        userId: cashierId,
        status: 'ACTIVE',
        startAt: { lte: now },
        endAt: { gt: new Date(now.getTime() + 30 * MINUTE) },
      },
    });
    if (!assignment) return null;
    return [
      {
        at: now,
        label: 'till opened',
        run: async () => {
          const busy = await this.prisma.posShift.findMany({
            where: { cinemaId: cinema.id, status: { not: 'CLOSED' }, counterId: { not: null } },
            select: { counterId: true },
          });
          const counterId = cinema.counterIds.find((id) => !busy.some((b) => b.counterId === id));
          if (!counterId) throw new Error('no free counter');
          await this.service(PosShiftsService).open(actor, {
            cinemaId: cinema.id,
            counterId,
            openingFloat: OPENING_FLOAT,
          });
        },
      },
    ];
  }

  /** Free seats side by side for a party, unless the showtime is already FILL_CAP full. */
  private async simParty(showtimeId: string, rng: DemoRandom): Promise<PoolSeat[] | null> {
    const [counts] = await this.prisma.$queryRaw<{ total: number; taken: number }[]>`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE status IN ('SOLD', 'HELD'))::int AS taken
      FROM showtime_seats WHERE showtime_id = ${showtimeId}::uuid`;
    if (!counts || counts.taken >= counts.total * FILL_CAP) return null;
    const free = await this.freeSeats(showtimeId);
    const { parties } = allocateParties(free, rng.int(1, 4), rng);
    return parties[0] ?? null;
  }

  private simOnline(
    showtime: ShowtimeRow,
    party: PoolSeat[],
    userId: string,
    now: Date,
    rng: DemoRandom,
  ): Story {
    const ref = { id: '', code: '', paidAt: now };
    const pays = !rng.chance(0.15);
    const comboRng = new DemoRandom(rng.int(0, 2 ** 31), 'combo');
    return {
      lane: userId,
      steps: [
        {
          at: now,
          label: pays ? 'online sale' : 'online hold left to expire',
          run: async () => {
            const { booking } = await this.service(BookingService).hold({
              userId,
              showtimeId: showtime.id,
              seatIds: party.map((seat) => seat.id),
              comboItems: await this.comboItems(comboRng),
              voucherCode: null,
              idempotencyKey: randomUUID(),
            });
            Object.assign(ref, { id: booking.id, code: booking.code });
            if (pays) await this.payBySepay(userId, booking.id);
          },
        },
      ],
    };
  }

  /** The door: paid demo parties of showtimes starting in the next 25 min, those that come. */
  private async simDoor(cast: DemoCast, now: Date): Promise<Story[]> {
    const rows = await this.unscanned(now, new Date(now.getTime() + 25 * MINUTE));
    return rows.flatMap((row) => {
      const cinema = cast.cinemas.find((c) => c.id === row.cinema_id);
      if (!cinema || !this.comes(row.starts_at, [row])) return [];
      return {
        lane: `door:${row.cinema_id}`,
        steps: [
          {
            at: now,
            label: 'checked in',
            run: () =>
              this.service(CheckInService).check({
                code: row.code,
                showtimeId: row.showtime_id,
                staffId: cinema.doorStaffId,
                staffRole: Role.TICKET_CHECKER,
              }),
          },
        ],
      };
    });
  }

  /**
   * Paid demo bookings in the demo cinemas with a ticket not scanned yet, of showtimes starting in
   * (from, to], with their first seat (the key of `comes`).
   */
  private unscanned(from: Date, to: Date) {
    return this.prisma.$queryRaw<
      {
        code: string;
        showtime_id: string;
        cinema_id: string;
        starts_at: Date;
        row: string;
        number: number;
      }[]
    >`
      SELECT b.code, b.showtime_id, r.cinema_id, s.starts_at, first.row, first.number
      FROM bookings b JOIN users u ON u.id = b.user_id
      JOIN showtimes s ON s.id = b.showtime_id JOIN rooms r ON r.id = s.room_id
      JOIN cinemas c ON c.id = r.cinema_id AND c.is_demo
      CROSS JOIN LATERAL (
        SELECT seat.row, seat.number FROM showtime_seats ss JOIN seats seat ON seat.id = ss.seat_id
        WHERE ss.booking_id = b.id ORDER BY seat.row, seat.number LIMIT 1
      ) first
      WHERE u.email LIKE ${DEMO_EMAIL_LIKE} AND b.status = 'CONFIRMED'
        AND EXISTS (SELECT 1 FROM tickets t WHERE t.booking_id = b.id AND t.status = 'ISSUED')
        AND s.starts_at > ${from} AND s.starts_at <= ${to}`;
  }
}

/** Cash handed over: the total rounded up to the next 10 000 VND. */
const roundUp = (amount: number) => Math.ceil(amount / 10_000) * 10_000;
