import { HttpStatus, Injectable } from '@nestjs/common';
import {
  BookingStatus,
  type CinemaFeedbackView,
  type CreateFeedback,
  FeedbackErrorCode,
  FeedbackModeration,
  FeedbackStatus,
  FeedbackVisibility,
  type ModerateFeedback,
  type PublicFeedback,
  type UpdateFeedback,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction, AuditEntity, writeAuditLog } from '../../infra/audit/audit-log';
import { ClockService } from '../../infra/clock/clock.service';
import { isPrismaError, PrismaErrorCode } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';

type Tx = Prisma.TransactionClient;

const INCLUDE = {
  user: { select: { fullName: true } },
  cinema: { select: { name: true } },
  booking: { select: { code: true } },
  respondedBy: { select: { fullName: true } },
} as const;
type Row = Prisma.CinemaFeedbackGetPayload<{ include: typeof INCLUDE }>;

const notFound = () =>
  apiException(HttpStatus.NOT_FOUND, FeedbackErrorCode.FEEDBACK_NOT_FOUND, 'Feedback not found');
const locked = (message: string) =>
  apiException(HttpStatus.CONFLICT, FeedbackErrorCode.FEEDBACK_LOCKED, message);

/** Public name: given name + initial of the family name ("Nguyễn Văn An" → "An N."). */
const authorName = (fullName: string | null) => {
  const parts = (fullName ?? 'Khách').trim().split(/\s+/);
  return parts.length === 1 ? parts[0]! : `${parts.at(-1)} ${parts[0]![0]}.`;
};

export interface FeedbackFilter {
  rating?: number;
  status?: FeedbackStatus;
  incident?: boolean;
}

/**
 * UC-M12 (MC-24): feedback about a cinema. The author writes and edits their own; the cinema's
 * manager (scope from the path, CinemaAccessGuard) responds, resolves, flags a facility incident,
 * reports abuse or hides it pending the platform admin, who confirms or restores. Every staff
 * action is audited with the cinema.
 */
@Injectable()
export class FeedbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  // ─── Customers ───

  /** Only for the author's own CONFIRMED booking whose showtime has started (they were there). */
  async create(userId: string, dto: CreateFeedback): Promise<CinemaFeedbackView> {
    const now = this.clock.now();
    const booking = await this.prisma.booking.findFirst({
      where: { id: dto.bookingId, userId },
      select: {
        status: true,
        showtime: { select: { startsAt: true, room: { select: { cinemaId: true } } } },
      },
    });
    if (
      !booking ||
      booking.status !== BookingStatus.CONFIRMED ||
      booking.showtime.startsAt.getTime() > now.getTime()
    ) {
      throw apiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        FeedbackErrorCode.FEEDBACK_NOT_ALLOWED,
        'Feedback is for a paid booking of yours whose showtime has started',
        { field: 'bookingId' },
      );
    }
    try {
      const row = await this.prisma.cinemaFeedback.create({
        data: {
          cinemaId: booking.showtime.room.cinemaId,
          userId,
          bookingId: dto.bookingId,
          rating: dto.rating,
          category: dto.category,
          content: dto.content,
          createdAt: now,
          updatedAt: now,
        },
        include: INCLUDE,
      });
      return view(row);
    } catch (error) {
      if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) {
        throw apiException(
          HttpStatus.CONFLICT,
          FeedbackErrorCode.FEEDBACK_EXISTS,
          'This booking already has a feedback: edit it instead',
        );
      }
      throw error;
    }
  }

  /** The author only (another customer's feedback is "not found"); not once it is hidden. */
  async update(userId: string, id: string, dto: UpdateFeedback): Promise<CinemaFeedbackView> {
    const now = this.clock.now();
    const row = await this.prisma.$transaction(async (tx) => {
      const current = await this.lock(tx, id);
      if (!current || current.user_id !== userId) throw notFound();
      if (current.visibility !== FeedbackVisibility.VISIBLE) {
        throw locked('Hidden feedback cannot be edited');
      }
      return tx.cinemaFeedback.update({
        where: { id },
        data: { ...dto, updatedAt: now },
        include: INCLUDE,
      });
    });
    return view(row);
  }

  async mine(userId: string): Promise<CinemaFeedbackView[]> {
    const rows = await this.prisma.cinemaFeedback.findMany({
      where: { userId },
      include: INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(view);
  }

  /** What anyone sees on the cinema's page: visible feedback only, newest first. */
  async publicList(cinemaId: string): Promise<PublicFeedback[]> {
    const rows = await this.prisma.cinemaFeedback.findMany({
      where: { cinemaId, visibility: FeedbackVisibility.VISIBLE },
      include: INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    return rows.map((row) => {
      const full = view(row);
      return {
        id: full.id,
        authorName: full.authorName,
        rating: full.rating,
        category: full.category,
        content: full.content,
        response: full.response,
        respondedAt: full.respondedAt,
        createdAt: full.createdAt,
      };
    });
  }

  // ─── Manager ───

  /** Lowest ratings first (they need attention), then the newest. */
  async list(cinemaId: string, filter: FeedbackFilter): Promise<CinemaFeedbackView[]> {
    const rows = await this.prisma.cinemaFeedback.findMany({
      where: {
        cinemaId,
        ...(filter.rating ? { rating: filter.rating } : {}),
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.incident !== undefined ? { facilityIncident: filter.incident } : {}),
      },
      include: INCLUDE,
      orderBy: [{ rating: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    return rows.map(view);
  }

  respond(actorId: string, cinemaId: string, id: string, note: string) {
    return this.act(
      actorId,
      cinemaId,
      id,
      AuditAction.FEEDBACK_RESPONDED,
      (row, now) => {
        if (row.status === FeedbackStatus.RESOLVED) throw locked('Resolved feedback is closed');
        return {
          response: note,
          respondedById: actorId,
          respondedAt: now,
          status: FeedbackStatus.RESPONDED,
        };
      },
      note,
    );
  }

  resolve(actorId: string, cinemaId: string, id: string, note: string) {
    return this.act(
      actorId,
      cinemaId,
      id,
      AuditAction.FEEDBACK_RESOLVED,
      (row, now) => {
        if (row.status === FeedbackStatus.RESOLVED) throw locked('Already resolved');
        return { status: FeedbackStatus.RESOLVED, resolvedById: actorId, resolvedAt: now };
      },
      note,
    );
  }

  /** A facility problem the customer reported (seat, screen, air conditioning…). */
  flagIncident(actorId: string, cinemaId: string, id: string, note: string) {
    return this.act(
      actorId,
      cinemaId,
      id,
      AuditAction.FEEDBACK_INCIDENT,
      () => ({
        facilityIncident: true,
        incidentNote: note,
      }),
      note,
    );
  }

  /** Spam, abuse or inappropriate content: goes to the platform admin's queue, stays visible. */
  report(actorId: string, cinemaId: string, id: string, note: string) {
    return this.act(
      actorId,
      cinemaId,
      id,
      AuditAction.FEEDBACK_REPORTED,
      (_row, now) => ({
        reportedById: actorId,
        reportedAt: now,
        reportReason: note,
      }),
      note,
    );
  }

  /** Hidden from the public at once; the admin confirms (HIDDEN) or restores. */
  hide(actorId: string, cinemaId: string, id: string, note: string) {
    return this.act(
      actorId,
      cinemaId,
      id,
      AuditAction.FEEDBACK_HIDE_REQUESTED,
      (row) => {
        if (row.visibility !== FeedbackVisibility.VISIBLE) throw locked('Already hidden');
        return { visibility: FeedbackVisibility.HIDE_REQUESTED, hideReason: note };
      },
      note,
    );
  }

  // ─── Platform admin ───

  /** Reported or hide-requested feedback of every cinema, oldest first. */
  async moderationQueue(): Promise<CinemaFeedbackView[]> {
    const rows = await this.prisma.cinemaFeedback.findMany({
      where: {
        OR: [
          { visibility: FeedbackVisibility.HIDE_REQUESTED },
          { reportedAt: { not: null }, moderatedAt: null },
        ],
      },
      include: INCLUDE,
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    return rows.map(view);
  }

  moderate(actorId: string, id: string, dto: ModerateFeedback) {
    return this.act(
      actorId,
      null,
      id,
      AuditAction.FEEDBACK_MODERATED,
      (row, now) => ({
        visibility:
          dto.action === FeedbackModeration.HIDE
            ? FeedbackVisibility.HIDDEN
            : FeedbackVisibility.VISIBLE,
        hideReason: dto.action === FeedbackModeration.HIDE ? (row.hide_reason ?? dto.note) : null,
        moderatedById: actorId,
        moderatedAt: now,
        moderationNote: dto.note,
      }),
      dto.note,
    );
  }

  // ─── Shared ───

  private async act(
    actorId: string,
    cinemaId: string | null,
    id: string,
    action: AuditAction,
    change: (row: LockedRow, now: Date) => Prisma.CinemaFeedbackUncheckedUpdateInput,
    note: string,
  ): Promise<CinemaFeedbackView> {
    const now = this.clock.now();
    const row = await this.prisma.$transaction(async (tx) => {
      const current = await this.lock(tx, id);
      // Another cinema's feedback does not exist for this manager.
      if (!current || (cinemaId !== null && current.cinema_id !== cinemaId)) throw notFound();
      const data = change(current, now);
      const updated = await tx.cinemaFeedback.update({
        where: { id },
        data: { ...data, updatedAt: now },
        include: INCLUDE,
      });
      await writeAuditLog(
        tx,
        {
          action,
          entityType: AuditEntity.CINEMA_FEEDBACK,
          entityId: id,
          actorId,
          cinemaId: current.cinema_id,
          note,
          before: {
            status: current.status,
            visibility: current.visibility,
            facilityIncident: current.facility_incident,
          },
          after: {
            status: updated.status,
            visibility: updated.visibility,
            facilityIncident: updated.facilityIncident,
          },
        },
        now,
      );
      return updated;
    });
    return view(row);
  }

  private async lock(tx: Tx, id: string): Promise<LockedRow | undefined> {
    const [row] = await tx.$queryRaw<LockedRow[]>`
      SELECT id, cinema_id, user_id, status::text AS status, visibility::text AS visibility,
             facility_incident, hide_reason
      FROM cinema_feedback WHERE id = ${id}::uuid FOR UPDATE`;
    return row;
  }
}

interface LockedRow {
  id: string;
  cinema_id: string;
  user_id: string;
  status: FeedbackStatus;
  visibility: FeedbackVisibility;
  facility_incident: boolean;
  hide_reason: string | null;
}

function view(row: Row): CinemaFeedbackView {
  return {
    id: row.id,
    cinemaId: row.cinemaId,
    cinemaName: row.cinema.name,
    bookingCode: row.booking.code,
    authorName: authorName(row.user.fullName),
    rating: row.rating,
    category: row.category,
    content: row.content,
    status: row.status,
    visibility: row.visibility,
    response: row.response,
    respondedAt: row.respondedAt?.toISOString() ?? null,
    respondedByName: row.respondedBy?.fullName ?? null,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    facilityIncident: row.facilityIncident,
    incidentNote: row.incidentNote,
    reportedAt: row.reportedAt?.toISOString() ?? null,
    reportReason: row.reportReason,
    hideReason: row.hideReason,
    moderatedAt: row.moderatedAt?.toISOString() ?? null,
    moderationNote: row.moderationNote,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
