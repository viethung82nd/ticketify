import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AdminUserErrorCode,
  type ClosePosShift,
  type Counter,
  type CreateCounterRequest,
  type HandOverPosShift,
  type OpenPosShift,
  POS_SHIFT_RECENT_LIMIT,
  type PosShiftSale,
  PosShiftErrorCode,
  PosShiftStatus,
  type PosShiftSummary,
  type PosShiftView,
  ShiftAssignmentStatus,
  type TillAssignment,
  type TillOptions,
  type UpdateCounterRequest,
} from '@ticketify/shared';
import { formatIsoDate } from '../../common/calendar-date';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { apiException } from '../../common/errors/api-error';
import { roomsInScope, type ScopedActor } from '../../common/room-scope';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { isPrismaError, PrismaErrorCode } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ManagerApprovalService } from './manager-approval.service';
import { rosteredShift, shiftEndOf } from './pos-shift-link';

type Tx = Prisma.TransactionClient;

/** A till not closed yet keeps its counter: the cash of a handed-over one is still in the drawer. */
const HOLDING = [PosShiftStatus.OPEN, PosShiftStatus.CLOSE_REQUESTED];

type Db = Tx | PrismaService;

const ASSIGNMENT_SELECT = {
  id: true,
  date: true,
  startAt: true,
  endAt: true,
  shift: { select: { name: true } },
} as const;
type AssignmentRow = Prisma.StaffShiftGetPayload<{ select: typeof ASSIGNMENT_SELECT }>;

const assignmentView = (row: AssignmentRow): TillAssignment => ({
  id: row.id,
  shiftName: row.shift.name,
  date: formatIsoDate(row.date),
  startAt: row.startAt.toISOString(),
  endAt: row.endAt.toISOString(),
});

const SHIFT_INCLUDE = {
  cinema: { select: { name: true, overtimeGraceMinutes: true } },
  staff: { select: { id: true, fullName: true } },
  closedBy: { select: { fullName: true } },
  counter: { select: { id: true, code: true, name: true } },
  shiftAssignment: { select: ASSIGNMENT_SELECT },
} as const;
type ShiftRow = Prisma.PosShiftGetPayload<{ include: typeof SHIFT_INCLUDE }>;

/** The counts of a summary; the money of a closed shift is what was stored at closing. */
const countsOf = ({
  transactions,
  ticketOrders,
  ticketRevenue,
  concessionOrders,
  concessionRevenue,
  managerDiscount,
  managerDiscountOrders,
}: PosShiftSummary) => ({
  transactions,
  ticketOrders,
  ticketRevenue,
  concessionOrders,
  concessionRevenue,
  managerDiscount,
  managerDiscountOrders,
});

const alreadyOpen = () =>
  apiException(
    HttpStatus.CONFLICT,
    PosShiftErrorCode.POS_SHIFT_ALREADY_OPEN,
    'You already have an open shift',
  );
const shiftNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, PosShiftErrorCode.POS_SHIFT_NOT_FOUND, 'Shift not found');
const counterNotFound = () =>
  apiException(
    HttpStatus.NOT_FOUND,
    PosShiftErrorCode.COUNTER_NOT_FOUND,
    'Không tìm thấy quầy này ở rạp.',
  );
const notOpen = (status: string) =>
  apiException(
    HttpStatus.CONFLICT,
    PosShiftErrorCode.POS_SHIFT_NOT_OPEN,
    `This shift is ${status}`,
    { status },
  );

/**
 * UC-M08: counter shifts (MC-15). Staff open one with their float before selling (a sale without
 * one is refused, `requireOpenShift`), end it with the cash they counted; the cinema's manager
 * counts the till again and closes it. Closing locks the shift
 * FOR UPDATE: a sale recording money into it holds it FOR SHARE (`openShiftOf`), so the totals
 * read at closing are final, and the trigger refuses anything later.
 */
@Injectable()
export class PosShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly approvals: ManagerApprovalService,
  ) {}

  // ─── Staff ───

  /** The seller's shifts not closed yet (OPEN, or ended and waiting for the manager), with sales. */
  async mine(actor: ScopedActor): Promise<PosShiftView[]> {
    const rows = await this.prisma.posShift.findMany({
      where: { staffId: actor.id, status: { not: PosShiftStatus.CLOSED } },
      include: SHIFT_INCLUDE,
      orderBy: { openedAt: 'desc' },
    });
    return Promise.all(
      rows.map(async (row) => ({
        ...(await this.view(this.prisma, row)),
        recent: await this.recent(row.id),
      })),
    );
  }

  async open(actor: ScopedActor, dto: OpenPosShift): Promise<PosShiftView> {
    await this.assertWorksAt(actor, dto.cinemaId);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const now = this.clock.now();
        const open = { staffId: actor.id, status: PosShiftStatus.OPEN };
        if ((await tx.posShift.count({ where: open })) > 0) throw alreadyOpen();
        const shiftAssignmentId = await rosteredShift(tx, actor.id, dto.cinemaId, now);
        await this.lockFreeCounter(tx, dto.cinemaId, dto.counterId);
        return tx.posShift.create({
          data: {
            cinemaId: dto.cinemaId,
            staffId: actor.id,
            counterId: dto.counterId,
            openingFloat: dto.openingFloat,
            openedAt: now,
            shiftAssignmentId,
          },
          include: SHIFT_INCLUDE,
        });
      });
      return this.view(this.prisma, row);
    } catch (error) {
      // Two opens of one person racing: the partial unique index on staff_id (a counter is
      // already taken under its row lock in lockFreeCounter).
      if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) throw alreadyOpen();
      throw error;
    }
  }

  /** What the open-a-till form shows: the seller's assignment now, the counters and who holds them. */
  async options(actor: ScopedActor, cinemaId: string): Promise<TillOptions> {
    await this.assertWorksAt(actor, cinemaId);
    const now = this.clock.now();
    const assignment = await this.prisma.staffShift.findFirst({
      where: {
        userId: actor.id,
        cinemaId,
        status: ShiftAssignmentStatus.ACTIVE,
        startAt: { lte: now },
        endAt: { gt: now },
      },
      select: ASSIGNMENT_SELECT,
      orderBy: { startAt: 'asc' },
    });
    return {
      assignment: assignment ? assignmentView(assignment) : null,
      counters: (await this.counters(cinemaId)).filter((counter) => counter.isActive),
    };
  }

  /**
   * The seller ends their shift with the cash they counted: nothing new goes into it (the trigger
   * refuses it), selling again needs a new shift. Expected cash is the system's at this moment,
   * read under the shift's lock, so no sale slips in between; the variance is shown, never
   * corrected. Audited.
   */
  async requestClose(
    actor: ScopedActor,
    shiftId: string,
    dto: HandOverPosShift,
  ): Promise<PosShiftView> {
    const now = this.clock.now();
    const note = dto.note?.trim() || null;
    const row = await this.prisma.$transaction(async (tx) => {
      const shift = await this.lock(tx, shiftId);
      if (!shift || shift.staff_id !== actor.id) throw shiftNotFound();
      if (shift.status !== PosShiftStatus.OPEN) throw notOpen(shift.status);
      const summary = await this.summary(tx, shiftId, shift.opening_float);
      const handover = {
        handoverCash: dto.countedCash,
        handoverExpected: summary.cashSystem,
        handoverVariance: dto.countedCash - summary.cashSystem,
        handoverNote: note,
      };
      await writeAuditLog(
        tx,
        {
          action: AuditAction.POS_SHIFT_HANDED_OVER,
          entityType: AuditEntity.POS_SHIFT,
          entityId: shiftId,
          actorId: actor.id,
          cinemaId: shift.cinema_id,
          note: note ?? (handover.handoverVariance === 0 ? 'Khớp quỹ' : 'Lệch quỹ'),
          before: { status: shift.status },
          after: { status: PosShiftStatus.CLOSE_REQUESTED, ...summary, ...handover },
        },
        now,
      );
      return tx.posShift.update({
        where: { id: shiftId },
        data: { status: PosShiftStatus.CLOSE_REQUESTED, closeRequestedAt: now, ...handover },
        include: SHIFT_INCLUDE,
      });
    });
    return { ...(await this.view(this.prisma, row)), recent: await this.recent(shiftId) };
  }

  // ─── Manager ───

  async list(
    cinemaId: string,
    status?: PosShiftStatus,
    counterId?: string,
  ): Promise<PosShiftView[]> {
    const rows = await this.prisma.posShift.findMany({
      where: { cinemaId, ...(status ? { status } : {}), ...(counterId ? { counterId } : {}) },
      include: SHIFT_INCLUDE,
      orderBy: { openedAt: 'desc' },
      take: 200,
    });
    return Promise.all(rows.map((row) => this.view(this.prisma, row)));
  }

  async get(cinemaId: string, shiftId: string): Promise<PosShiftView> {
    const row = await this.prisma.posShift.findFirst({
      where: { id: shiftId, cinemaId },
      include: SHIFT_INCLUDE,
    });
    if (!row) throw shiftNotFound();
    return this.view(this.prisma, row);
  }

  /**
   * Counts the till: Diff = cashActual − cashSystem; a difference without an explanation is
   * refused (6a). The manager confirms with their PIN. Stores the figures, then the shift is
   * CLOSED and its transactions locked (trigger).
   */
  async close(
    actor: AuthUser,
    cinemaId: string,
    shiftId: string,
    dto: ClosePosShift,
  ): Promise<PosShiftView> {
    if (dto.denominations) {
      const counted = Object.entries(dto.denominations).reduce(
        (sum, [face, count]) => sum + Number(face) * count,
        0,
      );
      if (counted !== dto.cashActual) {
        throw apiException(
          HttpStatus.BAD_REQUEST,
          PosShiftErrorCode.POS_SHIFT_DENOMINATIONS_MISMATCH,
          'The counted notes do not add up to the cash entered',
          { field: 'denominations', counted },
        );
      }
    }
    const approverId = await this.approvals.approve(actor, cinemaId, dto);
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const shift = await this.lock(tx, shiftId);
      if (!shift || shift.cinema_id !== cinemaId) throw shiftNotFound();
      if (shift.status === PosShiftStatus.CLOSED) throw notOpen(shift.status);
      const summary = await this.summary(tx, shiftId, shift.opening_float);
      const diff = dto.cashActual - summary.cashSystem;
      const explanation = dto.explanation?.trim() || null;
      if (diff !== 0 && !explanation) {
        throw apiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          PosShiftErrorCode.POS_SHIFT_DIFF_NEEDS_EXPLANATION,
          'The counted cash differs from the system: explain the difference',
          { field: 'explanation', diff, cashSystem: summary.cashSystem },
        );
      }
      await tx.posShift.update({
        where: { id: shiftId },
        data: {
          status: PosShiftStatus.CLOSED,
          closedAt: now,
          closedById: approverId,
          cashSales: summary.cashSales,
          cardSales: summary.cardSales,
          cashRefunds: summary.cashRefunds,
          cashSystem: summary.cashSystem,
          cashActual: dto.cashActual,
          diff,
          explanation,
          denominations: dto.denominations ?? undefined,
        },
      });
      await writeAuditLog(
        tx,
        {
          action: AuditAction.POS_SHIFT_CLOSED,
          entityType: AuditEntity.POS_SHIFT,
          entityId: shiftId,
          actorId: actor.id,
          cinemaId,
          note: explanation ?? 'Khớp quỹ',
          before: { status: shift.status },
          after: {
            status: PosShiftStatus.CLOSED,
            ...summary,
            cashActual: dto.cashActual,
            diff,
            approverId,
          },
        },
        now,
      );
    });
    return this.get(cinemaId, shiftId);
  }

  // ─── Counters ───

  /** Every counter of the cinema by code, with who has a till open at it. */
  async counters(cinemaId: string): Promise<Counter[]> {
    const rows = await this.prisma.counter.findMany({
      where: { cinemaId },
      orderBy: { code: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        isActive: true,
        posShifts: {
          where: { status: { in: HOLDING } },
          select: { status: true, staff: { select: { fullName: true } } },
        },
      },
    });
    return rows.map(({ posShifts: [till], ...counter }) => ({
      ...counter,
      heldBy: till ? (till.staff.fullName ?? 'Nhân viên') : null,
      awaitingClose: till?.status === PosShiftStatus.CLOSE_REQUESTED,
    }));
  }

  async createCounter(cinemaId: string, dto: CreateCounterRequest): Promise<Counter[]> {
    try {
      await this.prisma.counter.create({ data: { cinemaId, code: dto.code, name: dto.name } });
    } catch (error) {
      if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) {
        throw apiException(
          HttpStatus.CONFLICT,
          PosShiftErrorCode.COUNTER_CODE_TAKEN,
          `Rạp đã có quầy mã ${dto.code}.`,
          { field: 'code' },
        );
      }
      throw error;
    }
    return this.counters(cinemaId);
  }

  /**
   * Renames, switches on or off. Switching off a counter held by a till not closed yet is refused:
   * under the counter's row lock, which opening a till there takes too.
   */
  async updateCounter(
    cinemaId: string,
    counterId: string,
    dto: UpdateCounterRequest,
  ): Promise<Counter[]> {
    await this.prisma.$transaction(async (tx) => {
      const [counter] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM counters WHERE id = ${counterId}::uuid AND cinema_id = ${cinemaId}::uuid
        FOR NO KEY UPDATE`;
      if (!counter) throw counterNotFound();
      if (dto.isActive === false && (await this.holderOf(tx, counterId))) {
        throw apiException(
          HttpStatus.CONFLICT,
          PosShiftErrorCode.COUNTER_IN_USE,
          'Quầy đang có ca chưa chốt. Chốt hoặc đóng hộ ca đó trước khi tắt quầy.',
        );
      }
      await tx.counter.update({
        where: { id: counterId },
        data: { name: dto.name, isActive: dto.isActive },
      });
    });
    return this.counters(cinemaId);
  }

  /**
   * Opening a till at `counterId`: it must be an active counter of the cinema no till holds (OPEN,
   * or handed over with its cash still to be counted). Locked FOR NO KEY UPDATE until the till is created, so two cashiers picking the same
   * counter (or a manager switching it off) take turns; the partial unique index is the backstop.
   */
  private async lockFreeCounter(tx: Tx, cinemaId: string, counterId: string): Promise<void> {
    const [counter] = await tx.$queryRaw<{ code: string; is_active: boolean }[]>`
      SELECT code, is_active FROM counters
      WHERE id = ${counterId}::uuid AND cinema_id = ${cinemaId}::uuid
      FOR NO KEY UPDATE`;
    if (!counter) throw counterNotFound();
    if (!counter.is_active) {
      throw apiException(
        HttpStatus.CONFLICT,
        PosShiftErrorCode.COUNTER_INACTIVE,
        `Quầy ${counter.code} đang tạm ngừng. Chọn quầy khác.`,
      );
    }
    const holder = await this.holderOf(tx, counterId);
    if (holder) {
      throw apiException(
        HttpStatus.CONFLICT,
        PosShiftErrorCode.COUNTER_BUSY,
        holder.awaitingClose
          ? `Quầy ${counter.code} đang chờ quản lý chốt ca của ${holder.heldBy}. Chọn quầy khác.`
          : `Quầy ${counter.code} đang có ${holder.heldBy} mở ca. Chọn quầy khác.`,
        holder,
      );
    }
  }

  /** The till holding the counter (OPEN or CLOSE_REQUESTED), if any. */
  private async holderOf(
    tx: Tx,
    counterId: string,
  ): Promise<{ heldBy: string; awaitingClose: boolean } | undefined> {
    const [row] = await tx.$queryRaw<{ full_name: string | null; status: string }[]>`
      SELECT u.full_name, ps.status::text AS status FROM pos_shifts ps
      JOIN users u ON u.id = ps.staff_id
      WHERE ps.counter_id = ${counterId}::uuid AND ps.status IN ('OPEN', 'CLOSE_REQUESTED')`;
    return row
      ? {
          heldBy: row.full_name ?? 'Nhân viên',
          awaitingClose: row.status === PosShiftStatus.CLOSE_REQUESTED,
        }
      : undefined;
  }

  // ─── Shared ───

  private async lock(tx: Tx, shiftId: string) {
    const [row] = await tx.$queryRaw<
      {
        id: string;
        cinema_id: string;
        staff_id: string;
        status: PosShiftStatus;
        opening_float: number;
      }[]
    >`
      SELECT id, cinema_id, staff_id, status::text AS status, opening_float FROM pos_shifts
      WHERE id = ${shiftId}::uuid FOR UPDATE`;
    return row;
  }

  /** Every counter movement recorded into the shift; computed live until it is closed. */
  private async summary(db: Db, shiftId: string, openingFloat: number): Promise<PosShiftSummary> {
    const [row] = await db.$queryRaw<
      {
        cash_sales: number;
        card_sales: number;
        cash_refunds: number;
        transactions: number;
        ticket_orders: number;
        ticket_revenue: number;
        concession_orders: number;
        concession_revenue: number;
        manager_discount: number;
        manager_discount_orders: number;
      }[]
    >`
      WITH moves AS (
        SELECT 'TICKET' AS kind, provider::text AS method, amount
        FROM payments WHERE pos_shift_id = ${shiftId}::uuid
        UNION ALL
        SELECT 'CONCESSION', method::text, total
        FROM concession_orders WHERE pos_shift_id = ${shiftId}::uuid
      )
      SELECT
        COALESCE((SELECT sum(amount) FROM moves WHERE method = 'CASH'), 0)::int AS cash_sales,
        COALESCE((SELECT sum(amount) FROM moves WHERE method <> 'CASH'), 0)::int AS card_sales,
        (SELECT count(*) FROM moves WHERE kind = 'TICKET')::int AS ticket_orders,
        COALESCE((SELECT sum(amount) FROM moves WHERE kind = 'TICKET'), 0)::int AS ticket_revenue,
        (SELECT count(*) FROM moves WHERE kind = 'CONCESSION')::int AS concession_orders,
        COALESCE((SELECT sum(amount) FROM moves WHERE kind = 'CONCESSION'), 0)::int
          AS concession_revenue,
        COALESCE((
          SELECT sum(b.manager_discount) FROM bookings b
          WHERE b.id IN (SELECT booking_id FROM payments WHERE pos_shift_id = ${shiftId}::uuid)
        ), 0)::int AS manager_discount,
        (SELECT count(*) FROM bookings b
          WHERE b.manager_discount > 0
            AND b.id IN (SELECT booking_id FROM payments WHERE pos_shift_id = ${shiftId}::uuid)
        )::int AS manager_discount_orders,
        COALESCE((
          SELECT sum(rr.amount) FROM refund_requests rr JOIN payments p ON p.id = rr.payment_id
          WHERE rr.pos_shift_id = ${shiftId}::uuid AND rr.status = 'APPROVED'
            AND p.provider = 'CASH'), 0)::int AS cash_refunds,
        ((SELECT count(*) FROM moves) + (
          SELECT count(*) FROM refund_requests WHERE pos_shift_id = ${shiftId}::uuid))::int
          AS transactions`;
    const cashSales = row?.cash_sales ?? 0;
    const cashRefunds = row?.cash_refunds ?? 0;
    return {
      cashSales,
      cardSales: row?.card_sales ?? 0,
      cashRefunds,
      cashSystem: openingFloat + cashSales - cashRefunds,
      transactions: row?.transactions ?? 0,
      ticketOrders: row?.ticket_orders ?? 0,
      ticketRevenue: row?.ticket_revenue ?? 0,
      concessionOrders: row?.concession_orders ?? 0,
      concessionRevenue: row?.concession_revenue ?? 0,
      managerDiscount: row?.manager_discount ?? 0,
      managerDiscountOrders: row?.manager_discount_orders ?? 0,
    };
  }

  /** The newest sales of a shift, tickets with their room. */
  private async recent(shiftId: string): Promise<PosShiftSale[]> {
    const rows = await this.prisma.$queryRaw<
      {
        kind: PosShiftSale['kind'];
        code: string;
        at: Date;
        room_name: string | null;
        amount: number;
        method: PosShiftSale['method'];
        manager_discount: number;
      }[]
    >`
      SELECT 'TICKET' AS kind, b.code, p.created_at AS at, r.name AS room_name, p.amount,
             p.provider::text AS method, b.manager_discount
      FROM payments p
      JOIN bookings b ON b.id = p.booking_id
      JOIN showtimes s ON s.id = b.showtime_id
      JOIN rooms r ON r.id = s.room_id
      WHERE p.pos_shift_id = ${shiftId}::uuid
      UNION ALL
      SELECT 'CONCESSION', code, created_at, NULL, total, method::text, 0
      FROM concession_orders WHERE pos_shift_id = ${shiftId}::uuid
      ORDER BY at DESC
      LIMIT ${POS_SHIFT_RECENT_LIMIT}`;
    return rows.map((row) => ({
      kind: row.kind,
      code: row.code,
      at: row.at.toISOString(),
      roomName: row.room_name,
      amount: row.amount,
      method: row.method,
      managerDiscount: row.manager_discount,
    }));
  }

  private async view(db: Db, row: ShiftRow): Promise<PosShiftView> {
    const summary: PosShiftSummary =
      row.status === PosShiftStatus.CLOSED
        ? {
            cashSales: row.cashSales ?? 0,
            cardSales: row.cardSales ?? 0,
            cashRefunds: row.cashRefunds ?? 0,
            ...countsOf(await this.summary(db, row.id, row.openingFloat)),
            cashSystem: row.cashSystem ?? 0,
          }
        : await this.summary(db, row.id, row.openingFloat);
    const end = row.shiftAssignment
      ? await shiftEndOf(db, {
          ...row.shiftAssignment,
          userId: row.staffId,
          cinemaId: row.cinemaId,
        })
      : null;
    return {
      id: row.id,
      cinemaId: row.cinemaId,
      staff: { id: row.staff.id, fullName: row.staff.fullName },
      status: row.status,
      openingFloat: row.openingFloat,
      openedAt: row.openedAt.toISOString(),
      closeRequestedAt: row.closeRequestedAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      closedByName: row.closedBy?.fullName ?? null,
      summary,
      cashActual: row.cashActual,
      diff: row.diff,
      explanation: row.explanation,
      cinemaName: row.cinema.name,
      counter: row.counter,
      assignment: row.shiftAssignment ? assignmentView(row.shiftAssignment) : null,
      shiftEnd: end && { id: end.id, endAt: end.endAt.toISOString() },
      sellUntil: end
        ? new Date(end.endAt.getTime() + row.cinema.overtimeGraceMinutes * 60_000).toISOString()
        : null,
      handover:
        row.handoverCash === null
          ? null
          : {
              countedCash: row.handoverCash,
              expectedCash: row.handoverExpected ?? 0,
              variance: row.handoverVariance ?? 0,
              note: row.handoverNote,
            },
      recent: [],
    };
  }

  /** A seller opens a till only at a cinema where they have rooms (ADMIN: anywhere). */
  private async assertWorksAt(actor: ScopedActor, cinemaId: string): Promise<void> {
    const rooms = await roomsInScope(this.prisma, actor);
    if (rooms === 'ALL') return;
    if ((await this.prisma.room.count({ where: { id: { in: rooms }, cinemaId } })) === 0) {
      throw apiException(
        HttpStatus.FORBIDDEN,
        AdminUserErrorCode.ROOM_OUT_OF_SCOPE,
        'None of your rooms is in this cinema',
      );
    }
  }
}
