import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ADMIN_USER_LIMITS,
  type AdminUser,
  AdminUserErrorCode,
  AdminUserStatus,
  AdminUserType,
  CinemaErrorCode,
  CinemaOpsErrorCode,
  INTERNAL_ROLES,
  MANAGEABLE_STAFF_ROLES,
  type Page,
  Role,
  SCOPED_ROLES,
} from '@ticketify/shared';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { apiException } from '../../common/errors/api-error';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { cinemaNotFound } from '../cinemas/cinemas.service';
import { releaseRosterOnLock } from '../cinema-ops/pos-shift-link';
import type { AdminUsersQueryDto } from './dto/admin-users.dto';

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, '$queryRaw'>;

const userNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, AdminUserErrorCode.USER_NOT_FOUND, 'User not found');
const cannotChangeSelf = () =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    AdminUserErrorCode.CANNOT_CHANGE_SELF,
    'You cannot lock yourself or change your own role',
  );
const outOfScope = () =>
  apiException(
    HttpStatus.FORBIDDEN,
    AdminUserErrorCode.USER_OUT_OF_SCOPE,
    'A cinema manager can only manage the employees of their own cinemas',
  );
const lastAdmin = () =>
  apiException(
    HttpStatus.CONFLICT,
    AdminUserErrorCode.LAST_ADMIN,
    'This would leave no active administrator',
  );

const NAMED = { select: { id: true, name: true } } as const;
const WITH_ROOMS = {
  roomScopes: { include: { room: NAMED } },
  cinemaStaff: { select: { cinema: NAMED } },
  cinemaAssignments: { where: { unassignedAt: null }, select: { cinema: NAMED } },
} as const;
type UserWithRooms = Prisma.UserGetPayload<{ include: typeof WITH_ROOMS }>;

const byName = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });

const manageable = (role: Role): boolean =>
  (MANAGEABLE_STAFF_ROLES as readonly Role[]).includes(role);

/** Users working in one of these cinemas: employees by `cinema_staff`, managers by assignment. */
const inCinemas = (cinemaIds: string[]): Prisma.UserWhereInput => ({
  OR: [
    { role: { in: [...SCOPED_ROLES] }, cinemaStaff: { cinemaId: { in: cinemaIds } } },
    {
      role: Role.CINEMA_MANAGER,
      cinemaAssignments: { some: { cinemaId: { in: cinemaIds }, unassignedAt: null } },
    },
  ],
});

const cinemasOf = (user: UserWithRooms) =>
  user.role === Role.CINEMA_MANAGER
    ? user.cinemaAssignments.map((row) => row.cinema)
    : SCOPED_ROLES.includes(user.role) && user.cinemaStaff
      ? [user.cinemaStaff.cinema]
      : [];

const toView = (user: UserWithRooms, ticketCount = 0): AdminUser => ({
  id: user.id,
  email: user.email,
  fullName: user.fullName,
  phone: user.phone,
  role: user.role,
  lockedAt: user.lockedAt?.toISOString() ?? null,
  lockedReason: user.lockedReason,
  rooms: user.roomScopes.map((scope) => scope.room).sort((a, b) => byName.compare(a.name, b.name)),
  cinemas: cinemasOf(user).sort((a, b) => byName.compare(a.name, b.name)),
  tier: user.tier,
  pointsBalance: user.pointsBalance,
  ticketCount,
  createdAt: user.createdAt.toISOString(),
});

/**
 * Users and permissions (UC-A08). Every change is logged in `audit_logs` in its own transaction.
 * Changes that could remove the last active ADMIN take one advisory lock, so two admins demoting
 * or locking each other at the same moment cannot both succeed.
 *
 * An ADMIN sees and changes everyone. A CINEMA_MANAGER sees only the POS_STAFF and TICKET_CHECKER
 * of the cinemas they run, and gets 403 USER_OUT_OF_SCOPE for anyone else (missing ids included,
 * so other cinemas' staff cannot be probed).
 */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async list(actor: AuthUser, query: AdminUsersQueryDto): Promise<Page<AdminUser>> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? ADMIN_USER_LIMITS.pageSizeDefault;
    const q = query.q;
    const and: Prisma.UserWhereInput[] = [];
    if (query.role) and.push({ role: query.role });
    if (query.type) {
      and.push({
        role: query.type === AdminUserType.CUSTOMER ? Role.USER : { in: [...INTERNAL_ROLES] },
      });
    }
    if (query.status) {
      and.push({ lockedAt: query.status === AdminUserStatus.LOCKED ? { not: null } : null });
    }
    if (query.cinemaId) and.push(inCinemas([query.cinemaId]));
    if (actor.role !== Role.ADMIN) {
      and.push({
        role: { in: [...MANAGEABLE_STAFF_ROLES] },
        cinemaStaff: { cinemaId: { in: await this.managedCinemaIds(this.prisma, actor.id) } },
      });
    }
    if (q) {
      and.push({
        OR: [
          { email: { contains: q, mode: 'insensitive' } },
          { fullName: { contains: q, mode: 'insensitive' } },
          { phone: { contains: q } },
        ],
      });
    }
    const where: Prisma.UserWhereInput = { AND: and };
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
    const tickets = await this.ticketCounts(
      this.prisma,
      users.map((user) => user.id),
    );
    return {
      items: users.map((user) => toView(user, tickets.get(user.id))),
      total,
      page,
      pageSize,
    };
  }

  async setRole(actor: AuthUser, id: string, role: Role): Promise<AdminUser> {
    const actorId = actor.id;
    if (actorId === id) throw actor.role === Role.ADMIN ? cannotChangeSelf() : outOfScope();
    return this.prisma.$transaction(async (tx) => {
      const user = await this.lockUser(tx, actor, id);
      if (actor.role !== Role.ADMIN && !manageable(role)) {
        throw apiException(
          HttpStatus.FORBIDDEN,
          CinemaOpsErrorCode.ROLE_NOT_ALLOWED,
          'A cinema manager can only give the roles POS_STAFF and TICKET_CHECKER',
        );
      }
      if (user.role === role) return this.view(tx, id);
      if (user.role === Role.ADMIN) await this.assertOtherAdmin(tx, id);
      // Only a CINEMA_MANAGER may manage a cinema: unassign them first (docs/product/multi-cinema.md).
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
      // Room picks only mean something to a TICKET_CHECKER (a POS_STAFF: whole cinema, S14).
      if (role !== Role.TICKET_CHECKER)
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
      return this.view(tx, id);
    });
  }

  /**
   * ADMIN: gives a POS_STAFF / TICKET_CHECKER without a cinema their cinema, and drops room picks
   * outside it. Moving someone who already has a cinema is refused (409): their shifts belong to it.
   */
  async setCinema(actor: AuthUser, id: string, cinemaId: string): Promise<AdminUser> {
    return this.prisma.$transaction(async (tx) => {
      const user = await this.lockUser(tx, actor, id);
      if (!SCOPED_ROLES.includes(user.role)) {
        throw apiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          AdminUserErrorCode.NOT_SCOPED_ROLE,
          'Only POS_STAFF and TICKET_CHECKER work for one cinema; managers are assigned per cinema',
        );
      }
      if (user.cinemaStaff?.cinemaId === cinemaId) return this.view(tx, id);
      if (user.cinemaStaff) {
        throw apiException(
          HttpStatus.CONFLICT,
          AdminUserErrorCode.STAFF_HAS_CINEMA,
          'This employee already works for another cinema',
        );
      }
      if ((await tx.cinema.count({ where: { id: cinemaId } })) === 0) throw cinemaNotFound();
      const now = this.clock.now();
      await tx.cinemaStaff.create({
        data: { userId: id, cinemaId, assignedById: actor.id, assignedAt: now },
      });
      const dropped = await tx.staffRoomScope.deleteMany({
        where: { userId: id, room: { cinemaId: { not: cinemaId } } },
      });
      await writeAuditLog(
        tx,
        {
          action: AuditAction.STAFF_UPDATED,
          entityType: AuditEntity.USER,
          entityId: id,
          actorId: actor.id,
          cinemaId,
          note: `cinema assigned, ${dropped.count} room(s) of other cinemas dropped`,
          before: { cinemaId: null },
          after: { cinemaId },
        },
        now,
      );
      return this.view(tx, id);
    });
  }

  /**
   * Locks the account and revokes every refresh token; its access tokens lapse within 15 min.
   * Roster assignments not over yet are cancelled; a till still OPEN refuses it (UC-M10).
   */
  async lock(actor: AuthUser, id: string, reason: string): Promise<AdminUser> {
    const actorId = actor.id;
    if (actorId === id) throw actor.role === Role.ADMIN ? cannotChangeSelf() : outOfScope();
    return this.prisma.$transaction(async (tx) => {
      const user = await this.lockUser(tx, actor, id);
      if (user.lockedAt) return this.view(tx, id);
      if (user.role === Role.ADMIN) await this.assertOtherAdmin(tx, id);
      const now = this.clock.now();
      const shiftsCancelled = await releaseRosterOnLock(tx, id, actorId, now);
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
          after: { lockedAt: now.toISOString(), lockedReason: reason, shiftsCancelled },
        },
        now,
      );
      return this.view(tx, id);
    });
  }

  async unlock(actor: AuthUser, id: string): Promise<AdminUser> {
    const actorId = actor.id;
    return this.prisma.$transaction(async (tx) => {
      const user = await this.lockUser(tx, actor, id);
      if (!user.lockedAt) return this.view(tx, id);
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
      return this.view(tx, id);
    });
  }

  // ─── Helpers ───

  /**
   * Serializes admin changes (advisory lock), then locks the user row. A manager gets 403 for
   * anyone but an employee of a cinema they run, before anything is read back.
   */
  private async lockUser(tx: Tx, actor: AuthUser, id: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('admin-users'))`;
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`;
    const admin = actor.role === Role.ADMIN;
    if (rows.length === 0) throw admin ? userNotFound() : outOfScope();
    const user = await tx.user.findUniqueOrThrow({ where: { id }, include: { cinemaStaff: true } });
    if (!admin) {
      const cinemas = await this.managedCinemaIds(tx, actor.id);
      const cinemaId = user.cinemaStaff?.cinemaId;
      if (!manageable(user.role) || !cinemaId || !cinemas.includes(cinemaId)) throw outOfScope();
    }
    return user;
  }

  private async managedCinemaIds(db: Pick<Tx, 'cinemaManager'>, userId: string) {
    const rows = await db.cinemaManager.findMany({
      where: { userId, unassignedAt: null },
      select: { cinemaId: true },
    });
    return rows.map((row) => row.cinemaId);
  }

  /** Tickets of each user's CONFIRMED bookings. */
  private async ticketCounts(db: Db, userIds: string[]): Promise<Map<string, number>> {
    if (userIds.length === 0) return new Map();
    const rows = await db.$queryRaw<{ user_id: string; n: number }[]>`
      SELECT b.user_id, count(*)::int AS n FROM tickets t JOIN bookings b ON b.id = t.booking_id
      WHERE b.user_id = ANY(${userIds}::uuid[]) AND b.status = 'CONFIRMED'
      GROUP BY b.user_id`;
    return new Map(rows.map((row) => [row.user_id, row.n]));
  }

  private async assertOtherAdmin(tx: Tx, exceptId: string): Promise<void> {
    const others = await tx.user.count({
      where: { role: Role.ADMIN, lockedAt: null, id: { not: exceptId } },
    });
    if (others === 0) throw lastAdmin();
  }

  private async view(tx: Tx, id: string): Promise<AdminUser> {
    const user = await tx.user.findUniqueOrThrow({ where: { id }, include: WITH_ROOMS });
    return toView(user, (await this.ticketCounts(tx, [id])).get(id));
  }
}
