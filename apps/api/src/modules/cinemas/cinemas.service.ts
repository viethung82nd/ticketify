import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AdminCinema,
  type AdminCinemaDetail,
  type CinemaSpecialShowtime,
  CinemaErrorCode,
  type CinemaManagerView,
  CinemaStatus,
  onSaleOnlineAfter,
  type PriceRule,
  type PublicCinema,
  ShowtimeStatus,
  Role,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import { AppConfig } from '../../config/app-config.service';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { isPrismaError, PrismaErrorCode } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { toPriceRuleView } from '../pricing/price-rules.service';
import { PricingService } from '../pricing/pricing.service';
import type { CreateCinemaDto, UpdateCinemaDto } from './dto/cinema.dto';
import { shownCinema } from './shown-cinema';

type Tx = Prisma.TransactionClient;

export const cinemaNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, CinemaErrorCode.CINEMA_NOT_FOUND, 'Cinema not found');
const codeTaken = () =>
  apiException(HttpStatus.CONFLICT, CinemaErrorCode.CINEMA_CODE_TAKEN, 'Cinema code in use', {
    field: 'code',
  });
const notAManager = () =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    CinemaErrorCode.NOT_A_CINEMA_MANAGER,
    'Only an unlocked CINEMA_MANAGER can manage a cinema',
    { field: 'userId' },
  );

const MANAGER_USER = { user: { select: { id: true, fullName: true, email: true } } } as const;

const WITH_MANAGER = {
  managers: { where: { unassignedAt: null }, include: MANAGER_USER },
  _count: { select: { rooms: true } },
} as const;
type CinemaRow = Prisma.CinemaGetPayload<{ include: typeof WITH_MANAGER }>;
type ManagerRow = Prisma.CinemaManagerGetPayload<{ include: typeof MANAGER_USER }>;

const toManager = (row: ManagerRow): CinemaManagerView => ({
  userId: row.user.id,
  fullName: row.user.fullName,
  email: row.user.email,
  assignedAt: row.assignedAt.toISOString(),
  unassignedAt: row.unassignedAt?.toISOString() ?? null,
});

const toPublic = (row: {
  id: string;
  code: string;
  name: string;
  address: string;
  city: string;
  phone: string | null;
  email: string | null;
}): PublicCinema => ({
  id: row.id,
  code: row.code,
  name: row.name,
  address: row.address,
  city: row.city,
  phone: row.phone,
  email: row.email,
});

const toAdmin = (row: CinemaRow): AdminCinema => ({
  ...toPublic(row),
  status: row.status,
  manager: row.managers[0] ? toManager(row.managers[0]) : null,
  roomCount: row._count.rooms,
  closingMinutes: row.closingMinutes,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const byName = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });

/**
 * Cinemas and who manages them (docs/product/multi-cinema.md).
 *
 * Invariant: an ACTIVE cinema has exactly one active manager. The partial unique index
 * cinema_managers_one_active caps it at one; "at least one" is kept here, every change running
 * under FOR UPDATE on the cinema row: activating needs a manager, and an ACTIVE cinema's manager
 * can only be replaced, not removed. The one exception is the cinema the migration created for
 * the existing rooms, ACTIVE before anyone could be assigned; the admin list shows it unmanaged.
 *
 * Lock order: cinema row, then the user row (the same FOR UPDATE AdminUsersService takes before a
 * role change, so a user cannot stop being a CINEMA_MANAGER while being assigned).
 */
@Injectable()
export class CinemasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly pricing: PricingService,
    private readonly config: AppConfig,
  ) {}

  // ─── Public ───

  /** ACTIVE cinemas, by name (demo cinemas only with DEMO_MODE). */
  async listActive(): Promise<PublicCinema[]> {
    const rows = await this.prisma.cinema.findMany({
      where: shownCinema(this.config.get('DEMO_MODE')),
    });
    return rows.map(toPublic).sort((a, b) => byName.compare(a.name, b.name));
  }

  /** An INACTIVE cinema (or a demo one without DEMO_MODE) is not shown: 404 like a missing one. */
  async getActive(id: string): Promise<PublicCinema> {
    const row = await this.prisma.cinema.findFirst({
      where: { id, ...shownCinema(this.config.get('DEMO_MODE')) },
    });
    if (!row) throw cinemaNotFound();
    return toPublic(row);
  }

  /** Upcoming SCHEDULED special showtimes still on sale online (ROADMAP C.4). */
  async listSpecialShowtimes(cinemaId: string): Promise<CinemaSpecialShowtime[]> {
    await this.getActive(cinemaId);
    const rows = await this.prisma.showtime.findMany({
      where: {
        isSpecial: true,
        status: ShowtimeStatus.SCHEDULED,
        startsAt: { gt: onSaleOnlineAfter(this.clock.now()) },
        room: { cinemaId },
      },
      include: { room: true, movie: true },
      orderBy: { startsAt: 'asc' },
    });
    return rows.map((row) => ({
      id: row.id,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      room: { id: row.room.id, name: row.room.name },
      movie: { id: row.movie.id, slug: row.movie.slug, title: row.movie.title },
    }));
  }

  /** The active price rules of this cinema and of every cinema, not yet expired (ROADMAP C.4). */
  async listPriceRules(cinemaId: string): Promise<PriceRule[]> {
    await this.getActive(cinemaId);
    const today = this.pricing.cinemaDay(this.clock.now()).date;
    const rules = await this.prisma.priceRule.findMany({
      where: { isActive: true, OR: [{ cinemaId }, { cinemaId: null }] },
      orderBy: [{ priority: 'desc' }, { name: 'asc' }],
    });
    return rules
      .map(toPriceRuleView)
      .filter((rule) => rule.validTo === null || rule.validTo >= today);
  }

  // ─── Manager ───

  /** The cinemas the user manages now, any status. */
  async listManagedBy(userId: string): Promise<AdminCinema[]> {
    const rows = await this.prisma.cinema.findMany({
      where: { managers: { some: { userId, unassignedAt: null } } },
      include: WITH_MANAGER,
    });
    return rows.map(toAdmin).sort((a, b) => byName.compare(a.name, b.name));
  }

  /**
   * Whether the actor may act on this cinema: any existing cinema for an ADMIN, only one they
   * manage now for a CINEMA_MANAGER. Answers 404 either way, so a manager cannot tell another
   * cinema from one that does not exist.
   */
  async assertAccess(actor: { id: string; role: Role }, cinemaId: string): Promise<void> {
    const where: Prisma.CinemaWhereInput =
      actor.role === Role.ADMIN
        ? { id: cinemaId }
        : actor.role === Role.CINEMA_MANAGER
          ? { id: cinemaId, managers: { some: { userId: actor.id, unassignedAt: null } } }
          : { id: { in: [] } };
    if ((await this.prisma.cinema.count({ where })) === 0) throw cinemaNotFound();
  }

  async get(id: string): Promise<AdminCinema> {
    const row = await this.prisma.cinema.findUnique({ where: { id }, include: WITH_MANAGER });
    if (!row) throw cinemaNotFound();
    return toAdmin(row);
  }

  // ─── Admin ───

  async list(): Promise<AdminCinema[]> {
    const rows = await this.prisma.cinema.findMany({ include: WITH_MANAGER });
    return rows.map(toAdmin).sort((a, b) => byName.compare(a.name, b.name));
  }

  async getDetail(id: string): Promise<AdminCinemaDetail> {
    const cinema = await this.get(id);
    const history = await this.prisma.cinemaManager.findMany({
      where: { cinemaId: id },
      include: MANAGER_USER,
      // Ids are UUIDv7: two changes in the same millisecond still list newest first.
      orderBy: [{ assignedAt: 'desc' }, { id: 'desc' }],
    });
    return { ...cinema, managerHistory: history.map(toManager) };
  }

  /** ACTIVE with its manager when `managerId` is given, INACTIVE (no manager yet) otherwise. */
  async create(actorId: string, dto: CreateCinemaDto): Promise<AdminCinema> {
    const now = this.clock.now();
    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        if (dto.managerId) await this.lockManagerCandidate(tx, dto.managerId);
        const cinema = await tx.cinema.create({
          data: {
            code: dto.code,
            name: dto.name,
            address: dto.address,
            city: dto.city,
            phone: dto.phone ?? null,
            email: dto.email ?? null,
            closingMinutes: dto.closingMinutes,
            status: dto.managerId ? CinemaStatus.ACTIVE : CinemaStatus.INACTIVE,
          },
        });
        if (dto.managerId) {
          await this.assignInTx(tx, actorId, cinema.id, null, dto.managerId, now);
        }
        return cinema.id;
      });
    } catch (error) {
      if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) throw codeTaken();
      throw error;
    }
    return this.get(id);
  }

  async update(id: string, dto: UpdateCinemaDto): Promise<AdminCinema> {
    try {
      await this.prisma.cinema.update({
        where: { id },
        data: {
          name: dto.name,
          address: dto.address,
          city: dto.city,
          phone: dto.phone,
          email: dto.email,
          closingMinutes: dto.closingMinutes,
        },
      });
    } catch (error) {
      if (isPrismaError(error, PrismaErrorCode.recordNotFound)) throw cinemaNotFound();
      throw error;
    }
    return this.get(id);
  }

  /** Setting the status it already has changes nothing (idempotent). */
  async setStatus(actorId: string, id: string, status: CinemaStatus): Promise<AdminCinema> {
    await this.prisma.$transaction(async (tx) => {
      const cinema = await this.lockCinema(tx, id);
      if (cinema.status === status) return;
      if (status === CinemaStatus.ACTIVE && !(await this.activeManager(tx, id))) {
        throw apiException(
          HttpStatus.CONFLICT,
          CinemaErrorCode.CINEMA_HAS_NO_MANAGER,
          'Assign a manager before activating the cinema',
        );
      }
      await tx.cinema.update({ where: { id }, data: { status } });
      await writeAuditLog(
        tx,
        {
          action: AuditAction.CINEMA_STATUS_CHANGED,
          entityType: AuditEntity.CINEMA,
          entityId: id,
          actorId,
          note: `status ${cinema.status} → ${status}`,
          before: { status: cinema.status },
          after: { status },
        },
        this.clock.now(),
      );
    });
    return this.get(id);
  }

  /** Assigns, or replaces the current manager (their assignment is closed, not deleted). */
  async assignManager(actorId: string, cinemaId: string, userId: string): Promise<AdminCinema> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockCinema(tx, cinemaId);
      await this.lockManagerCandidate(tx, userId);
      const current = await this.activeManager(tx, cinemaId);
      if (current?.userId === userId) return;
      await this.assignInTx(tx, actorId, cinemaId, current, userId, this.clock.now());
    });
    return this.get(cinemaId);
  }

  /** Only for an INACTIVE cinema; nobody in charge is a no-op. */
  async removeManager(actorId: string, cinemaId: string): Promise<AdminCinema> {
    await this.prisma.$transaction(async (tx) => {
      const cinema = await this.lockCinema(tx, cinemaId);
      const current = await this.activeManager(tx, cinemaId);
      if (!current) return;
      if (cinema.status === CinemaStatus.ACTIVE) {
        throw apiException(
          HttpStatus.CONFLICT,
          CinemaErrorCode.CINEMA_MANAGER_REQUIRED,
          'An active cinema needs a manager: assign another one, or deactivate it first',
        );
      }
      const now = this.clock.now();
      await tx.cinemaManager.update({ where: { id: current.id }, data: { unassignedAt: now } });
      await writeAuditLog(
        tx,
        {
          action: AuditAction.CINEMA_MANAGER_REMOVED,
          entityType: AuditEntity.CINEMA,
          entityId: cinemaId,
          actorId,
          note: `manager ${current.userId} removed`,
          before: { managerId: current.userId },
          after: { managerId: null },
        },
        now,
      );
    });
    return this.get(cinemaId);
  }

  // ─── Helpers ───

  private async assignInTx(
    tx: Tx,
    actorId: string,
    cinemaId: string,
    current: { id: string; userId: string } | null,
    userId: string,
    now: Date,
  ): Promise<void> {
    if (current) {
      await tx.cinemaManager.update({ where: { id: current.id }, data: { unassignedAt: now } });
    }
    await tx.cinemaManager.create({ data: { cinemaId, userId, assignedAt: now } });
    await writeAuditLog(
      tx,
      {
        action: AuditAction.CINEMA_MANAGER_ASSIGNED,
        entityType: AuditEntity.CINEMA,
        entityId: cinemaId,
        actorId,
        note: current ? `manager ${current.userId} → ${userId}` : `manager ${userId}`,
        before: { managerId: current?.userId ?? null },
        after: { managerId: userId },
      },
      now,
    );
  }

  private async lockCinema(tx: Tx, id: string): Promise<{ status: CinemaStatus }> {
    const [row] = await tx.$queryRaw<{ status: CinemaStatus }[]>`
      SELECT status::text AS status FROM cinemas WHERE id = ${id}::uuid FOR UPDATE`;
    if (!row) throw cinemaNotFound();
    return row;
  }

  /** FOR UPDATE on the user: a role change waits for this transaction (and re-checks). */
  private async lockManagerCandidate(tx: Tx, userId: string): Promise<void> {
    const [user] = await tx.$queryRaw<{ role: Role; locked_at: Date | null }[]>`
      SELECT role::text AS role, locked_at FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    if (!user || user.role !== Role.CINEMA_MANAGER || user.locked_at) throw notAManager();
  }

  private activeManager(tx: Tx, cinemaId: string) {
    return tx.cinemaManager.findFirst({
      where: { cinemaId, unassignedAt: null },
      select: { id: true, userId: true },
    });
  }
}
