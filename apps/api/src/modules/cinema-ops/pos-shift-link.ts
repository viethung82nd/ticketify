import { HttpStatus } from '@nestjs/common';
import {
  CinemaOpsErrorCode,
  cinemaTimeOf,
  PosShiftErrorCode,
  Role,
  shiftChainEnd,
  type TimeWindow,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import type { Prisma } from '../../generated/prisma/client';

type Tx = Prisma.TransactionClient;

const shiftRequired = (cinemaId: string) =>
  apiException(
    HttpStatus.CONFLICT,
    PosShiftErrorCode.POS_SHIFT_REQUIRED,
    'Open your counter shift at this cinema before selling',
    { cinemaId },
  );

/**
 * The roster assignment a till of `staffId` opened at `cinemaId` now belongs to (UC-M10): for a
 * POS_STAFF, their ACTIVE assignment there covering `now`, locked FOR SHARE so a manager cannot
 * cancel it while the till opens; none is `409 SHIFT_ASSIGNMENT_REQUIRED`. A manager or an admin
 * is not rostered: null.
 */
export async function rosteredShift(
  tx: Tx,
  staffId: string,
  cinemaId: string,
  now: Date,
): Promise<string | null> {
  const [user] = await tx.$queryRaw<{ role: string }[]>`
    SELECT role::text AS role FROM users WHERE id = ${staffId}::uuid`;
  if (user?.role !== Role.POS_STAFF) return null;
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM staff_shifts
    WHERE user_id = ${staffId}::uuid AND cinema_id = ${cinemaId}::uuid AND status = 'ACTIVE'
      AND start_at <= ${now} AND end_at > ${now}
    ORDER BY end_at DESC -- overlapping old rows (Chiều + Tối): the till sells to the later end
    LIMIT 1
    FOR SHARE`;
  if (!row) {
    throw apiException(
      HttpStatus.CONFLICT,
      PosShiftErrorCode.SHIFT_ASSIGNMENT_REQUIRED,
      'You are not rostered for a shift at this cinema right now',
      { cinemaId },
    );
  }
  return row.id;
}

/**
 * UC-M08: the assignment a till's shift ends with, read now: the last of the back-to-back ACTIVE
 * assignments of the same employee at the same cinema from `anchor`, the one the till was opened
 * in (`shiftChainEnd`). Adding, cancelling or extending a later one counts at once.
 */
export async function shiftEndOf(
  db: Tx,
  anchor: TimeWindow & { id: string; userId: string; cinemaId: string },
): Promise<TimeWindow & { id: string }> {
  const next = await db.$queryRaw<(TimeWindow & { id: string })[]>`
    SELECT id, start_at AS "startAt", end_at AS "endAt" FROM staff_shifts
    WHERE user_id = ${anchor.userId}::uuid AND cinema_id = ${anchor.cinemaId}::uuid
      AND status = 'ACTIVE' AND end_at > ${anchor.endAt}`;
  return shiftChainEnd(anchor, next);
}

interface OpenTill {
  id: string;
  cinema_id: string;
  counter_id: string | null;
  counter_code: string | null;
  staff_name: string | null;
  /** The assignment the shift ends with (`shiftEndOf`): the one to extend. */
  assignment_id: string | null;
  end_at: Date | null;
  /** The shift's end + the cinema's overtime grace; null without an assignment. */
  sell_until: Date | null;
}

/**
 * The OPEN shift of `staffId`, locked FOR SHARE until the caller's transaction ends, so a close
 * request or a manager closing it waits for the money being recorded (and then counts it).
 */
async function lockOpenShift(tx: Tx, staffId: string): Promise<OpenTill | undefined> {
  const [row] = await tx.$queryRaw<(OpenTill & { start_at: Date | null; grace: number })[]>`
    SELECT ps.id, ps.cinema_id, ps.counter_id, k.code AS counter_code, u.full_name AS staff_name,
      ss.id AS assignment_id, ss.start_at, ss.end_at, c.overtime_grace_minutes AS grace
    FROM pos_shifts ps
    JOIN cinemas c ON c.id = ps.cinema_id
    JOIN users u ON u.id = ps.staff_id
    LEFT JOIN counters k ON k.id = ps.counter_id
    LEFT JOIN staff_shifts ss ON ss.id = ps.shift_assignment_id
    WHERE ps.staff_id = ${staffId}::uuid AND ps.status = 'OPEN'
    FOR SHARE OF ps`;
  if (!row) return undefined;
  if (!row.assignment_id || !row.start_at || !row.end_at) return { ...row, sell_until: null };
  const end = await shiftEndOf(tx, {
    id: row.assignment_id,
    userId: staffId,
    cinemaId: row.cinema_id,
    startAt: row.start_at,
    endAt: row.end_at,
  });
  return {
    ...row,
    assignment_id: end.id,
    end_at: end.endAt,
    sell_until: new Date(end.endAt.getTime() + row.grace * 60_000),
  };
}

type OvertimeTill = OpenTill & { end_at: Date; sell_until: Date };

const overtime = (till: OpenTill, now: Date): till is OvertimeTill =>
  till.sell_until !== null && now > till.sell_until;

/** "hết giờ lúc 14:00, đã khóa bán từ 14:30": both marks of an overtime refusal, on the cinema clock. */
const overtimeMarks = (till: OvertimeTill, timeZone: string) =>
  `hết giờ lúc ${cinemaTimeOf(till.end_at, timeZone)}, ` +
  `đã khóa bán từ ${cinemaTimeOf(till.sell_until, timeZone)}`;

/**
 * UC-M08: from the assignment's end_at the counter screen warns; past end_at + grace the till
 * takes no sale, refund or exchange (`409 POS_SHIFT_OVERTIME`), only the hand-over. A till with no
 * assignment (opened before the roster had hours, or a manager's) has no limit.
 */
function assertSelling(till: OpenTill, now: Date, timeZone: string): void {
  if (overtime(till, now)) {
    throw apiException(
      HttpStatus.CONFLICT,
      PosShiftErrorCode.POS_SHIFT_OVERTIME,
      `Ca của bạn ${overtimeMarks(till, timeZone)}. Hãy kết ca hoặc nhờ quản lý gia hạn.`,
      { sellUntil: till.sell_until.toISOString(), endAt: till.end_at.toISOString() },
    );
  }
}

/** The OPEN till of `staffId` at `cinemaId`, still selling at `now`; undefined when they have none there. */
async function openTillAt(
  tx: Tx,
  staffId: string,
  cinemaId: string,
  now: Date,
  timeZone: string,
): Promise<string | undefined> {
  const till = await lockOpenShift(tx, staffId);
  if (!till || till.cinema_id !== cinemaId) return undefined;
  assertSelling(till, now, timeZone);
  return till.id;
}

/**
 * A counter sale (UC-S01, S02): the seller's OPEN shift at `cinemaId`, or `409 POS_SHIFT_REQUIRED`
 * when they have none there (never opened, or ended: a new one has to be opened). Nothing is ever
 * sold outside a shift, nor past its overtime limit.
 */
export async function requireOpenShift(
  tx: Tx,
  staffId: string,
  cinemaId: string,
  now: Date,
  timeZone: string,
): Promise<string> {
  const id = await openTillAt(tx, staffId, cinemaId, now, timeZone);
  if (!id) throw shiftRequired(cinemaId);
  return id;
}

/**
 * UC-M04, M05 (MC-15): card money a manager moves outside a sale (a card refund, an exchange
 * top-up by card) goes into their OPEN shift at `cinemaId`, opened now (float 0, no counter) if
 * they have none (a POS_STAFF only inside a roster assignment, `rosteredShift`). The partial
 * unique index keeps one OPEN shift per person; two first moves racing both end up on the same
 * one. An OPEN shift at another cinema is a 409: end it there first.
 */
export async function openShiftOf(
  tx: Tx,
  staffId: string,
  cinemaId: string,
  now: Date,
  timeZone: string,
): Promise<string> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const open = await lockOpenShift(tx, staffId);
    if (open) {
      if (open.cinema_id !== cinemaId) throw shiftRequired(cinemaId);
      assertSelling(open, now, timeZone);
      return open.id;
    }
    const assignmentId = await rosteredShift(tx, staffId, cinemaId, now);
    await tx.$executeRaw`
      INSERT INTO pos_shifts
        (id, cinema_id, staff_id, status, opening_float, opened_at, shift_assignment_id)
      VALUES (gen_random_uuid(), ${cinemaId}::uuid, ${staffId}::uuid, 'OPEN', 0, ${now},
        ${assignmentId}::uuid)
      ON CONFLICT (staff_id) WHERE status = 'OPEN' DO NOTHING`;
    const row = await lockOpenShift(tx, staffId);
    // Closed between the insert and the lock: open the next one.
    if (!row) continue;
    if (row.cinema_id !== cinemaId) throw shiftRequired(cinemaId);
    return row.id;
  }
  throw new Error(`Could not open a POS shift for ${staffId} at ${cinemaId}`);
}

const cashTillRequired = (message: string, cinemaId: string) =>
  apiException(HttpStatus.CONFLICT, PosShiftErrorCode.CASH_TILL_REQUIRED, message, { cinemaId });

/**
 * UC-M04, M05: cash moves only through a till with a drawer: the OPEN till of `staffId` at a
 * counter of `cinemaId`, still selling at `now`. None is `409 CASH_TILL_REQUIRED` with
 * `message`; a till is never opened for it (a till opened by itself has no counter).
 */
export async function cashTillOf(
  tx: Tx,
  staffId: string,
  cinemaId: string,
  now: Date,
  timeZone: string,
  message: string,
): Promise<string> {
  const till = await lockOpenShift(tx, staffId);
  if (!till || till.cinema_id !== cinemaId || !till.counter_id) {
    throw cashTillRequired(message, cinemaId);
  }
  assertSelling(till, now, timeZone);
  return till.id;
}

/**
 * UC-M04: the till a counter refund comes out of. The OPEN till of whoever asked at `cinemaId`
 * (at a counter, for cash); past its overtime limit the approval is refused, naming whose till and
 * since when, with what a manager needs to extend the shift (`409 POS_SHIFT_OVERTIME`). Else the
 * approving manager's: cash only from their till at a counter (`cashTillOf`), card money from
 * their till, opened without a counter if needed (`openShiftOf`).
 */
export async function refundTillOf(
  tx: Tx,
  input: {
    askerId: string;
    actorId: string;
    cinemaId: string;
    cash: boolean;
    now: Date;
    timeZone: string;
  },
): Promise<string> {
  const { askerId, actorId, cinemaId, cash, now, timeZone } = input;
  const asker = await lockOpenShift(tx, askerId);
  if (asker && asker.cinema_id === cinemaId && (!cash || asker.counter_id)) {
    if (overtime(asker, now)) {
      throw apiException(
        HttpStatus.CONFLICT,
        PosShiftErrorCode.POS_SHIFT_OVERTIME,
        `Ca quầy của ${asker.staff_name ?? 'nhân viên'} tại ${asker.counter_code ?? '(không gắn quầy)'} ` +
          `${overtimeMarks(asker, timeZone)}. ` +
          'Hãy gia hạn ca hoặc yêu cầu nhân viên kết ca trước khi duyệt.',
        {
          sellUntil: asker.sell_until.toISOString(),
          endAt: asker.end_at.toISOString(),
          assignmentId: asker.assignment_id,
          staffName: asker.staff_name,
          counterCode: asker.counter_code,
        },
      );
    }
    return asker.id;
  }
  return cash
    ? cashTillOf(
        tx,
        actorId,
        cinemaId,
        now,
        timeZone,
        'Hoàn tiền mặt cần một ca quầy đang mở. Hãy mở ca tại một quầy rồi duyệt lại.',
      )
    : openShiftOf(tx, actorId, cinemaId, now, timeZone);
}

/**
 * UC-M10: what locking an employee's account does to their roster, in the locking transaction.
 * A till still OPEN refuses the lock (`409 STAFF_TILL_OPEN`): it has to be handed over or closed
 * by a manager first. Otherwise every ACTIVE assignment not over yet (to come, or under way) is
 * CANCELLED by `actorId`. The cancel runs first: it waits for a till being opened from one of
 * them (FOR SHARE in `rosteredShift`), so the check after it sees that till.
 */
export async function releaseRosterOnLock(
  tx: Tx,
  userId: string,
  actorId: string,
  now: Date,
): Promise<number> {
  const cancelled = await tx.$executeRaw`
    UPDATE staff_shifts
    SET status = 'CANCELLED', cancelled_by_id = ${actorId}::uuid, cancelled_at = ${now}
    WHERE user_id = ${userId}::uuid AND status = 'ACTIVE' AND end_at > ${now}`;
  const [till] = await tx.$queryRaw<{ code: string | null }[]>`
    SELECT c.code FROM pos_shifts ps LEFT JOIN counters c ON c.id = ps.counter_id
    WHERE ps.staff_id = ${userId}::uuid AND ps.status = 'OPEN'`;
  if (till) {
    throw apiException(
      HttpStatus.CONFLICT,
      CinemaOpsErrorCode.STAFF_TILL_OPEN,
      `Nhân viên đang mở ca quầy ${till.code ?? '(không gắn quầy)'}. ` +
        'Hãy chốt hoặc đóng hộ ca trước khi khóa tài khoản.',
      { counterCode: till.code },
    );
  }
  return cancelled;
}
