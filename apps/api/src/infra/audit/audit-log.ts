import type { Prisma } from '../../generated/prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * Actions an admin takes by hand that the system records but does not perform (ROADMAP 3.8).
 * Append-only: a row is never updated or deleted, so the log is the history of who did what.
 */
export const AuditAction = {
  /**
   * An admin marked a NEEDS_REVIEW booking handled: the refund or the call happened outside the
   * system (PLAN §5 "Xử lý NEEDS_REVIEW"). The booking keeps its status; no money moves.
   */
  BOOKING_REVIEW_RESOLVED: 'booking.review_resolved',
  /** An admin marked a REFUND_REQUIRED payment refunded, after refunding it outside (D2, UC-A09). */
  PAYMENT_REFUNDED: 'payment.refunded',
  /** UC-A08: an admin changed a user's role, room scope or lock. */
  USER_ROLE_CHANGED: 'user.role_changed',
  USER_ROOMS_SET: 'user.rooms_set',
  USER_LOCKED: 'user.locked',
  USER_UNLOCKED: 'user.unlocked',
  /** UC-S03: staff printed the paper tickets of a booking (each print, first one included). */
  TICKETS_PRINTED: 'tickets.printed',
  /** UC-S05: staff took back their own check-ins a moment after scanning (wrong ticket, wrong seat). */
  CHECK_IN_UNDONE: 'tickets.check_in_undone',
  /** UC-S01: staff sold seats leaving a single empty seat between them, with a reason. */
  ORPHAN_SEAT_OVERRIDE: 'booking.orphan_seat_override',
  /** UC-S06: staff took a broken seat out of sale, or put it back. */
  SEAT_BLOCKED: 'seat.blocked',
  SEAT_UNBLOCKED: 'seat.unblocked',
  /** docs/product/multi-cinema.md: an admin put a manager in charge of a cinema, replaced or removed them. */
  CINEMA_MANAGER_ASSIGNED: 'cinema.manager_assigned',
  CINEMA_MANAGER_REMOVED: 'cinema.manager_removed',
  /** An admin opened (ACTIVE) or closed (INACTIVE) a cinema. */
  CINEMA_STATUS_CHANGED: 'cinema.status_changed',
  /** UC-M10: a manager created an employee of their cinema, changed one, or planned shifts. */
  STAFF_CREATED: 'staff.created',
  STAFF_UPDATED: 'staff.updated',
  STAFF_SHIFTS_SET: 'staff.shifts_set',
  /** UC-M01: a showtime without bookings moved or its audio changed; cancelled; a day copied. */
  SHOWTIME_UPDATED: 'showtime.updated',
  SHOWTIME_CANCELLED: 'showtime.cancelled',
  SHOWTIME_SCHEDULE_COPIED: 'showtime.schedule_copied',
  /** UC-M02: moved to another room, with the seat mapping. */
  SHOWTIME_REASSIGNED: 'showtime.reassigned',
  /** UC-M04: refund asked, approved (booking REFUNDED) or rejected. */
  REFUND_REQUESTED: 'refund.requested',
  REFUND_APPROVED: 'refund.approved',
  REFUND_REJECTED: 'refund.rejected',
  /** UC-M05: booking replaced by a new one (another showtime and/or seats). */
  BOOKING_EXCHANGED: 'booking.exchanged',
  /** UC-M06: a copy of the tickets printed with a manager's approval; a counter discount approved. */
  TICKETS_REPRINTED: 'tickets.reprinted',
  POS_DISCOUNT_APPROVED: 'pos.discount_approved',
  /** UC-M09: a manager asked the gateway about a payment of their cinema. */
  PAYMENT_QUERIED: 'payment.queried',
  /** UC-M07: pause switch or warning level of a product at a cinema. */
  INVENTORY_SETTINGS_CHANGED: 'inventory.settings_changed',
  /** UC-M08: a manager counted a till and closed the shift. */
  POS_SHIFT_CLOSED: 'pos_shift.closed',
  /** UC-M08: the seller ended their shift with the cash they counted. */
  POS_SHIFT_HANDED_OVER: 'pos_shift.handed_over',
  /** UC-M12: a manager's or the platform admin's action on a cinema feedback. */
  FEEDBACK_RESPONDED: 'feedback.responded',
  FEEDBACK_RESOLVED: 'feedback.resolved',
  FEEDBACK_INCIDENT: 'feedback.incident',
  FEEDBACK_REPORTED: 'feedback.reported',
  FEEDBACK_HIDE_REQUESTED: 'feedback.hide_requested',
  FEEDBACK_MODERATED: 'feedback.moderated',
  /** UC-M03: room status; seats put under / taken out of long-term maintenance. */
  ROOM_STATUS_CHANGED: 'room.status_changed',
  SEATS_MAINTENANCE: 'room.seats_maintenance',
  SEATS_RESTORED: 'room.seats_restored',
  /** Simple scheduling: an admin opened or locked a movie for new showtimes. */
  MOVIE_SCHEDULE_OPENED: 'movie.schedule_opened',
  MOVIE_SCHEDULE_LOCKED: 'movie.schedule_locked',
  /** Simple scheduling: a manager created a bulk schedule from the form. */
  SHOWTIME_BULK_CREATED: 'showtime.bulk_created',
} as const;
export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction];

/** The kind of row an action was about; `entityId` is that row's id. */
export const AuditEntity = {
  BOOKING: 'booking',
  REFUND_REQUEST: 'refund_request',
  PAYMENT: 'payment',
  USER: 'user',
  SEAT_INCIDENT: 'seat_incident',
  CINEMA: 'cinema',
  SHOWTIME: 'showtime',
  ROOM: 'room',
  PRODUCT: 'product',
  POS_SHIFT: 'pos_shift',
  CINEMA_FEEDBACK: 'cinema_feedback',
  MOVIE: 'movie',
} as const;
export type AuditEntity = (typeof AuditEntity)[keyof typeof AuditEntity];

export interface AuditLogInput {
  action: AuditAction;
  entityType: AuditEntity;
  entityId: string;
  /** The admin or member of staff who acted. */
  actorId: string;
  /** What they wrote. Required for every action logged so far. */
  note: string;
  /** The fields the action changed, as they were and as they became. */
  before: Prisma.InputJsonObject;
  after: Prisma.InputJsonObject;
  /** MC-7: the cinema the action was about, when it was about one. */
  cinemaId?: string | null;
}

/**
 * Appends one audit entry. Call it inside the transaction that makes the change it describes: if
 * that transaction rolls back, the entry was never written, so the log never claims an action
 * that did not happen.
 */
export async function writeAuditLog(tx: Tx, entry: AuditLogInput, now: Date): Promise<string> {
  const row = await tx.auditLog.create({
    data: {
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      actorId: entry.actorId,
      note: entry.note,
      before: entry.before,
      after: entry.after,
      cinemaId: entry.cinemaId ?? null,
      createdAt: now,
    },
    select: { id: true },
  });
  return row.id;
}
