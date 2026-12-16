import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AdminUserErrorCode,
  AuthErrorCode,
  type CinemaEmployee,
  CinemaOpsErrorCode,
  MANAGEABLE_STAFF_ROLES,
  Role,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { isPrismaError, PrismaErrorCode } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { PasswordHasher } from '../auth/password/password-hasher';
import type { CreateEmployeeDto, LockEmployeeDto, UpdateEmployeeDto } from './dto/staff.dto';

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

/**
 * UC-M10: the employees of one cinema. Every method takes the cinema from
 * the path (CinemaAccessGuard); an employee of another cinema is 404 like a missing one. A manager
 * can only create, change and suspend POS_STAFF and TICKET_CHECKER of their own cinema; the
 * one-cinema-per-employee rule is the `cinema_staff` primary key.
 */
@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly hasher: PasswordHasher,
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

  /** Suspends at once: refresh tokens revoked, access tokens refused by StaffSessionGuard (MC-4). */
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
            after: { lockedAt: now.toISOString(), lockedReason: dto.reason },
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
}
