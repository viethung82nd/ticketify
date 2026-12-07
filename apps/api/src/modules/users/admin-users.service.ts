import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ADMIN_USER_LIMITS,
  type AdminUser,
  AdminUserErrorCode,
  CinemaErrorCode,
  type Page,
  Role,
  SCOPED_ROLES,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import type { AdminUsersQueryDto } from './dto/admin-users.dto';

type Tx = Prisma.TransactionClient;

const userNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, AdminUserErrorCode.USER_NOT_FOUND, 'User not found');
const cannotChangeSelf = () =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    AdminUserErrorCode.CANNOT_CHANGE_SELF,
    'You cannot lock yourself or change your own role',
  );
const lastAdmin = () =>
  apiException(
    HttpStatus.CONFLICT,
    AdminUserErrorCode.LAST_ADMIN,
    'This would leave no active administrator',
  );

const WITH_ROOMS = {
  roomScopes: { include: { room: { select: { id: true, name: true } } } },
} as const;
type UserWithRooms = Prisma.UserGetPayload<{ include: typeof WITH_ROOMS }>;

const byName = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });

const toView = (user: UserWithRooms): AdminUser => ({
  id: user.id,
  email: user.email,
  fullName: user.fullName,
  phone: user.phone,
  role: user.role,
  lockedAt: user.lockedAt?.toISOString() ?? null,
  lockedReason: user.lockedReason,
  rooms: user.roomScopes.map((scope) => scope.room).sort((a, b) => byName.compare(a.name, b.name)),
  createdAt: user.createdAt.toISOString(),
});

/**
 * Users and permissions (UC-A08). Every change is logged in `audit_logs` in its own transaction.
 * Changes that could remove the last active ADMIN take one advisory lock, so two admins demoting
 * or locking each other at the same moment cannot both succeed.
 */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async list(query: AdminUsersQueryDto): Promise<Page<AdminUser>> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? ADMIN_USER_LIMITS.pageSizeDefault;
    const q = query.q;
    const where: Prisma.UserWhereInput = {
      role: query.role,
      ...(q
        ? {
            OR: [
              { email: { contains: q, mode: 'insensitive' } },
              { fullName: { contains: q, mode: 'insensitive' } },
              { phone: { contains: q } },
            ],
          }
        : {}),
    };
    const [total, users] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        include: WITH_ROOMS,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: users.map(toView), total, page, pageSize };
  }

  async setRole(actorId: string, id: string, role: Role): Promise<AdminUser> {
    if (actorId === id) throw cannotChangeSelf();
    return this.prisma.$transaction(async (tx) => {
      const user = await this.lockUser(tx, id);
      if (user.role === role) return toView(await this.read(tx, id));
      if (user.role === Role.ADMIN) await this.assertOtherAdmin(tx, id);
      // Only a CINEMA_MANAGER may manage a cinema: unassign them first (docs/MULTI_CINEMA.md).
      // The assignment side locks this user row too (CinemasService.assignManager).
      const managed = await tx.cinemaManager.count({ where: { userId: id, unassignedAt: null } });
      if (managed > 0) {
        throw apiException(
          HttpStatus.CONFLICT,
          CinemaErrorCode.USER_MANAGES_CINEMA,
          'This user manages a cinema; assign another manager there first',
          { cinemaCount: managed },
        );
      }
      await tx.user.update({ where: { id }, data: { role } });
      // A role without a scope keeps none: the rooms only mean something to scoped roles.
      if (!SCOPED_ROLES.includes(role))
        await tx.staffRoomScope.deleteMany({ where: { userId: id } });
      await writeAuditLog(
        tx,
        {
          action: AuditAction.USER_ROLE_CHANGED,
          entityType: AuditEntity.USER,
          entityId: id,
          actorId,
          note: `role ${user.role} → ${role}`,
          before: { role: user.role },
          after: { role },
        },
        this.clock.now(),
      );
      return toView(await this.read(tx, id));
    });
  }

  async setRooms(actorId: string, id: string, roomIds: string[]): Promise<AdminUser> {
    const unique = [...new Set(roomIds)];
    return this.prisma.$transaction(async (tx) => {
      const user = await this.lockUser(tx, id);
      if (!SCOPED_ROLES.includes(user.role)) {
        throw apiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          AdminUserErrorCode.NOT_SCOPED_ROLE,
          'Only POS_STAFF and TICKET_CHECKER have a room scope; a manager is scoped by cinema',
        );
      }
      const rooms = await tx.room.findMany({ where: { id: { in: unique } }, select: { id: true } });
      const known = new Set(rooms.map((room) => room.id));
      const missing = unique.filter((roomId) => !known.has(roomId));
      if (missing.length > 0) {
        throw apiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          AdminUserErrorCode.INVALID_ROOMS,
          'Some rooms do not exist',
          { roomIds: missing },
        );
      }
      const before = await tx.staffRoomScope.findMany({
        where: { userId: id },
        select: { roomId: true },
      });
      const now = this.clock.now();
      await tx.staffRoomScope.deleteMany({ where: { userId: id } });
      if (unique.length > 0) {
        await tx.staffRoomScope.createMany({
          data: unique.map((roomId) => ({ userId: id, roomId, createdAt: now })),
        });
      }
      await writeAuditLog(
        tx,
        {
          action: AuditAction.USER_ROOMS_SET,
          entityType: AuditEntity.USER,
          entityId: id,
          actorId,
          note: `${unique.length} room(s)`,
          before: { roomIds: before.map((scope) => scope.roomId).sort() },
          after: { roomIds: [...unique].sort() },
        },
        now,
      );
      return toView(await this.read(tx, id));
    });
  }

  /** Locks the account and revokes every refresh token; its access tokens lapse within 15 min. */
  async lock(actorId: string, id: string, reason: string): Promise<AdminUser> {
    if (actorId === id) throw cannotChangeSelf();
    return this.prisma.$transaction(async (tx) => {
      const user = await this.lockUser(tx, id);
      if (user.lockedAt) return toView(await this.read(tx, id));
      if (user.role === Role.ADMIN) await this.assertOtherAdmin(tx, id);
      const now = this.clock.now();
      await tx.user.update({ where: { id }, data: { lockedAt: now, lockedReason: reason } });
      await tx.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: now },
      });
      await writeAuditLog(
        tx,
        {
          action: AuditAction.USER_LOCKED,
          entityType: AuditEntity.USER,
          entityId: id,
          actorId,
          note: reason,
          before: { lockedAt: null },
          after: { lockedAt: now.toISOString(), lockedReason: reason },
        },
        now,
      );
      return toView(await this.read(tx, id));
    });
  }

  async unlock(actorId: string, id: string): Promise<AdminUser> {
    return this.prisma.$transaction(async (tx) => {
      const user = await this.lockUser(tx, id);
      if (!user.lockedAt) return toView(await this.read(tx, id));
      await tx.user.update({ where: { id }, data: { lockedAt: null, lockedReason: null } });
      await writeAuditLog(
        tx,
        {
          action: AuditAction.USER_UNLOCKED,
          entityType: AuditEntity.USER,
          entityId: id,
          actorId,
          note: 'unlocked',
          before: { lockedAt: user.lockedAt.toISOString(), lockedReason: user.lockedReason },
          after: { lockedAt: null },
        },
        this.clock.now(),
      );
      return toView(await this.read(tx, id));
    });
  }

  // ─── Helpers ───

  /** Serializes admin changes (advisory lock), then locks the user row. */
  private async lockUser(tx: Tx, id: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('admin-users'))`;
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`;
    if (rows.length === 0) throw userNotFound();
    return tx.user.findUniqueOrThrow({ where: { id } });
  }

  private async assertOtherAdmin(tx: Tx, exceptId: string): Promise<void> {
    const others = await tx.user.count({
      where: { role: Role.ADMIN, lockedAt: null, id: { not: exceptId } },
    });
    if (others === 0) throw lastAdmin();
  }

  private read(tx: Tx, id: string): Promise<UserWithRooms> {
    return tx.user.findUniqueOrThrow({ where: { id }, include: WITH_ROOMS });
  }
}
