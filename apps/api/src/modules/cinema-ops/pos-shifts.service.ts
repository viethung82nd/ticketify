import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AdminUserErrorCode,
  type ClosePosShift,
  type OpenPosShift,
  PosShiftErrorCode,
  PosShiftStatus,
  type PosShiftSummary,
  type PosShiftView,
} from '@ticketify/shared';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { apiException } from '../../common/errors/api-error';
import { roomsInScope, type ScopedActor } from '../../common/room-scope';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { isPrismaError, PrismaErrorCode } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ManagerApprovalService } from './manager-approval.service';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

const SHIFT_INCLUDE = {
  staff: { select: { id: true, fullName: true } },
  closedBy: { select: { fullName: true } },
} as const;
type ShiftRow = Prisma.PosShiftGetPayload<{ include: typeof SHIFT_INCLUDE }>;

const shiftNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, PosShiftErrorCode.POS_SHIFT_NOT_FOUND, 'Shift not found');
const notOpen = (status: string) =>
  apiException(
    HttpStatus.CONFLICT,
    PosShiftErrorCode.POS_SHIFT_NOT_OPEN,
    `This shift is ${status}`,
    { status },
  );

/**
 * UC-M08: counter shifts (MC-15). Staff open one (or get one at their first sale), ask for it
 * to be closed; the cinema's manager counts the till and closes it. Closing locks the shift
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

  async mine(actor: ScopedActor): Promise<PosShiftView[]> {
    const rows = await this.prisma.posShift.findMany({
      where: { staffId: actor.id, status: { not: PosShiftStatus.CLOSED } },
      include: SHIFT_INCLUDE,
      orderBy: { openedAt: 'desc' },
    });
    return Promise.all(rows.map((row) => this.view(this.prisma, row)));
  }

  async open(actor: ScopedActor, dto: OpenPosShift): Promise<PosShiftView> {
    await this.assertWorksAt(actor, dto.cinemaId);
    try {
      const row = await this.prisma.posShift.create({
        data: {
          cinemaId: dto.cinemaId,
          staffId: actor.id,
          openingFloat: dto.openingFloat,
          openedAt: this.clock.now(),
        },
        include: SHIFT_INCLUDE,
      });
      return this.view(this.prisma, row);
    } catch (error) {
      if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) {
        throw apiException(
          HttpStatus.CONFLICT,
          PosShiftErrorCode.POS_SHIFT_ALREADY_OPEN,
          'You already have an open shift at this cinema',
        );
      }
      throw error;
    }
  }

  /** The staff member hands the till over: nothing new goes into this shift. */
  async requestClose(actor: ScopedActor, shiftId: string): Promise<PosShiftView> {
    const now = this.clock.now();
    const row = await this.prisma.$transaction(async (tx) => {
      const shift = await this.lock(tx, shiftId);
      if (!shift || shift.staff_id !== actor.id) throw shiftNotFound();
      if (shift.status !== PosShiftStatus.OPEN) throw notOpen(shift.status);
      return tx.posShift.update({
        where: { id: shiftId },
        data: { status: PosShiftStatus.CLOSE_REQUESTED, closeRequestedAt: now },
        include: SHIFT_INCLUDE,
      });
    });
    return this.view(this.prisma, row);
  }

  // ─── Manager ───

  async list(cinemaId: string, status?: PosShiftStatus): Promise<PosShiftView[]> {
    const rows = await this.prisma.posShift.findMany({
      where: { cinemaId, ...(status ? { status } : {}) },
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
      { cash_sales: number; card_sales: number; cash_refunds: number; transactions: number }[]
    >`
      WITH moves AS (
        SELECT provider::text AS method, amount FROM payments WHERE pos_shift_id = ${shiftId}::uuid
        UNION ALL
        SELECT method::text, total FROM concession_orders WHERE pos_shift_id = ${shiftId}::uuid
      )
      SELECT
        COALESCE((SELECT sum(amount) FROM moves WHERE method = 'CASH'), 0)::int AS cash_sales,
        COALESCE((SELECT sum(amount) FROM moves WHERE method <> 'CASH'), 0)::int AS card_sales,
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
    };
  }

  private async view(db: Db, row: ShiftRow): Promise<PosShiftView> {
    const summary: PosShiftSummary =
      row.status === PosShiftStatus.CLOSED
        ? {
            cashSales: row.cashSales ?? 0,
            cardSales: row.cardSales ?? 0,
            cashRefunds: row.cashRefunds ?? 0,
            cashSystem: row.cashSystem ?? 0,
            transactions: (await this.summary(db, row.id, row.openingFloat)).transactions,
          }
        : await this.summary(db, row.id, row.openingFloat);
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
