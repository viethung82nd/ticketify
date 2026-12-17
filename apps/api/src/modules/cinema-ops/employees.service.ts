import { HttpStatus, Injectable } from '@nestjs/common';
import {
  addDays,
  AdminUserErrorCode,
  AuthErrorCode,
  type CinemaEmployee,
  cinemaDateOf,
  CinemaOpsErrorCode,
  cinemaTimeOf,
  MANAGEABLE_STAFF_ROLES,
  PosShiftStatus,
  Role,
  ShiftAssignmentStatus,
  type ShiftChange,
  ShiftChangeError,
  type ShiftChangeIssue,
  type ShiftTemplate,
  shiftWindowOf,
  type StaffShiftEntry,
  type TimeWindow,
  type WeekShifts,
  windowsOverlap,
} from '@ticketify/shared';
import { apiException, validationFailed } from '../../common/errors/api-error';
import { formatIsoDate, parseIsoDate } from '../../common/calendar-date';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { isPrismaError, PrismaErrorCode } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { PasswordHasher } from '../auth/password/password-hasher';
import { PricingService } from '../pricing/pricing.service';
import { releaseRosterOnLock } from './pos-shift-link';
import type {
  CreateEmployeeDto,
  LockEmployeeDto,
  SaveWeekShiftsDto,
  UpdateEmployeeDto,
} from './dto/staff.dto';

type Tx = Prisma.TransactionClient;

const staffNotFound = () =>
  apiException(
    HttpStatus.NOT_FOUND,
    CinemaOpsErrorCode.STAFF_NOT_FOUND,
    'No employee with this id at this cinema',
  );
const roleNotAllowed = () =>
  apiException(
    HttpStatus.FORBIDDEN,
    CinemaOpsErrorCode.ROLE_NOT_ALLOWED,
    'A cinema manager can only give the roles POS_STAFF and TICKET_CHECKER',
  );

const manageable = (role: Role): boolean =>
  (MANAGEABLE_STAFF_ROLES as readonly Role[]).includes(role);

const MEMBER = {
  assignedAt: true,
  user: {
    select: {
      id: true,
      email: true,
      fullName: true,
      phone: true,
      role: true,
      lockedAt: true,
      lockedReason: true,
      roomScopes: { select: { room: { select: { id: true, name: true } } } },
    },
  },
} as const;

const byName = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });

type MemberRow = Prisma.CinemaStaffGetPayload<{ select: typeof MEMBER }>;

const toView = (row: MemberRow): CinemaEmployee => ({
  id: row.user.id,
  email: row.user.email,
  fullName: row.user.fullName,
  phone: row.user.phone,
  role: row.user.role,
  lockedAt: row.user.lockedAt?.toISOString() ?? null,
  lockedReason: row.user.lockedReason,
  rooms: row.user.roomScopes
    .map((scope) => scope.room)
    .sort((a, b) => byName.compare(a.name, b.name)),
  assignedAt: row.assignedAt.toISOString(),
});

const ENTRY = {
  id: true,
  userId: true,
  date: true,
  shiftId: true,
  status: true,
  startAt: true,
  endAt: true,
  member: { select: { user: { select: { fullName: true } } } },
  posShifts: { select: { status: true } },
} as const;

type EntryRow = Prisma.StaffShiftGetPayload<{ select: typeof ENTRY }>;

const entryView = (row: EntryRow): StaffShiftEntry => ({
  id: row.id,
  userId: row.userId,
  fullName: row.member.user.fullName,
  date: formatIsoDate(row.date),
  shiftId: row.shiftId,
  status: row.status,
  startAt: row.startAt.toISOString(),
  endAt: row.endAt.toISOString(),
  till:
    row.posShifts.length === 0
      ? null
      : row.posShifts.some((till) => till.status === PosShiftStatus.OPEN)
        ? 'OPEN'
        : 'DONE',
});

/** `HH:mm` of a TIME column (Prisma reads it as that time on 1970-01-01 UTC). */
const hhmm = (time: Date): string => time.toISOString().slice(11, 16);

type TemplateRow = Prisma.ShiftTemplateGetPayload<object>;

const templateView = (row: TemplateRow): ShiftTemplate => ({
  id: row.id,
  name: row.name,
  startTime: hhmm(row.startTime),
  endTime: hhmm(row.endTime),
  isActive: row.isActive,
  minCounterStaff: row.minCounterStaff,
});

/** An ACTIVE assignment as the roster save reads it (locked). */
interface ActiveRow {
  id: string;
  user_id: string;
  date: string;
  shift_id: string;
  start_at: Date;
  end_at: Date;
  in_use: boolean;
}

const keyOf = (change: ShiftChange): string => `${change.userId}|${change.date}|${change.shiftId}`;

/** `15/12` for the manager's messages. */
const dayLabel = (date: string): string => `${date.slice(8)}/${date.slice(5, 7)}`;

/** How long a shift lasts, in hours (Tối 18:00–01:00: 7). */
const hoursIn = (w: TimeWindow): number => (w.endAt.getTime() - w.startAt.getTime()) / 3_600_000;

/** `18:00–01:00 hôm sau` for the manager's messages. */
const hoursOf = (w: TimeWindow, zone: string): string =>
  `${cinemaTimeOf(w.startAt, zone)}–${cinemaTimeOf(w.endAt, zone)}` +
  (cinemaDateOf(w.endAt, zone) === cinemaDateOf(w.startAt, zone) ? '' : ' hôm sau');

/**
 * UC-M10: the employees of one cinema and their weekly shifts. Every method takes the cinema from
 * the path (CinemaAccessGuard); an employee of another cinema is 404 like a missing one. A manager
 * can only create, change, suspend and plan POS_STAFF and TICKET_CHECKER of their own cinema; the
 * one-cinema-per-employee rule is the `cinema_staff` primary key.
 */
@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly hasher: PasswordHasher,
    private readonly pricing: PricingService,
  ) {}

  async list(cinemaId: string): Promise<CinemaEmployee[]> {
    const rows = await this.prisma.cinemaStaff.findMany({
      where: { cinemaId },
      select: MEMBER,
      orderBy: { user: { fullName: 'asc' } },
    });
    return rows.map(toView);
  }

  async create(actorId: string, cinemaId: string, dto: CreateEmployeeDto): Promise<CinemaEmployee> {
    if (!manageable(dto.role)) throw roleNotAllowed();
    const passwordHash = await this.hasher.hash(dto.password);
    const now = this.clock.now();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: dto.email,
            passwordHash,
            fullName: dto.fullName,
            phone: dto.phone ?? null,
            role: dto.role,
          },
          select: { id: true },
        });
        const member = await tx.cinemaStaff.create({
          data: { userId: user.id, cinemaId, assignedById: actorId, assignedAt: now },
          select: MEMBER,
        });
        await writeAuditLog(
          tx,
          {
            action: AuditAction.STAFF_CREATED,
            entityType: AuditEntity.USER,
            entityId: user.id,
            actorId,
            cinemaId,
            note: `${dto.role} ${dto.email}`,
            before: {},
            after: { role: dto.role, email: dto.email, cinemaId },
          },
          now,
        );
        return toView(member);
      });
    } catch (error) {
      if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) {
        throw apiException(HttpStatus.CONFLICT, AuthErrorCode.EMAIL_TAKEN, 'Email is already used');
      }
      throw error;
    }
  }

  async update(
    actorId: string,
    cinemaId: string,
    userId: string,
    dto: UpdateEmployeeDto,
  ): Promise<CinemaEmployee> {
    if (dto.role !== undefined && !manageable(dto.role)) throw roleNotAllowed();
    return this.prisma.$transaction(async (tx) => {
      const before = await this.lockMember(tx, cinemaId, userId);
      const data = {
        ...(dto.role !== undefined ? { role: dto.role } : {}),
        ...(dto.fullName !== undefined ? { fullName: dto.fullName } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
      };
      if (Object.keys(data).length > 0) {
        await tx.user.update({ where: { id: userId }, data });
        // A counter seller works at the whole cinema (S14): room picks mean nothing to them.
        if (dto.role === Role.POS_STAFF) await tx.staffRoomScope.deleteMany({ where: { userId } });
        await writeAuditLog(
          tx,
          {
            action:
              dto.role !== undefined && dto.role !== before.user.role
                ? AuditAction.USER_ROLE_CHANGED
                : AuditAction.STAFF_UPDATED,
            entityType: AuditEntity.USER,
            entityId: userId,
            actorId,
            cinemaId,
            note: 'employee updated',
            before: {
              role: before.user.role,
              fullName: before.user.fullName,
              phone: before.user.phone,
            },
            after: data,
          },
          this.clock.now(),
        );
      }
      return toView(await tx.cinemaStaff.findUniqueOrThrow({ where: { userId }, select: MEMBER }));
    });
  }

  /**
   * The rooms a TICKET_CHECKER works in, all of this cinema (MC-58): picked rooms narrow them to
   * those, none picked = every room of the cinema. Only the cinema's manager decides this (owner,
   * 12/12). A POS_STAFF works at the whole cinema (S14): 422 NOT_SCOPED_ROLE.
   */
  async setRooms(
    actorId: string,
    cinemaId: string,
    userId: string,
    roomIds: string[],
  ): Promise<CinemaEmployee> {
    const unique = [...new Set(roomIds)];
    return this.prisma.$transaction(async (tx) => {
      const before = await this.lockMember(tx, cinemaId, userId);
      if (before.user.role !== Role.TICKET_CHECKER) {
        throw apiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          AdminUserErrorCode.NOT_SCOPED_ROLE,
          'Only a ticket checker works in picked rooms; the counter serves the whole cinema',
        );
      }
      const rooms = await tx.room.findMany({
        where: { id: { in: unique }, cinemaId },
        select: { id: true },
      });
      const known = new Set(rooms.map((room) => room.id));
      const missing = unique.filter((roomId) => !known.has(roomId));
      if (missing.length > 0) {
        throw apiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          AdminUserErrorCode.INVALID_ROOMS,
          'Some rooms do not exist or are not in this cinema',
          { roomIds: missing },
        );
      }
      const now = this.clock.now();
      await tx.staffRoomScope.deleteMany({ where: { userId } });
      if (unique.length > 0) {
        await tx.staffRoomScope.createMany({
          data: unique.map((roomId) => ({ userId, roomId, createdAt: now })),
        });
      }
      await writeAuditLog(
        tx,
        {
          action: AuditAction.USER_ROOMS_SET,
          entityType: AuditEntity.USER,
          entityId: userId,
          actorId,
          cinemaId,
          note: `${unique.length} room(s)`,
          before: { roomIds: before.user.roomScopes.map((scope) => scope.room.id).sort() },
          after: { roomIds: [...unique].sort() },
        },
        now,
      );
      return toView(await tx.cinemaStaff.findUniqueOrThrow({ where: { userId }, select: MEMBER }));
    });
  }

  /**
   * Suspends at once: refresh tokens revoked, access tokens refused by StaffSessionGuard (MC-4).
   * Their assignments not over yet are cancelled; a till still OPEN refuses it (releaseRosterOnLock).
   */
  async lock(
    actorId: string,
    cinemaId: string,
    userId: string,
    dto: LockEmployeeDto,
  ): Promise<CinemaEmployee> {
    return this.prisma.$transaction(async (tx) => {
      const member = await this.lockMember(tx, cinemaId, userId);
      if (!member.user.lockedAt) {
        const now = this.clock.now();
        const shiftsCancelled = await releaseRosterOnLock(tx, userId, actorId, now);
        await tx.user.update({
          where: { id: userId },
          data: { lockedAt: now, lockedReason: dto.reason },
        });
        await tx.refreshToken.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now },
        });
        await writeAuditLog(
          tx,
          {
            action: AuditAction.USER_LOCKED,
            entityType: AuditEntity.USER,
            entityId: userId,
            actorId,
            cinemaId,
            note: dto.reason,
            before: { lockedAt: null },
            after: { lockedAt: now.toISOString(), lockedReason: dto.reason, shiftsCancelled },
          },
          now,
        );
      }
      return toView(await tx.cinemaStaff.findUniqueOrThrow({ where: { userId }, select: MEMBER }));
    });
  }

  async unlock(actorId: string, cinemaId: string, userId: string): Promise<CinemaEmployee> {
    return this.prisma.$transaction(async (tx) => {
      const member = await this.lockMember(tx, cinemaId, userId);
      if (member.user.lockedAt) {
        await tx.user.update({
          where: { id: userId },
          data: { lockedAt: null, lockedReason: null },
        });
        await writeAuditLog(
          tx,
          {
            action: AuditAction.USER_UNLOCKED,
            entityType: AuditEntity.USER,
            entityId: userId,
            actorId,
            cinemaId,
            note: 'unlocked',
            before: {
              lockedAt: member.user.lockedAt.toISOString(),
              lockedReason: member.user.lockedReason,
            },
            after: { lockedAt: null },
          },
          this.clock.now(),
        );
      }
      return toView(await tx.cinemaStaff.findUniqueOrThrow({ where: { userId }, select: MEMBER }));
    });
  }

  // ─── Shifts ───

  async weekShifts(cinemaId: string, weekStart?: string): Promise<WeekShifts> {
    const start = weekStart ?? this.thisMonday();
    this.assertMonday(start);
    const templates = await this.prisma.shiftTemplate.findMany({
      where: { cinemaId },
      orderBy: [{ startTime: 'asc' }, { name: 'asc' }],
    });
    const rows = await this.prisma.staffShift.findMany({
      where: {
        cinemaId,
        status: ShiftAssignmentStatus.ACTIVE,
        date: { gte: parseIsoDate(start), lte: parseIsoDate(addDays(start, 6)) },
      },
      select: ENTRY,
      orderBy: { startAt: 'asc' },
    });
    const used = new Set(rows.map((row) => row.shiftId));
    const { maxDailyShiftHours } = await this.prisma.cinema.findUniqueOrThrow({
      where: { id: cinemaId },
      select: { maxDailyShiftHours: true },
    });
    return {
      weekStart: start,
      now: this.clock.now().toISOString(),
      maxDailyShiftHours,
      shifts: templates.filter((t) => t.isActive || used.has(t.id)).map(templateView),
      entries: rows.map(entryView),
    };
  }

  /**
   * Applies what the manager changed in one week, all or nothing: `add` creates ACTIVE assignments
   * (an identical ACTIVE one is kept), `cancel` marks them CANCELLED; no row is ever deleted. Each
   * refused change is one ShiftChangeIssue (422 INVALID_SHIFTS): a day outside the week, someone
   * who is not an unlocked POS_STAFF / TICKET_CHECKER of this cinema, an unknown or inactive
   * template, a shift already started (server time), two shifts of one employee at the same time
   * (across midnight and the days around the week too), cancelling an assignment a till came from,
   * a day of one employee adding up to more than the cinema's max_daily_shift_hours.
   */
  async saveWeekShifts(
    actorId: string,
    cinemaId: string,
    dto: SaveWeekShiftsDto,
  ): Promise<WeekShifts> {
    this.assertMonday(dto.weekStart);
    const add = [...new Map(dto.add.map((c) => [keyOf(c), c])).values()];
    const cancel = [...new Map(dto.cancel.map((c) => [keyOf(c), c])).values()];
    const cancelKeys = new Set(cancel.map(keyOf));
    if (add.some((c) => cancelKeys.has(keyOf(c)))) {
      throw validationFailed([
        { field: 'add', messages: ['A shift cannot be added and cancelled in one save'] },
      ]);
    }
    const zone = this.pricing.timeZone;
    const last = addDays(dto.weekStart, 6);
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      // Serialises two saves of the same cinema: the rows read below stay as read until commit.
      const [cinema] = await tx.$queryRaw<{ max_daily_shift_hours: number }[]>`
        SELECT max_daily_shift_hours FROM cinemas WHERE id = ${cinemaId}::uuid FOR NO KEY UPDATE`;
      const maxHours = cinema?.max_daily_shift_hours ?? 0;
      const userIds = [...new Set([...add, ...cancel].map((c) => c.userId))];
      const templates = new Map(
        (await tx.shiftTemplate.findMany({ where: { cinemaId } })).map((t) => [t.id, t]),
      );
      const members = new Map(
        (
          await tx.cinemaStaff.findMany({
            where: { cinemaId, userId: { in: userIds } },
            select: {
              userId: true,
              user: { select: { fullName: true, role: true, lockedAt: true } },
            },
          })
        ).map((m) => [m.userId, m.user]),
      );
      // Their ACTIVE assignments from the day before the week to the day after it: what the
      // changes cancel or may overlap. FOR UPDATE: a till cannot open from one being cancelled.
      const existing = await tx.$queryRaw<ActiveRow[]>`
        SELECT s.id, s.user_id, s.date::text AS date, s.shift_id, s.start_at, s.end_at,
          EXISTS (SELECT 1 FROM pos_shifts p WHERE p.shift_assignment_id = s.id) AS in_use
        FROM staff_shifts s
        WHERE s.cinema_id = ${cinemaId}::uuid AND s.user_id = ANY(${userIds}::uuid[])
          AND s.status = 'ACTIVE'
          AND s.end_at > ${this.pricing.cinemaDayRange(addDays(dto.weekStart, -1)).from}
          AND s.start_at < ${this.pricing.cinemaDayRange(addDays(last, 2)).from}
        ORDER BY s.id
        FOR UPDATE OF s`;
      const byKey = new Map(
        existing.map((row) => [
          keyOf({ userId: row.user_id, date: row.date, shiftId: row.shift_id }),
          row,
        ]),
      );

      const issues: ShiftChangeIssue[] = [];
      const shiftName = (shiftId: string) => templates.get(shiftId)?.name ?? '(không rõ)';
      const label = (c: ShiftChange) =>
        `${members.get(c.userId)?.fullName ?? 'Nhân viên'}, ${dayLabel(c.date)}, ca ${shiftName(c.shiftId)}`;
      const refuse = (
        action: ShiftChangeIssue['action'],
        c: ShiftChange,
        reason: ShiftChangeError,
        message: string,
      ) =>
        issues.push({
          action,
          userId: c.userId,
          date: c.date,
          shiftId: c.shiftId,
          reason,
          message,
        });
      const outsideWeek = (c: ShiftChange) => c.date < dto.weekStart || c.date > last;

      const cancelled: string[] = [];
      for (const c of cancel) {
        const row = byKey.get(keyOf(c));
        if (outsideWeek(c)) {
          refuse(
            'cancel',
            c,
            ShiftChangeError.OUTSIDE_WEEK,
            `Ngày ${dayLabel(c.date)} không thuộc tuần đang xếp.`,
          );
        } else if (!row) {
          continue; // Not ACTIVE any more: nothing to cancel.
        } else if (row.in_use) {
          refuse(
            'cancel',
            c,
            ShiftChangeError.IN_USE,
            `${label(c)}: nhân viên đã mở ca thu ngân từ phân công này, không thể hủy.`,
          );
        } else if (row.start_at <= now) {
          refuse(
            'cancel',
            c,
            ShiftChangeError.STARTED,
            `${label(c)}: ca đã bắt đầu hoặc đã qua, không thể hủy.`,
          );
        } else {
          cancelled.push(row.id);
        }
      }

      type Planned = ShiftChange & TimeWindow;
      const kept: Planned[] = existing
        .filter((row) => !cancelled.includes(row.id))
        .map((row) => ({
          userId: row.user_id,
          date: row.date,
          shiftId: row.shift_id,
          startAt: row.start_at,
          endAt: row.end_at,
        }));
      const created: Planned[] = [];
      for (const c of add) {
        const member = members.get(c.userId);
        const template = templates.get(c.shiftId);
        if (outsideWeek(c)) {
          refuse(
            'add',
            c,
            ShiftChangeError.OUTSIDE_WEEK,
            `Ngày ${dayLabel(c.date)} không thuộc tuần đang xếp.`,
          );
        } else if (!member || member.lockedAt || !manageable(member.role)) {
          refuse(
            'add',
            c,
            ShiftChangeError.NOT_ASSIGNABLE,
            member?.lockedAt
              ? `${member.fullName} đang bị khóa tài khoản, không thể xếp ca.`
              : 'Người này không phải nhân viên đang làm việc tại rạp, không thể xếp ca.',
          );
        } else if (!template?.isActive) {
          refuse(
            'add',
            c,
            ShiftChangeError.SHIFT_UNAVAILABLE,
            `${member.fullName}, ${dayLabel(c.date)}: ca này không tồn tại hoặc đã ngừng sử dụng.`,
          );
        } else if (!byKey.has(keyOf(c))) {
          const window = shiftWindowOf(
            c.date,
            hhmm(template.startTime),
            hhmm(template.endTime),
            zone,
          );
          if (window.startAt <= now) {
            refuse(
              'add',
              c,
              ShiftChangeError.STARTED,
              `${label(c)}: ca đã bắt đầu hoặc đã qua, không thể xếp thêm.`,
            );
          } else {
            created.push({ ...c, ...window });
          }
        }
      }
      for (const item of created) {
        const clash = [...kept, ...created].find(
          (other) => other !== item && other.userId === item.userId && windowsOverlap(other, item),
        );
        if (clash) {
          refuse(
            'add',
            item,
            ShiftChangeError.OVERLAP,
            `${label(item)}: trùng giờ với ca ${shiftName(clash.shiftId)} (${hoursOf(clash, zone)}) ngày ${dayLabel(clash.date)}.`,
          );
        }
      }
      // Hours of each employee's day (work_date: a shift across midnight counts on the day it
      // starts), checked only on days this save adds to; one issue per employee and day.
      const dayHours = new Map<string, number>();
      for (const item of [...kept, ...created]) {
        const day = `${item.userId}|${item.date}`;
        dayHours.set(day, (dayHours.get(day) ?? 0) + hoursIn(item));
      }
      const overDays = new Set<string>();
      for (const item of created) {
        const day = `${item.userId}|${item.date}`;
        if (dayHours.get(day)! <= maxHours || overDays.has(day)) continue;
        overDays.add(day);
        refuse(
          'add',
          item,
          ShiftChangeError.DAILY_HOURS,
          `${members.get(item.userId)?.fullName ?? 'Nhân viên'} vượt quá ${maxHours} giờ làm trong ngày ${dayLabel(item.date)}.`,
        );
      }
      if (issues.length > 0) {
        throw apiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          CinemaOpsErrorCode.INVALID_SHIFTS,
          'Some roster changes are refused; nothing was saved',
          { errors: issues },
        );
      }

      if (cancelled.length > 0) {
        await tx.staffShift.updateMany({
          where: { id: { in: cancelled } },
          data: {
            status: ShiftAssignmentStatus.CANCELLED,
            cancelledById: actorId,
            cancelledAt: now,
          },
        });
      }
      if (created.length > 0) {
        await tx.staffShift.createMany({
          data: created.map((item) => ({
            cinemaId,
            userId: item.userId,
            date: parseIsoDate(item.date),
            shiftId: item.shiftId,
            startAt: item.startAt,
            endAt: item.endAt,
            createdById: actorId,
            createdAt: now,
          })),
        });
      }
      if (cancelled.length + created.length > 0) {
        await writeAuditLog(
          tx,
          {
            action: AuditAction.STAFF_SHIFTS_SET,
            entityType: AuditEntity.CINEMA,
            entityId: cinemaId,
            actorId,
            cinemaId,
            note: `week ${dto.weekStart}: +${created.length} −${cancelled.length}`,
            before: { cancelled },
            after: {
              added: created.map(({ userId, date, shiftId }) => ({ userId, date, shiftId })),
            },
          },
          now,
        );
      }
    });
    return this.weekShifts(cinemaId, dto.weekStart);
  }

  /**
   * UC-M08/M10: a started ACTIVE assignment ends later, so its till sells on (the overtime limit
   * follows end_at). Never earlier, never another employee, never over another ACTIVE assignment
   * of theirs; serialised with roster saves by the same cinema row lock. Audited.
   */
  async extendShift(
    actorId: string,
    cinemaId: string,
    assignmentId: string,
    endAtIso: string,
  ): Promise<StaffShiftEntry> {
    const endAt = new Date(endAtIso);
    const zone = this.pricing.timeZone;
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM cinemas WHERE id = ${cinemaId}::uuid FOR NO KEY UPDATE`;
      const [row] = await tx.$queryRaw<{ user_id: string; start_at: Date; end_at: Date }[]>`
        SELECT user_id, start_at, end_at FROM staff_shifts
        WHERE id = ${assignmentId}::uuid AND cinema_id = ${cinemaId}::uuid AND status = 'ACTIVE'
        FOR UPDATE`;
      if (!row) {
        throw apiException(
          HttpStatus.NOT_FOUND,
          CinemaOpsErrorCode.SHIFT_ASSIGNMENT_NOT_FOUND,
          'Không tìm thấy phân công đang hiệu lực này ở rạp.',
        );
      }
      const refuse = (message: string) =>
        apiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          CinemaOpsErrorCode.SHIFT_EXTENSION_REFUSED,
          message,
          { field: 'endAt' },
        );
      if (row.start_at > now) {
        throw refuse('Ca chưa bắt đầu: chỉ gia hạn được ca đang diễn ra.');
      }
      if (endAt <= row.end_at || endAt <= now) {
        throw refuse('Giờ kết thúc mới phải sau giờ kết thúc hiện tại và sau lúc này.');
      }
      const [clash] = await tx.$queryRaw<
        { name: string; date: string; start_at: Date; end_at: Date }[]
      >`
        SELECT t.name, s.date::text AS date, s.start_at, s.end_at
        FROM staff_shifts s JOIN shift_templates t ON t.id = s.shift_id
        WHERE s.user_id = ${row.user_id}::uuid AND s.id <> ${assignmentId}::uuid
          AND s.status = 'ACTIVE' AND s.start_at < ${endAt} AND s.end_at > ${row.start_at}
        ORDER BY s.start_at
        LIMIT 1`;
      if (clash) {
        throw refuse(
          `Trùng giờ với ca ${clash.name} (${hoursOf({ startAt: clash.start_at, endAt: clash.end_at }, zone)}) ` +
            `ngày ${dayLabel(clash.date)}.`,
        );
      }
      await tx.staffShift.update({ where: { id: assignmentId }, data: { endAt } });
      await writeAuditLog(
        tx,
        {
          action: AuditAction.STAFF_SHIFTS_SET,
          entityType: AuditEntity.CINEMA,
          entityId: cinemaId,
          actorId,
          cinemaId,
          note: `extend ${assignmentId}`,
          before: { endAt: row.end_at.toISOString() },
          after: { endAt: endAt.toISOString() },
        },
        now,
      );
    });
    return entryView(
      await this.prisma.staffShift.findUniqueOrThrow({
        where: { id: assignmentId },
        select: ENTRY,
      }),
    );
  }

  /** The signed-in employee's ACTIVE assignments from today for two weeks. */
  async myShifts(userId: string): Promise<StaffShiftEntry[]> {
    const today = this.pricing.cinemaDay(this.clock.now()).date;
    const rows = await this.prisma.staffShift.findMany({
      where: {
        userId,
        status: ShiftAssignmentStatus.ACTIVE,
        date: { gte: parseIsoDate(today), lte: parseIsoDate(addDays(today, 13)) },
      },
      select: ENTRY,
      orderBy: { startAt: 'asc' },
    });
    return rows.map(entryView);
  }

  // ─── Helpers ───

  /** Locks the user row of an employee of this cinema; 404 otherwise (another cinema included). */
  private async lockMember(tx: Tx, cinemaId: string, userId: string): Promise<MemberRow> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT u.id FROM users u JOIN cinema_staff cs ON cs.user_id = u.id
      WHERE u.id = ${userId}::uuid AND cs.cinema_id = ${cinemaId}::uuid
      FOR UPDATE OF u`;
    if (rows.length === 0) throw staffNotFound();
    const member = await tx.cinemaStaff.findUniqueOrThrow({ where: { userId }, select: MEMBER });
    // An admin may have promoted them since: a manager cannot touch a manager or an admin.
    if (!manageable(member.user.role)) throw roleNotAllowed();
    return member;
  }

  private thisMonday(): string {
    const day = this.pricing.cinemaDay(this.clock.now());
    return addDays(day.date, -((day.weekday + 6) % 7));
  }

  private assertMonday(date: string): void {
    if (parseIsoDate(date).getUTCDay() !== 1) {
      throw validationFailed([{ field: 'weekStart', messages: ['weekStart must be a Monday'] }]);
    }
  }
}
