import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type Booking,
  type CheckInResponse,
  CheckInResult,
  type CheckInUndoResponse,
  type MyTickets,
  type Page,
  Role,
} from '@ticketify/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ClockService } from '../../../src/infra/clock/clock.service';
import { FakeClock } from '../../../src/infra/clock/testing/fake-clock';
import { AccessTokenIssuer } from '../../../src/modules/auth/tokens/access-token.issuer';
import { TicketEvents } from '../../../src/modules/realtime/ticket-events';
import { ticketToken } from '../../../src/modules/tickets/ticket-token';
import { appTestEnv } from '../../support/app-env';
import { accessTokenFor, userIdWithRole } from '../../support/auth';
import { createTestDatabase, type TestDatabase } from '../../support/database';
import { createFixtures, type Fixtures } from '../../support/fixtures';
import { bodyOf, errorOf } from '../../support/http';
import { createTestRedis, type TestRedis } from '../../support/redis';

const NOW = '2026-11-05T12:20:00.000Z';
const QR_SECRET = 'integration-test-ticket-qr-secret-0123456789';
const UNKNOWN_SHOWTIME = '01a3a1aa-0000-7000-8000-000000000000';
/**
 * Typed codes matching no ticket allowed per staff member in this suite. Above the 6 parallel
 * scans of the two-doors test: an attempt counts until it is answered (see CheckInCodeLimiter).
 */
const MISS_MAX = 8;

describe('Check-in — POST /tickets/check-in (real Postgres + Redis)', () => {
  let db: TestDatabase;
  let redis: TestRedis;
  let app: INestApplication<App>;
  let fixtures: Fixtures;
  let staffToken: string;
  let staffId: string;
  let staffName: string;
  let adminToken: string;
  let userToken: string;
  const clock = new FakeClock(NOW);

  beforeAll(async () => {
    [db, redis] = await Promise.all([createTestDatabase(), createTestRedis()]);
    Object.assign(
      process.env,
      appTestEnv(
        { databaseUrl: db.url, redisUrl: redis.url },
        { CHECKIN_CODE_MISS_LIMIT_MAX: String(MISS_MAX), CHECKIN_CODE_MISS_WINDOW_SECONDS: '900' },
      ),
    );
    fixtures = createFixtures(db.prisma);

    const { AppModule } = await import('../../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .compile();
    app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
    await app.init();

    staffToken = await accessTokenFor(app, db.prisma, Role.STAFF);
    adminToken = await accessTokenFor(app, db.prisma, Role.ADMIN);
    ({ id: staffId, fullName: staffName } = await db.prisma.user.findFirstOrThrow({
      where: { role: Role.STAFF },
    }));
    const user = await fixtures.user();
    userToken = app.get(AccessTokenIssuer).issue({ id: user.id, role: Role.USER }).token;
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all([db?.drop(), redis?.close()]);
  });

  beforeEach(async () => {
    clock.set(NOW);
    // The typed-code miss counter is per staff member and the suite has one.
    await redis.client.flushdb();
  });

  // ─── Helpers ───

  const scan = (token: string, body: object) =>
    request(app.getHttpServer())
      .post('/tickets/check-in')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  /** A CONFIRMED booking with one ticket per seat, ready to be checked in. */
  async function sold(seatCount = 2, status: 'ISSUED' | 'VOID' = 'ISSUED') {
    const [user, movie, room] = await Promise.all([
      fixtures.user(),
      fixtures.movie(),
      fixtures.room(),
    ]);
    const seats = await Promise.all(
      Array.from({ length: seatCount }, (_, index) => fixtures.seat(room.id, index + 1)),
    );
    const showtime = await fixtures.showtime({
      movieId: movie.id,
      roomId: room.id,
      startsAt: '2026-11-05T12:30:00.000Z',
      endsAt: '2026-11-05T14:30:00.000Z',
    });
    const booking = await db.prisma.booking.create({
      data: {
        code: `BK${randomUUID().slice(0, 8).toUpperCase()}`,
        userId: user.id,
        showtimeId: showtime.id,
        status: 'CONFIRMED',
        subtotal: 90_000 * seatCount,
        total: 90_000 * seatCount,
        expiresAt: new Date('2026-11-05T09:50:00.000Z'),
        holdUntil: new Date('2026-11-05T09:55:00.000Z'),
        confirmedAt: clock.now(),
        idempotencyKey: randomUUID(),
        requestHash: 'hash',
      },
    });
    const tickets = [];
    for (const seat of seats) {
      await db.prisma.showtimeSeat.create({
        data: {
          showtimeId: showtime.id,
          seatId: seat.id,
          status: 'SOLD',
          bookingId: booking.id,
          price: 90_000,
        },
      });
      await db.prisma.bookingSeat.create({
        data: { bookingId: booking.id, showtimeId: showtime.id, seatId: seat.id, price: 90_000 },
      });
      tickets.push(
        await db.prisma.ticket.create({
          data: {
            bookingId: booking.id,
            showtimeId: showtime.id,
            seatId: seat.id,
            code: randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase(),
            status,
          },
        }),
      );
    }
    return { booking, showtime, seats, tickets, movie, room };
  }

  const stored = (code: string) =>
    db.prisma.ticket.findFirstOrThrow({
      where: { code },
      select: { status: true, checkedInAt: true, checkedInById: true },
    });

  // ─── Tests ───

  it('a scanned QR token lets the holder in, and records who scanned it', async () => {
    const scene = await sold(1);
    const ticket = scene.tickets[0]!;

    const res = await scan(staffToken, {
      token: ticketToken(ticket.code, QR_SECRET),
      showtimeId: scene.showtime.id,
    });

    expect(res.status).toBe(200);
    expect(bodyOf<CheckInResponse>(res)).toEqual({
      result: CheckInResult.OK,
      ticket: {
        code: ticket.code,
        seatLabel: 'A1',
        seatType: 'STANDARD',
        status: 'CHECKED_IN',
        movieTitle: scene.movie.title,
        roomName: scene.room.name,
        showtimeStartsAt: '2026-11-05T12:30:00.000Z',
        showtimeId: scene.showtime.id,
        bookingCode: scene.booking.code,
        checkedInAt: NOW,
        checkedInByName: staffName,
      },
    });
    expect(await stored(ticket.code)).toEqual({
      status: 'CHECKED_IN',
      checkedInAt: new Date(NOW),
      checkedInById: staffId,
    });
  });

  it('a code typed by hand works too, in any case and with stray spaces', async () => {
    const scene = await sold(1);
    const ticket = scene.tickets[0]!;

    const res = await scan(staffToken, { code: `  ${ticket.code.toLowerCase()} ` });

    expect(bodyOf<CheckInResponse>(res).result).toBe(CheckInResult.OK);
    expect((await stored(ticket.code)).status).toBe('CHECKED_IN');
  });

  it('the same ticket twice: the second time says ALREADY_USED and keeps the first time', async () => {
    const scene = await sold(1);
    const ticket = scene.tickets[0]!;
    await scan(staffToken, { code: ticket.code });
    clock.advance({ minutes: 3 });

    const res = await scan(staffToken, { code: ticket.code });

    const body = bodyOf<CheckInResponse>(res);
    expect(body.result).toBe(CheckInResult.ALREADY_USED);
    expect(body.ticket?.checkedInAt).toBe(NOW);
    expect(await stored(ticket.code)).toMatchObject({ checkedInAt: new Date(NOW) });
  });

  it('two doors scanning at the same moment: exactly one OK, no error', async () => {
    const scene = await sold(1);
    const ticket = scene.tickets[0]!;

    const results = await Promise.all(
      Array.from({ length: 6 }, () => scan(staffToken, { code: ticket.code })),
    );

    const verdicts = results.map((res) => {
      expect(res.status).toBe(200);
      return bodyOf<CheckInResponse>(res).result;
    });
    expect(verdicts.filter((result) => result === CheckInResult.OK)).toHaveLength(1);
    expect(verdicts.filter((result) => result === CheckInResult.ALREADY_USED)).toHaveLength(5);
  });

  it('a ticket shown at the wrong door is reported and left untouched', async () => {
    const scene = await sold(1);
    const ticket = scene.tickets[0]!;
    const other = await sold(1);

    const res = await scan(staffToken, {
      code: ticket.code,
      showtimeId: other.showtime.id,
    });

    const body = bodyOf<CheckInResponse>(res);
    expect(body.result).toBe(CheckInResult.WRONG_SHOWTIME);
    expect(body.ticket?.showtimeId).toBe(scene.showtime.id);
    // Still usable at its own door.
    expect(await stored(ticket.code)).toMatchObject({ status: 'ISSUED', checkedInAt: null });
    expect(
      bodyOf<CheckInResponse>(
        await scan(staffToken, { code: ticket.code, showtimeId: scene.showtime.id }),
      ).result,
    ).toBe(CheckInResult.OK);
  });

  it('without showtimeId any showtime is accepted', async () => {
    const scene = await sold(1);

    const res = await scan(staffToken, { code: scene.tickets[0]!.code });

    expect(bodyOf<CheckInResponse>(res).result).toBe(CheckInResult.OK);
  });

  it('a VOID ticket is refused and stays VOID', async () => {
    const scene = await sold(1, 'VOID');
    const ticket = scene.tickets[0]!;

    const res = await scan(staffToken, { code: ticket.code });

    expect(bodyOf<CheckInResponse>(res).result).toBe(CheckInResult.VOID);
    expect(await stored(ticket.code)).toMatchObject({ status: 'VOID', checkedInAt: null });
  });

  it('once the showtime has ended an ISSUED ticket is SHOWTIME_ENDED and stays ISSUED', async () => {
    const scene = await sold(1);
    const ticket = scene.tickets[0]!;
    clock.set('2026-11-05T14:30:00.000Z');
    // A fresh token: the clock jumps past the access token lifetime.
    const freshStaff = app.get(AccessTokenIssuer).issue({ id: staffId, role: Role.STAFF }).token;

    const res = await scan(freshStaff, { token: ticketToken(ticket.code, QR_SECRET) });

    expect(bodyOf<CheckInResponse>(res).result).toBe(CheckInResult.SHOWTIME_ENDED);
    expect(await stored(ticket.code)).toMatchObject({ status: 'ISSUED', checkedInAt: null });
  });

  it('before the doors open (25 min before 12:30) a ticket is TOO_EARLY; from 12:05 it is OK', async () => {
    const scene = await sold(1);
    const ticket = scene.tickets[0]!;
    clock.set('2026-11-05T12:04:59.999Z');
    const early = app.get(AccessTokenIssuer).issue({ id: staffId, role: Role.STAFF }).token;

    const res = await scan(early, { token: ticketToken(ticket.code, QR_SECRET) });

    expect(bodyOf<CheckInResponse>(res).result).toBe(CheckInResult.TOO_EARLY);
    expect(await stored(ticket.code)).toMatchObject({ status: 'ISSUED', checkedInAt: null });

    clock.set('2026-11-05T12:05:00.000Z');
    const open = await scan(early, { token: ticketToken(ticket.code, QR_SECRET) });
    expect(bodyOf<CheckInResponse>(open).result).toBe(CheckInResult.OK);
  });

  it.each([
    ['an unknown code', { code: 'NOSUCHCODE12' }],
    [
      'a token whose signature does not check out',
      { token: 'NOSUCHCODE12.AAAAAAAAAAAAAAAAAAAAAAAAAAA' },
    ],
    [
      'a token signed with another secret',
      { token: ticketToken('NOSUCHCODE12', 'some-other-secret-0123456789abcdef') },
    ],
  ])('%s is NOT_FOUND, with no ticket to show', async (_label, body) => {
    const res = await scan(staffToken, body);

    expect(res.status).toBe(200);
    expect(bodyOf<CheckInResponse>(res)).toEqual({ result: CheckInResult.NOT_FOUND });
  });

  it('a real code with a forged signature is NOT_FOUND, and the ticket is untouched', async () => {
    const scene = await sold(1);
    const ticket = scene.tickets[0]!;

    const res = await scan(staffToken, {
      token: `${ticket.code}.${'A'.repeat(27)}`,
    });

    expect(bodyOf<CheckInResponse>(res).result).toBe(CheckInResult.NOT_FOUND);
    expect(await stored(ticket.code)).toMatchObject({ status: 'ISSUED' });
  });

  describe('undo (a ticket scanned by mistake)', () => {
    const undo = (token: string, codes: string[]) =>
      request(app.getHttpServer())
        .post('/tickets/check-in/undo')
        .set('Authorization', `Bearer ${token}`)
        .send({ codes });

    it('puts back only your own check-ins of the last 30 s', async () => {
      const scene = await sold(3);
      const [mine, old, theirs] = scene.tickets.map((ticket) => ticket.code) as [
        string,
        string,
        string,
      ];
      await scan(staffToken, { code: old });
      clock.advance({ seconds: 31 });
      await scan(staffToken, { code: mine });
      await scan(adminToken, { code: theirs });
      const fresh = app.get(AccessTokenIssuer).issue({ id: staffId, role: Role.STAFF }).token;

      const res = await undo(fresh, [mine.toLowerCase(), old, theirs, 'NOSUCHCODE12']);

      expect(res.status).toBe(200);
      expect(bodyOf<CheckInUndoResponse>(res)).toEqual({ codes: [mine] });
      expect(await stored(mine)).toEqual({
        status: 'ISSUED',
        checkedInAt: null,
        checkedInById: null,
      });
      expect((await stored(old)).status).toBe('CHECKED_IN');
      expect((await stored(theirs)).status).toBe('CHECKED_IN');
      // In again at once.
      expect(bodyOf<CheckInResponse>(await scan(fresh, { code: mine })).result).toBe(
        CheckInResult.OK,
      );
    });

    it('takes back a group in one entry of the audit log; nothing undone, nothing logged', async () => {
      const scene = await sold(2);
      const codes = scene.tickets.map((ticket) => ticket.code);
      for (const code of codes) await scan(staffToken, { code });
      const audit = () =>
        db.prisma.auditLog.findMany({
          where: { entityId: scene.booking.id, action: 'tickets.check_in_undone' },
        });

      // Someone else's scans are not theirs to take back.
      expect(bodyOf<CheckInUndoResponse>(await undo(adminToken, codes)).codes).toEqual([]);
      expect(await audit()).toEqual([]);

      const res = await undo(staffToken, codes);

      expect(bodyOf<CheckInUndoResponse>(res).codes.sort()).toEqual([...codes].sort());
      const [entry, ...more] = await audit();
      expect(more).toEqual([]);
      expect(entry).toMatchObject({
        entityType: 'booking',
        actorId: staffId,
        cinemaId: scene.room.cinemaId,
        before: { status: 'CHECKED_IN', seats: expect.arrayContaining(['A1', 'A2']) as unknown },
        after: { status: 'ISSUED', codes: expect.arrayContaining(codes) as unknown },
      });
    });

    it('400 for no codes, 403 for a plain user', async () => {
      expect((await undo(staffToken, [])).status).toBe(400);
      expect((await undo(userToken, ['ABC'])).status).toBe(403);
    });
  });

  it('a booking code still waiting for payment is UNPAID', async () => {
    const scene = await sold(1);
    await db.prisma.booking.update({
      where: { id: scene.booking.id },
      data: { status: 'PENDING' },
    });
    await db.prisma.ticket.deleteMany({ where: { bookingId: scene.booking.id } });

    const res = await scan(staffToken, { code: scene.booking.code });

    expect(bodyOf<CheckInResponse>(res)).toEqual({ result: CheckInResult.UNPAID });
  });

  it('an admin may scan as well', async () => {
    const scene = await sold(1);

    const res = await scan(adminToken, { code: scene.tickets[0]!.code });

    expect(bodyOf<CheckInResponse>(res).result).toBe(CheckInResult.OK);
  });

  it('403 for a plain user, and the ticket is untouched', async () => {
    const scene = await sold(1);
    const ticket = scene.tickets[0]!;

    const res = await scan(userToken, { code: ticket.code });

    expect(res.status).toBe(403);
    expect(await stored(ticket.code)).toMatchObject({ status: 'ISSUED' });
  });

  it('401 without a token', async () => {
    expect(
      (await request(app.getHttpServer()).post('/tickets/check-in').send({ code: 'X' })).status,
    ).toBe(401);
  });

  it.each([
    ['neither token nor code', {}],
    ['both at once', { token: 'A.B', code: 'ABC' }],
    ['a showtimeId that is not a UUID', { code: 'ABC', showtimeId: 'nope' }],
    ['an unknown showtime is still a valid request', { code: 'ABC', showtimeId: UNKNOWN_SHOWTIME }],
  ])('%s', async (label, body) => {
    const res = await scan(staffToken, body);

    if (label === 'an unknown showtime is still a valid request') {
      expect(res.status).toBe(200);
      expect(bodyOf<CheckInResponse>(res).result).toBe(CheckInResult.NOT_FOUND);
      return;
    }
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('VALIDATION_FAILED');
  });

  // ─── 6.5 Typed codes that match no ticket ───

  describe('limit on typed codes that match no ticket', () => {
    const miss = (token = staffToken) => scan(token, { code: 'NOSUCHCODE12' });

    it(`${MISS_MAX} misses per staff member, then 429 even for a real code; QR still works`, async () => {
      const scene = await sold(2);
      for (let i = 0; i < MISS_MAX; i++) {
        expect(bodyOf<CheckInResponse>(await miss()).result).toBe(CheckInResult.NOT_FOUND);
      }

      const typed = await scan(staffToken, { code: scene.tickets[0]!.code });

      expect(typed.status).toBe(429);
      const error = errorOf(typed);
      expect(error.code).toBe('TOO_MANY_ATTEMPTS');
      const { retryAfterSeconds } = error.details as { retryAfterSeconds: number };
      expect(retryAfterSeconds).toBeGreaterThan(0);
      expect(retryAfterSeconds).toBeLessThanOrEqual(900);
      expect(await stored(scene.tickets[0]!.code)).toMatchObject({ status: 'ISSUED' });

      const scanned = await scan(staffToken, {
        token: ticketToken(scene.tickets[1]!.code, QR_SECRET),
      });
      expect(bodyOf<CheckInResponse>(scanned).result).toBe(CheckInResult.OK);
    });

    it('codes that find a ticket cost nothing, whatever the verdict', async () => {
      const scene = await sold(2);
      const voided = await sold(1, 'VOID');
      await scan(staffToken, { code: scene.tickets[0]!.code });

      for (let i = 0; i < MISS_MAX + 2; i++) {
        const res = await scan(staffToken, { code: scene.tickets[0]!.code });
        expect(bodyOf<CheckInResponse>(res).result).toBe(CheckInResult.ALREADY_USED);
      }
      await scan(staffToken, { code: voided.tickets[0]!.code });
      for (let i = 0; i < MISS_MAX - 1; i++) await miss();

      const last = await miss();

      expect(bodyOf<CheckInResponse>(last).result).toBe(CheckInResult.NOT_FOUND);
      expect((await miss()).status).toBe(429);
    });

    it('a burst of parallel misses lets exactly the limit through', async () => {
      const responses = await Promise.all(Array.from({ length: MISS_MAX + 5 }, () => miss()));

      expect(responses.filter((res) => res.status === 200)).toHaveLength(MISS_MAX);
      expect(responses.filter((res) => res.status === 429)).toHaveLength(5);
    });

    it('counts per staff member: one at the limit does not stop another', async () => {
      for (let i = 0; i < MISS_MAX + 1; i++) await miss();
      const otherStaff = app
        .get(AccessTokenIssuer)
        .issue({ id: await userIdWithRole(db.prisma, Role.STAFF), role: Role.STAFF }).token;

      expect((await miss(otherStaff)).status).toBe(200);
      expect((await miss()).status).toBe(429);
    });

    it('forged QR tokens are not limited', async () => {
      for (let i = 0; i < MISS_MAX + 2; i++) {
        const res = await scan(staffToken, { token: 'NOSUCHCODE12.AAAAAAAAAAAAAAAAAAAAAAAAAAA' });
        expect(bodyOf<CheckInResponse>(res).result).toBe(CheckInResult.NOT_FOUND);
      }

      expect((await miss()).status).toBe(200);
    });
  });

  // ─── The customer's side (UC-C03) ───

  describe("the customer's tickets: GET /bookings/:id/tickets, tabs, and the check-in event", () => {
    const ownerToken = (userId: string) =>
      app.get(AccessTokenIssuer).issue({ id: userId, role: Role.USER }).token;
    const ticketsOf = (token: string, bookingId: string) =>
      request(app.getHttpServer())
        .get(`/bookings/${bookingId}/tickets`)
        .set('Authorization', `Bearer ${token}`);

    it('the owner gets one QR per ticket, by seat: the same signed token the door scans', async () => {
      const scene = await sold(2);
      const res = await ticketsOf(ownerToken(scene.booking.userId), scene.booking.id);
      expect(res.status).toBe(200);
      const body = bodyOf<MyTickets>(res);
      expect(body.bookingId).toBe(scene.booking.id);
      expect(body.tickets).toHaveLength(2);
      for (const ticket of body.tickets) {
        expect(ticket.qrPayload).toBe(ticketToken(ticket.code, QR_SECRET));
        expect(ticket.qrImage).toMatch(/^data:image\/png;base64,/);
        expect(ticket.qrUnavailableReason).toBeNull();
      }
      expect(body.tickets.map((t) => t.seatLabel)).toEqual(
        [...body.tickets.map((t) => t.seatLabel)].sort(),
      );
    });

    it("someone else's booking, or no booking at all, is 404 BOOKING_NOT_FOUND", async () => {
      const scene = await sold(1);
      const stranger = await fixtures.user();
      for (const id of [scene.booking.id, randomUUID()]) {
        const res = await ticketsOf(ownerToken(stranger.id), id);
        expect(res.status).toBe(404);
        expect(errorOf(res).code).toBe('BOOKING_NOT_FOUND');
      }
    });

    it('a checked-in ticket loses its QR, and the owner is told over realtime at once', async () => {
      const scene = await sold(2);
      const events = app.get(TicketEvents);
      const spy = jest.spyOn(events, 'checkedIn');
      try {
        const [first] = scene.tickets;
        const res = await scan(staffToken, { token: ticketToken(first!.code, QR_SECRET) });
        expect(bodyOf<CheckInResponse>(res).result).toBe(CheckInResult.OK);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(scene.booking.userId, {
          bookingId: scene.booking.id,
          ticketCode: first!.code,
          checkedInAt: clock.now().toISOString(),
        });
        // A second scan is refused and sends nothing.
        await scan(staffToken, { token: ticketToken(first!.code, QR_SECRET) });
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        spy.mockRestore();
      }
      const body = bodyOf<MyTickets>(
        await ticketsOf(ownerToken(scene.booking.userId), scene.booking.id),
      );
      const byCode = new Map(body.tickets.map((t) => [t.code, t]));
      expect(byCode.get(scene.tickets[0]!.code)).toMatchObject({
        status: 'CHECKED_IN',
        qrPayload: null,
        qrImage: null,
        qrUnavailableReason: 'CHECKED_IN',
      });
      expect(byCode.get(scene.tickets[1]!.code)?.qrUnavailableReason).toBeNull();
    });

    it('no QR for a VOID ticket, once the showtime is over, or for a booking not CONFIRMED', async () => {
      const voided = await sold(1, 'VOID');
      const reasonOf = async (userId: string, bookingId: string) =>
        bodyOf<MyTickets>(await ticketsOf(ownerToken(userId), bookingId)).tickets.map(
          (t) => t.qrUnavailableReason,
        );
      expect(await reasonOf(voided.booking.userId, voided.booking.id)).toEqual(['VOID']);

      const review = await sold(1);
      await db.prisma.booking.update({
        where: { id: review.booking.id },
        data: { status: 'NEEDS_REVIEW' },
      });
      expect(await reasonOf(review.booking.userId, review.booking.id)).toEqual(['NOT_CONFIRMED']);

      const over = await sold(1);
      clock.set('2026-11-05T14:30:00.000Z');
      expect(await reasonOf(over.booking.userId, over.booking.id)).toEqual(['SHOWTIME_ENDED']);
    });

    it('?tab=upcoming lists what is still to come; ?tab=history the rest', async () => {
      const scene = await sold(1);
      // A fresh token per call: the clock jumps past the access token lifetime.
      const token = () => ownerToken(scene.booking.userId);
      const tab = async (name: string) => {
        const res = await request(app.getHttpServer())
          .get(`/me/bookings?tab=${name}`)
          .set('Authorization', `Bearer ${token()}`);
        expect(res.status).toBe(200);
        return bodyOf<Page<Booking>>(res).items.map((b) => b.id);
      };
      expect(await tab('upcoming')).toEqual([scene.booking.id]);
      expect(await tab('history')).toEqual([]);
      clock.set('2026-11-05T14:30:00.000Z');
      expect(await tab('upcoming')).toEqual([]);
      expect(await tab('history')).toEqual([scene.booking.id]);
      const bad = await request(app.getHttpServer())
        .get('/me/bookings?tab=later')
        .set('Authorization', `Bearer ${token()}`);
      expect(bad.status).toBe(400);
    });
  });
});
