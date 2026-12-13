import { BookingStatus } from '@ticketify/shared';
import { FakeClock } from '../../infra/clock/testing/fake-clock';
import { mockTx, type Statement, writes } from '../payment/testing/mock-tx';
import { expireBooking } from './expire-booking';

const at = (iso: string): Date => new FakeClock(iso).now();
const BOOKING_ID = '01a17e75-7100-7679-b8b1-000000000001';
const HOLD_UNTIL = at('2026-11-01T10:15:00.000Z');
const SHOWTIME_ID = '01a17e75-7100-7679-b8b1-0000000000a1';
const SEAT_A = '01a17e75-7100-7679-b8b1-0000000000c1';
const SEAT_B = '01a17e75-7100-7679-b8b1-0000000000c2';
const PAYMENT_ID = '01a17e75-7100-7679-b8b1-0000000000f1';
const OTHER_PAYMENT_ID = '01a17e75-7100-7679-b8b1-0000000000f2';

const lockedBooking = (status: BookingStatus) => [
  { status, hold_until: HOLD_UNTIL, showtime_id: SHOWTIME_ID },
];
/** Rows of step 1: the booking's PENDING payment attempts, locked before the booking. */
const pendingPayments = (...ids: string[]) => ids.map((id) => ({ id }));

/** Which table each statement touches, and how: the lock order at a glance. */
const shape = (statements: readonly Statement[]) =>
  statements.map(({ sql }) => {
    const table = /(?:FROM|UPDATE|INTO) (\w+)/.exec(sql)?.[1] ?? '?';
    const lock = /FOR UPDATE( SKIP LOCKED)?$/.exec(sql)?.[0] ?? '';
    return `${sql.split(' ')[0]} ${table}${lock ? ` ${lock}` : ''}`;
  });

describe('expireBooking', () => {
  it('locks the PENDING payments first, then the booking row (PLAN §4 order)', async () => {
    const { tx, statements } = mockTx([[], lockedBooking(BookingStatus.EXPIRED)]);

    await expireBooking(tx, BOOKING_ID, HOLD_UNTIL);

    expect(statements[0]?.sql).toMatch(
      /FROM payments WHERE booking_id = \$::uuid AND status = 'PENDING' ORDER BY created_at, id FOR UPDATE$/,
    );
    expect(statements[0]?.values).toEqual([BOOKING_ID]);
    expect(statements[1]?.sql).toMatch(/FROM bookings WHERE id = \$::uuid FOR UPDATE SKIP LOCKED$/);
    expect(statements[1]?.values).toEqual([BOOKING_ID]);
  });

  it.each([BookingStatus.EXPIRED, BookingStatus.CONFIRMED, BookingStatus.NEEDS_REVIEW])(
    'noop when the booking is %s: nothing is written',
    async (status) => {
      const { tx, statements } = mockTx([[], lockedBooking(status)]);

      await expect(expireBooking(tx, BOOKING_ID, at('2026-11-02T00:00:00.000Z'))).resolves.toEqual({
        outcome: 'noop',
      });
      expect(writes(statements)).toEqual([]);
    },
  );

  it('noop for an unknown booking', async () => {
    const { tx, statements } = mockTx([[], [], []]);

    await expect(expireBooking(tx, BOOKING_ID, HOLD_UNTIL)).resolves.toEqual({ outcome: 'noop' });
    expect(statements).toHaveLength(3);
    expect(writes(statements)).toEqual([]);
  });

  it('skipped when the row exists but another transaction holds it', async () => {
    const { tx, statements } = mockTx([[], [], [{ found: 1 }]]);

    await expect(expireBooking(tx, BOOKING_ID, HOLD_UNTIL)).resolves.toEqual({
      outcome: 'skipped',
    });
    expect(writes(statements)).toEqual([]);
  });

  it('early while now < holdUntil: returns holdUntil, writes nothing', async () => {
    const { tx, statements } = mockTx([[], lockedBooking(BookingStatus.PENDING)]);

    await expect(expireBooking(tx, BOOKING_ID, at('2026-11-01T10:14:59.999Z'))).resolves.toEqual({
      outcome: 'early',
      holdUntil: HOLD_UNTIL,
    });
    expect(writes(statements)).toEqual([]);
  });

  it('expired from holdUntil on: booking EXPIRED, then its own HELD seats locked and released', async () => {
    const now = HOLD_UNTIL;
    const { tx, statements } = mockTx(
      [[], lockedBooking(BookingStatus.PENDING), [], [{ seat_id: SEAT_B }, { seat_id: SEAT_A }]],
      [1],
    );

    await expect(expireBooking(tx, BOOKING_ID, now)).resolves.toEqual({
      outcome: 'expired',
      showtimeId: SHOWTIME_ID,
      releasedSeatIds: [SEAT_A, SEAT_B],
      expiredPaymentIds: [],
    });

    const [, , expire, lockSeats, release, voucherUse, , outbox] = statements;
    expect(expire?.sql).toBe(
      "UPDATE bookings SET status = 'EXPIRED', updated_at = $ WHERE id = $::uuid",
    );
    expect(expire?.values).toEqual([now, BOOKING_ID]);
    // Lock order: payments, booking (above), then seats in seat_id order.
    expect(lockSeats?.sql).toBe(
      "SELECT seat_id FROM showtime_seats WHERE booking_id = $::uuid AND status = 'HELD' " +
        'ORDER BY seat_id FOR UPDATE',
    );
    // Conditional release: only seats still HELD by this booking (lazy expiry, SOLD seats).
    expect(release?.sql).toBe(
      "UPDATE showtime_seats SET status = 'AVAILABLE', booking_id = NULL, held_until = NULL " +
        "WHERE booking_id = $::uuid AND status = 'HELD' RETURNING seat_id",
    );
    expect(release?.values).toEqual([BOOKING_ID]);
    // Its voucher use, if any, goes back; the voucher row itself is never locked (ROADMAP 5.2).
    expect(voucherUse?.sql).toBe(
      "UPDATE voucher_usages SET status = 'RELEASED', updated_at = $ " +
        "WHERE booking_id = $::uuid AND status = 'RESERVED'",
    );
    expect(voucherUse?.values).toEqual([now, BOOKING_ID]);
    expect(statements.some((s) => s.sql.includes('FROM vouchers'))).toBe(false);
    // And one seats.released event, in the same transaction as the release (ROADMAP 4.1).
    expect(outbox?.sql).toBe('INSERT INTO outbox_events');
    expect(outbox?.values[0]).toEqual({
      type: 'seats.released',
      aggregateId: BOOKING_ID,
      payload: {
        bookingId: BOOKING_ID,
        showtimeId: SHOWTIME_ID,
        seatIds: [SEAT_A, SEAT_B],
        cause: 'booking.expired',
      },
      nextRetryAt: now,
      createdAt: now,
    });
    expect(statements).toHaveLength(8);
  });

  it('expired with 0 released seats when another booking already took them all', async () => {
    const { tx, statements } = mockTx([[], lockedBooking(BookingStatus.PENDING), [], []], [1]);

    await expect(expireBooking(tx, BOOKING_ID, HOLD_UNTIL)).resolves.toEqual({
      outcome: 'expired',
      showtimeId: SHOWTIME_ID,
      releasedSeatIds: [],
      expiredPaymentIds: [],
    });

    // Nothing was released, so there is nothing to announce: no outbox event.
    expect(statements.map((s) => s.sql)).not.toContain('INSERT INTO outbox_events');
  });

  // ─── Unfinished payment attempts (ROADMAP 3.7, PLAN §4 step 4) ───

  it('expires every PENDING attempt with the booking, after the booking and before the seats', async () => {
    const now = HOLD_UNTIL;
    const { tx, statements } = mockTx(
      [
        pendingPayments(PAYMENT_ID, OTHER_PAYMENT_ID),
        lockedBooking(BookingStatus.PENDING),
        [],
        [{ seat_id: SEAT_A }],
      ],
      [1, 2],
    );

    await expect(expireBooking(tx, BOOKING_ID, now)).resolves.toEqual({
      outcome: 'expired',
      showtimeId: SHOWTIME_ID,
      releasedSeatIds: [SEAT_A],
      expiredPaymentIds: [PAYMENT_ID, OTHER_PAYMENT_ID],
    });
    expect(shape(statements)).toEqual([
      'SELECT payments FOR UPDATE',
      'SELECT bookings FOR UPDATE SKIP LOCKED',
      'UPDATE bookings',
      'UPDATE payments',
      'SELECT showtime_seats FOR UPDATE',
      'UPDATE showtime_seats',
      'UPDATE voucher_usages',
      'UPDATE booking_stock_reservations',
      'INSERT outbox_events',
    ]);
    expect(statements[3]?.sql).toBe(
      "UPDATE payments SET status = 'EXPIRED', updated_at = $ " +
        "WHERE booking_id = $::uuid AND status = 'PENDING'",
    );
    expect(statements[3]?.values).toEqual([now, BOOKING_ID]);
  });

  it('throws when fewer attempts are expired than were locked (nothing is committed)', async () => {
    const { tx } = mockTx(
      [pendingPayments(PAYMENT_ID, OTHER_PAYMENT_ID), lockedBooking(BookingStatus.PENDING)],
      [1, 1],
    );

    await expect(expireBooking(tx, BOOKING_ID, HOLD_UNTIL)).rejects.toThrow(
      /expired 1 of 2 locked PENDING payments/,
    );
  });
});
