import { performance } from 'node:perf_hooks';
import { type Booking, type CreatedSepayPayment, Role } from '@ticketify/shared';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { AccessTokenIssuer } from '../../src/modules/auth/tokens/access-token.issuer';
import type { ExpireOutcome } from '../../src/modules/bookings/expire-booking';
import { signSepayWebhook } from '../../src/modules/payment/sepay/sepay-webhook.validator';
import {
  formatPaymentViolations,
  NO_PAYMENT_VIOLATIONS,
  paymentViolations,
} from '../support/payment-invariants';
import { SEPAY_TEST, SEPAY_TEST_ENV, sepayTransfer } from '../support/sepay';
import { formatServerErrors } from '../support/server-errors';
import { type PoolUsage, samplePool } from './support/pool-sampler';
import {
  tallyWebhooks,
  type WebhookDelivery,
  webhookClient,
  type WebhookOutcome,
} from './support/webhook-client';
import { random } from './support/random';
import {
  bootScenarioApp,
  SCENARIO_POOL_MAX,
  type ScenarioApp,
  type ScenarioRoom,
  type ScenarioWorker,
  describeScenario,
} from './support/scenario-app';
import { percentile, writeReport } from './support/stats';

/**
 * Scenario C (PLAN §10, ROADMAP 3.9): the SePay webhook under the conditions that actually go
 * wrong in production — the same transfer delivered many times at once, a forged delivery, a
 * wrong amount, a transfer that lands inside the payment grace period, one that lands after the
 * seat was sold to somebody else, and one racing the booking expiry.
 *
 * Every case asserts the **final state in the database**, not the answer: the whole-database rules
 * of `test/support/payment-invariants.ts` (one live ticket per seat, a CONFIRMED booking owning
 * all of its seats SOLD, a consistent booking/seat/payment triple, exactly one outbox event per
 * settled booking) are checked after each case and after each round of the race. SePay is told
 * `{"success": true}` for anything handled, so the answer alone proves little: a webhook that
 * answers 200 while leaving two tickets on one seat is a failure however right its answer looked.
 *
 * No request leaves the machine: the webhooks are built here and signed with this suite's own test
 * secret, exactly as `payment-sepay.int-spec.ts` does.
 *
 * Like scenario B this runs on every platform: all of its assertions are about answers and rows.
 * The one exception is the pool assertion of the duplicate-webhook burst, gated below.
 */

/**
 * Only the duplicate-webhook burst asserts on pool use, and only off Windows — the same reason as
 * scenario A: there the API runs on the host while Postgres is in Docker Desktop, so a burst
 * leaves the pool fully busy with connections that are `idle in transaction` (waiting for the API
 * to send its next statement, not working in Postgres). The answers and the rows are still right
 * and are still asserted there; only `maxBusy < pool` is accepted on Linux (the
 * `booking-scenarios` workflow). The numbers are printed on every platform.
 */
const POOL_ASSERTED = process.platform !== 'win32';

/** Copies of one webhook sent at the same instant (SePay retries a failed delivery; 40 is slack). */
const DUPLICATES = Number(process.env.SCENARIO_C_DUPLICATES ?? 40);
/** Forged webhooks sent at once in the bad-signature case. */
const FORGERIES = 20;
/** Rounds of the expiry race, each on a fresh showtime. */
const RACE_ROUNDS = Number(process.env.SCENARIO_C_ROUNDS ?? 20);
/** Random start offset of each side of a race (ms), on top of the head start. */
const RACE_MAX_DELAY_MS = 40;
/**
 * Head start the slower side of a round gets. The webhook travels over HTTP (tens of milliseconds)
 * while the expiry is a direct in-process call, so jitter alone lets the webhook commit first in
 * nearly every round and the other order — the expiry taking the seats back before the money
 * lands, branch B — would never be reached. Half the rounds hand the head start to the expiry.
 */
const RACE_HEAD_START_MS = 60;
const SEED = 20_261_106;

const SCENARIO_ENV = {
  ...SEPAY_TEST_ENV,
  // Every case starts several payments; the per-user limit is not what is under test here.
  PAYMENT_RATE_LIMIT_MAX: '1000',
};

/** Defaults of the env schema, repeated so the arithmetic below is readable. */
const HOLD_TTL_MINUTES = 10;
const PAYMENT_GRACE_MINUTES = 5;
/** Past holdUntil: the booking is due for expiry. */
const HOLD_MINUTES = HOLD_TTL_MINUTES + PAYMENT_GRACE_MINUTES;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Paid {
  userId: string;
  booking: Booking;
  payment: CreatedSepayPayment;
  seatIds: string[];
  showtimeId: string;
}

/** What one case or round is reported as. */
interface CaseResult {
  name: string;
  requests: number;
  ms: number;
  answers: Record<string, number>;
  bookingStatus: string;
  tickets: number;
  outbox: string[];
  violations: string[];
}

describeScenario('Scenario C — the SePay webhook under stress', () => {
  let scenario: ScenarioApp;
  let worker: ScenarioWorker;
  let room: ScenarioRoom;
  const results: CaseResult[] = [];
  let poolUsage: PoolUsage | null = null;

  beforeAll(async () => {
    scenario = await bootScenarioApp('c', { env: SCENARIO_ENV, worker: true });
    const booted = scenario.worker;
    if (!booted) throw new Error('Scenario C needs the worker module');
    worker = booted;
    // 4 × 12 so a case can take a whole row without touching another's seats.
    room = await scenario.room(4, 12);
  });

  afterAll(async () => {
    const summary = {
      cases: results.length,
      failed: results.filter((r) => r.violations.length > 0).length,
      requests: results.reduce((sum, r) => sum + r.requests, 0),
      violations: results.reduce((sum, r) => sum + r.violations.length, 0),
    };
    const path = writeReport('scenario-c', {
      seed: SEED,
      duplicates: DUPLICATES,
      raceRounds: RACE_ROUNDS,
      platform: process.platform,
      poolAsserted: POOL_ASSERTED,
      poolMax: SCENARIO_POOL_MAX,
      pool: poolUsage,
      summary,
      results,
    });
    console.info(`[scenario C] summary ${JSON.stringify(summary)}; report: ${path}`);
    await scenario?.close();
  });

  // ─── Helpers ───

  const http = () => request(scenario.app.getHttpServer());
  /** Signed at the clock's current "now": tokens live 15 minutes on that clock, which moves here. */
  const tokenOf = (userId: string) =>
    scenario.app.get(AccessTokenIssuer).issue({ id: userId, role: Role.USER }).token;

  async function newUserId(): Promise<string> {
    const [user] = await scenario.users(1);
    if (!user) throw new Error('No user created');
    return user.id;
  }

  /** A user, a PENDING booking of `labels` and one PENDING payment for it, at the clock's now. */
  async function bookAndPay(showtimeId: string, labels: readonly string[]): Promise<Paid> {
    const userId = await newUserId();
    const seatIds = labels.map((label) => room.seat(label));
    const held = await http()
      .post('/bookings')
      .set('Authorization', `Bearer ${tokenOf(userId)}`)
      .set('Idempotency-Key', randomUUID())
      .send({ showtimeId, seatIds });
    if (held.status !== 201) throw new Error(`Hold: ${held.status} ${held.text}`);
    const booking = held.body as Booking;
    const started = await http()
      .post('/payments/sepay')
      .set('Authorization', `Bearer ${tokenOf(userId)}`)
      .send({ bookingId: booking.id });
    if (started.status !== 201) throw new Error(`Payment: ${started.status} ${started.text}`);
    return {
      userId,
      booking,
      payment: started.body as CreatedSepayPayment,
      seatIds: [...seatIds].sort(),
      showtimeId,
    };
  }

  /** The webhook SePay would send for a transfer paying `paid` exactly, unless overridden. */
  const transfer = (paid: Pick<Paid, 'payment'>, overrides: Record<string, unknown> = {}) =>
    sepayTransfer(paid.payment, overrides);

  /** `body` as the bytes SePay sends, signed at the clock's now with the test secret by default. */
  function delivery(
    body: Record<string, unknown>,
    secret: string = SEPAY_TEST.secret,
    now: Date = scenario.clock.now(),
  ): WebhookDelivery {
    const raw = JSON.stringify(body);
    const timestamp = String(Math.floor(now.getTime() / 1000));
    return { raw, timestamp, signature: signSepayWebhook(secret, timestamp, Buffer.from(raw)) };
  }

  /** How the bank transfers naming this booking's payments were recorded, oldest first. */
  async function transfersOf(bookingId: string): Promise<string[]> {
    const rows = await scenario.db.prisma.sepayTransaction.findMany({
      where: { payment: { bookingId } },
      select: { outcome: true },
      orderBy: { sepayId: 'asc' },
    });
    return rows.map((row) => row.outcome);
  }

  /** Everything a case checks for one booking, read after the dust has settled. */
  async function stateOf(paid: Pick<Paid, 'booking' | 'showtimeId' | 'seatIds'>) {
    const { prisma } = scenario.db;
    const [booking, payments, seats, tickets, events] = await Promise.all([
      prisma.booking.findUniqueOrThrow({
        where: { id: paid.booking.id },
        select: { status: true, confirmedAt: true },
      }),
      prisma.payment.findMany({
        where: { bookingId: paid.booking.id },
        select: { status: true, providerTransactionId: true, processedAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.showtimeSeat.findMany({
        where: { showtimeId: paid.showtimeId, seatId: { in: paid.seatIds } },
        select: { seatId: true, status: true, bookingId: true, heldUntil: true },
        orderBy: { seatId: 'asc' },
      }),
      prisma.ticket.findMany({
        where: { bookingId: paid.booking.id },
        select: { seatId: true, status: true },
        orderBy: { seatId: 'asc' },
      }),
      prisma.outboxEvent.findMany({
        where: { aggregateId: paid.booking.id },
        select: { type: true },
      }),
    ]);
    return { booking, payments, seats, tickets, events: events.map((e) => e.type).sort() };
  }

  /** The whole-database rules, as readable violations. Empty = all good. */
  async function violationsNow(): Promise<string[]> {
    const found = await paymentViolations(scenario.db.prisma);
    expect(found).toEqual(NO_PAYMENT_VIOLATIONS);
    return formatPaymentViolations(found);
  }

  function record(result: CaseResult): void {
    results.push(result);
    console.info(
      `[scenario C] ${result.name}: ${result.requests} request(s) in ${result.ms} ms, ` +
        `${JSON.stringify(result.answers)}, booking ${result.bookingStatus}, ` +
        `${result.tickets} ticket(s), outbox [${result.outbox.join(', ')}]` +
        (result.violations.length > 0 ? `, VIOLATIONS ${JSON.stringify(result.violations)}` : ''),
    );
  }

  /** Sends `deliveries` all at once and reports what came back. */
  async function burst(deliveries: WebhookDelivery[]): Promise<{
    outcomes: WebhookOutcome[];
    ms: number;
    pool: PoolUsage;
  }> {
    const client = webhookClient(scenario.baseUrl);
    const pool = await samplePool(scenario.db.url, scenario.applicationName, SCENARIO_POOL_MAX);
    const started = performance.now();
    const outcomes = await Promise.all(deliveries.map((one) => client.send(one)));
    const ms = Math.round(performance.now() - started);
    const usage = await pool.stop();
    client.destroy();
    return { outcomes, ms, pool: usage };
  }

  /** `[200, true]`: what SePay was told, per delivery. */
  const answersOf = (outcomes: readonly WebhookOutcome[]) =>
    outcomes.map((o) => [o.status, o.success]);
  const handled = (count: number) => Array.from({ length: count }, () => [200, true]);
  const refused = (count: number) => Array.from({ length: count }, () => [401, false]);

  /**
   * One expiry of the race, after `delay` ms. An expiry that throws is a finding, so it is
   * reported as an outcome of its own instead of failing the round before the state is read.
   */
  type RaceExpiry = ExpireOutcome | { outcome: 'threw'; error: string };
  const runExpiry = async (bookingId: string, delay: number): Promise<RaceExpiry> => {
    await pause(delay);
    try {
      return await worker.expiry.expire(bookingId);
    } catch (error) {
      return { outcome: 'threw', error: error instanceof Error ? error.message : String(error) };
    }
  };

  // ─── C1: the same webhook many times at once ───

  it(`1 — ${DUPLICATES} copies of one webhook at once: all handled, one transfer, one ticket per seat`, async () => {
    const showtime = await scenario.showtime(room.id);
    const paid = await bookAndPay(showtime.id, ['A1', 'A2']);
    // A retried delivery carries the same body, so the same SePay id and the same signature.
    const body = transfer(paid);
    const copy = delivery(body);
    scenario.serverErrors.splice(0);

    const { outcomes, ms, pool } = await burst(Array.from({ length: DUPLICATES }, () => copy));
    poolUsage = pool;

    const state = await stateOf(paid);
    const found = await violationsNow();
    record({
      name: 'C1 duplicate webhook',
      requests: DUPLICATES,
      ms,
      answers: tallyWebhooks(outcomes),
      bookingStatus: state.booking.status,
      tickets: state.tickets.length,
      outbox: state.events,
      violations: found,
    });
    console.info(
      `[scenario C] C1 pool busy ≤ ${pool.maxBusy} (active ≤ ${pool.maxActive}, ` +
        `idle in tx ≤ ${pool.maxIdleInTransaction}), open ≤ ${pool.maxOpen}, at max in ` +
        `${pool.samplesAtMax}/${pool.samples} samples; p95 ${percentile(
          outcomes.map((o) => o.ms),
          95,
        )} ms (pool asserted: ${POOL_ASSERTED})`,
    );

    expect(formatServerErrors(scenario.serverErrors)).toBe('');
    // Every copy is answered "handled", so SePay stops retrying.
    expect(answersOf(outcomes)).toEqual(handled(DUPLICATES));
    // The transfer is recorded once, however many copies arrived.
    expect(await transfersOf(paid.booking.id)).toEqual(['SETTLED']);

    // The state, not the answers: sold once, confirmed once, one ticket per seat, one event.
    expect(state.booking.status).toBe('CONFIRMED');
    expect(state.booking.confirmedAt).not.toBeNull();
    expect(state.payments).toEqual([expect.objectContaining({ status: 'SUCCESS' })]);
    expect(state.seats).toEqual(
      paid.seatIds.map((seatId) => ({
        seatId,
        status: 'SOLD',
        bookingId: paid.booking.id,
        heldUntil: null,
      })),
    );
    expect(state.tickets).toEqual(paid.seatIds.map((seatId) => ({ seatId, status: 'ISSUED' })));
    expect(state.events).toEqual(['booking.confirmed']);
    expect(found).toEqual([]);

    if (POOL_ASSERTED) {
      // Some connection was always free: a burst of retries never exhausts the pool. See
      // POOL_ASSERTED above for why this is accepted on Linux only.
      expect(pool.samples).toBeGreaterThan(0);
      expect(pool.maxOpen).toBeLessThanOrEqual(SCENARIO_POOL_MAX);
      expect(pool.maxBusy).toBeLessThan(SCENARIO_POOL_MAX);
    }
  }, 120_000);

  // ─── C2: a forged webhook ───

  it(`2 — ${FORGERIES} forged webhooks at once: all 401, nothing changes`, async () => {
    const showtime = await scenario.showtime(room.id);
    const paid = await bookAndPay(showtime.id, ['B1', 'B2']);
    const before = await stateOf(paid);
    const tampered = delivery(transfer(paid));
    const queries = [
      // Signed with somebody else's secret.
      ...Array.from({ length: FORGERIES - 2 }, () =>
        delivery(transfer(paid), 'another-secret-of-thirty-two-chars-0'),
      ),
      // The amount was raised after signing.
      { ...tampered, raw: tampered.raw.replace(/"transferAmount":\d+/, '"transferAmount":1') },
      // Rightly signed, but an hour old: a replay.
      delivery(
        transfer(paid),
        SEPAY_TEST.secret,
        new Date(scenario.clock.now().getTime() - 3_600_000),
      ),
    ];
    scenario.serverErrors.splice(0);

    const { outcomes, ms } = await burst(queries);

    const state = await stateOf(paid);
    const found = await violationsNow();
    record({
      name: 'C2 invalid signature',
      requests: queries.length,
      ms,
      answers: tallyWebhooks(outcomes),
      bookingStatus: state.booking.status,
      tickets: state.tickets.length,
      outbox: state.events,
      violations: found,
    });

    expect(formatServerErrors(scenario.serverErrors)).toBe('');
    expect(answersOf(outcomes)).toEqual(refused(queries.length));
    expect(await transfersOf(paid.booking.id)).toEqual([]);
    // Byte for byte what it was: the payment is still PENDING and the seats still held.
    expect(state).toEqual(before);
    expect(state.booking.status).toBe('PENDING');
    expect(state.payments).toEqual([
      expect.objectContaining({
        status: 'PENDING',
        providerTransactionId: null,
        processedAt: null,
      }),
    ]);
    expect(state.events).toEqual([]);
    expect(found).toEqual([]);
  }, 120_000);

  // ─── C3: the wrong amount ───

  it('3 — correctly signed transfers of the wrong amount: recorded, nothing settled', async () => {
    const showtime = await scenario.showtime(room.id);
    const paid = await bookAndPay(showtime.id, ['C1', 'C2']);
    const before = await stateOf(paid);
    const total = paid.payment.amount;
    const queries = [
      // One dong short, one dong over, and a hundred times the price.
      delivery(transfer(paid, { transferAmount: total - 1 })),
      delivery(transfer(paid, { transferAmount: total + 1 })),
      delivery(transfer(paid, { transferAmount: total * 100 })),
    ];
    scenario.serverErrors.splice(0);

    const { outcomes, ms } = await burst(queries);

    const state = await stateOf(paid);
    const found = await violationsNow();
    record({
      name: 'C3 invalid amount',
      requests: queries.length,
      ms,
      answers: tallyWebhooks(outcomes),
      bookingStatus: state.booking.status,
      tickets: state.tickets.length,
      outbox: state.events,
      violations: found,
    });

    expect(formatServerErrors(scenario.serverErrors)).toBe('');
    // Handled (SePay must not retry them) and kept for the accountant, but never applied.
    expect(answersOf(outcomes)).toEqual(handled(queries.length));
    expect(await transfersOf(paid.booking.id)).toEqual(queries.map(() => 'AMOUNT_MISMATCH'));
    expect(state).toEqual(before);
    expect(state.booking.status).toBe('PENDING');
    expect(state.events).toEqual([]);
    expect(found).toEqual([]);

    // And the right amount, on the same payment, still goes through: nothing was left behind.
    const accepted = await burst([delivery(transfer(paid))]);
    expect(answersOf(accepted.outcomes)).toEqual(handled(1));
    const settled = await stateOf(paid);
    expect(settled.booking.status).toBe('CONFIRMED');
    expect(settled.tickets).toHaveLength(paid.seatIds.length);
    expect(await violationsNow()).toEqual([]);
  }, 120_000);

  // ─── C4: a transfer inside the payment grace period ───

  it('4 — a transfer after expiresAt but before holdUntil: still confirmed, seats never released', async () => {
    const showtime = await scenario.showtime(room.id);
    const paid = await bookAndPay(showtime.id, ['D1', 'D2']);
    // Past expiresAt (no new payment could start now) but inside the grace: the seats are still
    // HELD for this booking, so the transfer takes branch A — this is what the grace period is for.
    scenario.clock.advance({ minutes: HOLD_TTL_MINUTES + 1 });
    const beforeTransfer = await stateOf(paid);
    expect(beforeTransfer.booking.status).toBe('PENDING');
    expect(beforeTransfer.seats.map((seat) => seat.status)).toEqual(paid.seatIds.map(() => 'HELD'));
    // The expiry agrees it is too soon, and changes nothing.
    await expect(worker.expiry.expire(paid.booking.id)).resolves.toEqual(
      expect.objectContaining<Partial<ExpireOutcome>>({ outcome: 'early' }),
    );
    scenario.serverErrors.splice(0);

    const { outcomes, ms } = await burst([delivery(transfer(paid))]);

    const state = await stateOf(paid);
    const found = await violationsNow();
    record({
      name: 'C4 transfer inside the grace period',
      requests: 1,
      ms,
      answers: tallyWebhooks(outcomes),
      bookingStatus: state.booking.status,
      tickets: state.tickets.length,
      outbox: state.events,
      violations: found,
    });

    expect(formatServerErrors(scenario.serverErrors)).toBe('');
    expect(answersOf(outcomes)).toEqual(handled(1));
    expect(state.booking.status).toBe('CONFIRMED');
    expect(state.seats).toEqual(
      paid.seatIds.map((seatId) => ({
        seatId,
        status: 'SOLD',
        bookingId: paid.booking.id,
        heldUntil: null,
      })),
    );
    expect(state.tickets).toEqual(paid.seatIds.map((seatId) => ({ seatId, status: 'ISSUED' })));
    // Branch A, not B: the booking never expired, so no seat was ever given back.
    expect(state.events).toEqual(['booking.confirmed']);
    expect(found).toEqual([]);

    // The expiry afterwards is a no-op: the booking is no longer PENDING.
    scenario.clock.advance({ minutes: PAYMENT_GRACE_MINUTES });
    await expect(worker.expiry.expire(paid.booking.id)).resolves.toEqual({ outcome: 'noop' });
    expect(await violationsNow()).toEqual([]);
  }, 120_000);

  // ─── C5: a transfer after the seat went to somebody else ───

  it('5 — a transfer after the seat was sold to another booking: NEEDS_REVIEW, no ticket', async () => {
    const showtime = await scenario.showtime(room.id);
    const late = await bookAndPay(showtime.id, ['A5', 'A6']);
    // The hold runs out. Lazy expiry makes the seats free for the next customer before any job ran.
    scenario.clock.advance({ minutes: HOLD_MINUTES });
    const winner = await bookAndPay(showtime.id, ['A5']);
    expect(answersOf((await burst([delivery(transfer(winner))])).outcomes)).toEqual(handled(1));
    const winnerBefore = await stateOf(winner);
    expect(winnerBefore.booking.status).toBe('CONFIRMED');
    scenario.serverErrors.splice(0);

    // Now the money of the first customer arrives: a bank transfer can land at any time.
    const lateBody = transfer(late);
    const { outcomes, ms } = await burst([delivery(lateBody)]);

    const state = await stateOf(late);
    const found = await violationsNow();
    record({
      name: 'C5 transfer after the seat was sold',
      requests: 1,
      ms,
      answers: tallyWebhooks(outcomes),
      bookingStatus: state.booking.status,
      tickets: state.tickets.length,
      outbox: state.events,
      violations: found,
    });

    expect(formatServerErrors(scenario.serverErrors)).toBe('');
    // SePay is told it was handled: the money is ours and the case is now an admin's.
    expect(answersOf(outcomes)).toEqual(handled(1));
    expect(state.booking.status).toBe('NEEDS_REVIEW');
    expect(state.payments).toEqual([expect.objectContaining({ status: 'SUCCESS' })]);
    expect(state.tickets).toEqual([]);
    // A5 belongs to the winner and is left alone; A6, held by this booking, goes back at once.
    expect(state.seats).toEqual([
      { seatId: room.seat('A5'), status: 'SOLD', bookingId: winner.booking.id, heldUntil: null },
      { seatId: room.seat('A6'), status: 'AVAILABLE', bookingId: null, heldUntil: null },
    ]);
    expect(state.events).toEqual(['booking.needs_review', 'seats.released']);
    // Nothing of the winner's moved.
    expect(await stateOf(winner)).toEqual(winnerBefore);
    expect(found).toEqual([]);

    // A repeated delivery of the same transfer changes nothing.
    const again = await burst([delivery(lateBody)]);
    expect(answersOf(again.outcomes)).toEqual(handled(1));
    expect(await transfersOf(late.booking.id)).toEqual(['SETTLED']);
    expect(await stateOf(late)).toEqual(state);
    expect(await violationsNow()).toEqual([]);
  }, 120_000);

  // ─── C6: a transfer racing the expiry job ───

  describe(`6 — a transfer racing the expiry job, ${RACE_ROUNDS} rounds`, () => {
    /** What the expiry answered in each round: the proof that both orders really happened. */
    const expiryOutcomes: string[] = [];

    for (let round = 1; round <= RACE_ROUNDS; round++) {
      it(`round ${round}/${RACE_ROUNDS} (seed ${SEED + round}): the booking is never half-settled`, async () => {
        const next = random(SEED + round);
        const showtime = await scenario.showtime(room.id);
        const paid = await bookAndPay(showtime.id, ['B5', 'B6']);
        // Past holdUntil: the expiry would take the seats back, and the transfer is on its way.
        scenario.clock.advance({ minutes: HOLD_MINUTES });
        const query = delivery(transfer(paid));
        // Even rounds let the expiry go first, odd rounds the webhook; the jitter still decides the
        // real order within a few tens of milliseconds, so both are genuine races.
        const expiryFirst = round % 2 === 0;
        const webhookDelay =
          (expiryFirst ? RACE_HEAD_START_MS : 0) + Math.floor(next() * RACE_MAX_DELAY_MS);
        const expiryDelay =
          (expiryFirst ? 0 : RACE_HEAD_START_MS) + Math.floor(next() * RACE_MAX_DELAY_MS);
        scenario.serverErrors.splice(0);

        const client = webhookClient(scenario.baseUrl, 4);
        const started = performance.now();
        const [webhook, expiry] = await Promise.all([
          pause(webhookDelay).then(() => client.send(query)),
          runExpiry(paid.booking.id, expiryDelay),
        ]);
        const ms = Math.round(performance.now() - started);
        client.destroy();

        expiryOutcomes.push(expiry.outcome);
        const state = await stateOf(paid);
        const found = await violationsNow();
        record({
          name: `C6 race round ${round}`,
          requests: 1,
          ms,
          answers: {
            ...tallyWebhooks([webhook]),
            [`expiry ${expiry.outcome}`]: 1,
          },
          bookingStatus: state.booking.status,
          tickets: state.tickets.length,
          outbox: state.events,
          violations: found,
        });

        expect(formatServerErrors(scenario.serverErrors)).toBe('');
        // The expiry must never fail: a busy booking comes back `skipped`, never an exception.
        expect(expiry.outcome).not.toBe('threw');
        // The webhook always records the money, whichever side ran first.
        expect(answersOf([webhook])).toEqual(handled(1));
        expect(state.payments).toEqual([expect.objectContaining({ status: 'SUCCESS' })]);

        // Two endings are correct, and nothing in between: the seats were still there (the webhook
        // got the row first, or the expiry had given them back and branch B took them again), or
        // they were not and the booking is an admin's problem.
        if (state.booking.status === 'CONFIRMED') {
          expect(state.seats).toEqual(
            paid.seatIds.map((seatId) => ({
              seatId,
              status: 'SOLD',
              bookingId: paid.booking.id,
              heldUntil: null,
            })),
          );
          expect(state.tickets).toEqual(
            paid.seatIds.map((seatId) => ({ seatId, status: 'ISSUED' })),
          );
          expect(state.events).toContain('booking.confirmed');
          expect(state.events).not.toContain('booking.needs_review');
        } else {
          expect(state.booking.status).toBe('NEEDS_REVIEW');
          expect(state.tickets).toEqual([]);
          // A booking under review keeps no seat of its own.
          expect(state.seats.filter((seat) => seat.bookingId === paid.booking.id)).toEqual([]);
          expect(state.events).toContain('booking.needs_review');
        }
        expect(found).toEqual([]);
      }, 60_000);
    }

    // Without this the rounds above could all have run in the same order and still pass, which
    // would make the race vacuous. Needs enough rounds for both halves to have run.
    (RACE_ROUNDS >= 4 ? it : it.skip)('raced in both orders', () => {
      const counts = expiryOutcomes.reduce<Record<string, number>>((acc, outcome) => {
        acc[outcome] = (acc[outcome] ?? 0) + 1;
        return acc;
      }, {});
      console.info(
        `[scenario C] C6 expiry outcomes over ${RACE_ROUNDS} rounds: ${JSON.stringify(counts)}`,
      );

      expect(expiryOutcomes).toHaveLength(RACE_ROUNDS);
      // The webhook got there first (the booking was no longer PENDING, or its row was held).
      expect(expiryOutcomes.filter((o) => o === 'noop' || o === 'skipped').length).toBeGreaterThan(
        0,
      );
      // And the expiry got there first at least once, so branch B was really exercised.
      expect(expiryOutcomes.filter((o) => o === 'expired').length).toBeGreaterThan(0);
      expect(expiryOutcomes.filter((o) => o === 'threw')).toEqual([]);
    });
  });
});
