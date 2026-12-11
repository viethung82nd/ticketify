import { z } from 'zod';
import { Role, RoomStatus, ShiftSlot } from '../enums.js';
import { AUTH_LIMITS, PHONE_PATTERN } from './auth.js';

/**
 * Cinema operations run by a cinema manager (UC-M01–M12,
 * docs/implementation/multi-cinema-architecture.md). Shared building blocks first; each use case
 * adds its own section below.
 */

// ─── Manager PIN (MC-5) ───

/** Exactly six digits. */
export const MANAGER_PIN = /^\d{6}$/;

export const MANAGER_PIN_LIMITS = {
  /** Wrong PINs allowed per manager per window before `429 TOO_MANY_ATTEMPTS`. */
  attemptsMax: 5,
  attemptWindowSeconds: 15 * 60,
} as const;

/** `PUT /me/manager-pin`: the current password proves who sets it. */
export const setManagerPinRequestSchema = z.object({
  currentPassword: z.string().min(1),
  pin: z.string().regex(MANAGER_PIN),
});
export type SetManagerPinRequest = z.infer<typeof setManagerPinRequestSchema>;

/**
 * How a privileged action is approved: the PIN of the manager acting in their own session, or, at
 * the counter (POS popup), the email and PIN of a manager of the cinema.
 */
export const managerApprovalSchema = z.object({
  managerPin: z.string().regex(MANAGER_PIN),
  /** Only on counter routes, where the caller is a member of staff and not the manager. */
  managerEmail: z.email().optional(),
});
export type ManagerApproval = z.infer<typeof managerApprovalSchema>;

/** Errors of the approval step shared by every privileged action. */
export const ApprovalErrorCode = {
  /** The manager has not set a PIN yet (`PUT /me/manager-pin`). */
  MANAGER_PIN_NOT_SET: 'MANAGER_PIN_NOT_SET',
  /** Wrong PIN, or the email is not a manager of this cinema (same answer, nothing leaks). */
  MANAGER_PIN_INVALID: 'MANAGER_PIN_INVALID',
  TOO_MANY_ATTEMPTS: 'TOO_MANY_ATTEMPTS',
} as const;
export type ApprovalErrorCode = (typeof ApprovalErrorCode)[keyof typeof ApprovalErrorCode];

// ─── Errors of every cinema operation ───

export const CinemaOpsErrorCode = {
  /** UC-M10: no employee with this id works for this cinema. */
  STAFF_NOT_FOUND: 'STAFF_NOT_FOUND',
  /** UC-M10: a manager may only give the roles POS_STAFF and TICKET_CHECKER. */
  ROLE_NOT_ALLOWED: 'ROLE_NOT_ALLOWED',
  /** UC-M10: a shift outside the week being planned, or for a suspended employee. */
  INVALID_SHIFTS: 'INVALID_SHIFTS',
  /** UC-M03 (MC-17): the room has scheduled showtimes still to come in that period. */
  ROOM_HAS_UPCOMING_SHOWTIMES: 'ROOM_HAS_UPCOMING_SHOWTIMES',
  /** UC-M03 3a: some seats are held or sold in showtimes to come; `details.affected`. */
  SEATS_HAVE_BOOKINGS: 'SEATS_HAVE_BOOKINGS',
} as const;
export type CinemaOpsErrorCode = (typeof CinemaOpsErrorCode)[keyof typeof CinemaOpsErrorCode];

// ─── UC-M10 employees and shifts ───

/** The only roles a cinema manager can give (no ADMIN, no CINEMA_MANAGER: MC-26). */
export const MANAGEABLE_STAFF_ROLES = [Role.POS_STAFF, Role.TICKET_CHECKER] as const;
export type ManageableStaffRole = (typeof MANAGEABLE_STAFF_ROLES)[number];

export const STAFF_LIMITS = { lockReasonMax: 200, weekEntriesMax: 300 } as const;

export const createEmployeeRequestSchema = z.object({
  email: z.email().max(AUTH_LIMITS.emailMax),
  fullName: z.string().trim().min(1).max(AUTH_LIMITS.fullNameMax),
  phone: z.string().regex(PHONE_PATTERN).optional(),
  role: z.enum(MANAGEABLE_STAFF_ROLES),
  /** Initial password the manager hands over; the employee changes it from their profile. */
  password: z.string().min(AUTH_LIMITS.passwordMin).max(AUTH_LIMITS.passwordMax),
});
export type CreateEmployeeRequest = z.infer<typeof createEmployeeRequestSchema>;

export const updateEmployeeRequestSchema = z.object({
  role: z.enum(MANAGEABLE_STAFF_ROLES).optional(),
  fullName: z.string().trim().min(1).max(AUTH_LIMITS.fullNameMax).optional(),
  phone: z.string().regex(PHONE_PATTERN).nullable().optional(),
});
export type UpdateEmployeeRequest = z.infer<typeof updateEmployeeRequestSchema>;

export const lockEmployeeRequestSchema = z.object({
  reason: z.string().trim().min(1).max(STAFF_LIMITS.lockReasonMax),
});
export type LockEmployeeRequest = z.infer<typeof lockEmployeeRequestSchema>;

export const cinemaEmployeeSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  fullName: z.string(),
  phone: z.string().nullable(),
  role: z.enum(Role),
  lockedAt: z.string().nullable(),
  lockedReason: z.string().nullable(),
  assignedAt: z.string(),
});
export type CinemaEmployee = z.infer<typeof cinemaEmployeeSchema>;

export const staffShiftSchema = z.object({
  userId: z.uuid(),
  /** Cinema calendar day, YYYY-MM-DD. */
  date: z.iso.date(),
  slot: z.enum(ShiftSlot),
});
export type StaffShiftEntry = z.infer<typeof staffShiftSchema>;

/** `PUT …/shifts`: replaces every shift of the cinema in the week starting on `weekStart`. */
export const setWeekShiftsRequestSchema = z.object({
  /** A Monday. */
  weekStart: z.iso.date(),
  entries: z.array(staffShiftSchema).max(STAFF_LIMITS.weekEntriesMax),
});
export type SetWeekShiftsRequest = z.infer<typeof setWeekShiftsRequestSchema>;

export const weekShiftsSchema = z.object({
  weekStart: z.iso.date(),
  entries: z.array(staffShiftSchema.extend({ fullName: z.string() })),
});
export type WeekShifts = z.infer<typeof weekShiftsSchema>;

// ─── UC-M03 room status and long-term seat maintenance ───

export const ROOM_OPS_LIMITS = { reasonMax: 200, seatsMax: 60 } as const;

/** `PATCH …/rooms/:roomId/status`. INACTIVE and MAINTENANCE need a reason. */
export const updateRoomStatusRequestSchema = z
  .object({
    status: z.enum(RoomStatus),
    reason: z.string().trim().min(1).max(ROOM_OPS_LIMITS.reasonMax).optional(),
    /** Expected end of the maintenance (informative). */
    until: z.iso.datetime({ offset: true }).optional(),
  })
  .refine((body) => body.status === RoomStatus.ACTIVE || body.reason !== undefined, {
    error: 'Nhập lý do tạm ngưng',
    path: ['reason'],
  });
export type UpdateRoomStatusRequest = z.infer<typeof updateRoomStatusRequestSchema>;

/**
 * `POST …/rooms/:roomId/maintenance`: take broken seats out of sale for every showtime to come.
 * Seats already held or sold stay with their customer; the answer lists them (with the booking
 * codes) and, unless `acknowledgeBookings`, nothing is changed (409 SEATS_HAVE_BOOKINGS).
 */
export const seatMaintenanceRequestSchema = z.object({
  seatIds: z.array(z.uuid()).min(1).max(ROOM_OPS_LIMITS.seatsMax),
  reason: z.string().trim().min(1).max(ROOM_OPS_LIMITS.reasonMax),
  acknowledgeBookings: z.boolean().optional(),
});
export type SeatMaintenanceRequest = z.infer<typeof seatMaintenanceRequestSchema>;

/** `POST …/rooms/:roomId/maintenance/restore`: back on sale wherever still free. */
export const restoreSeatsRequestSchema = z.object({
  seatIds: z.array(z.uuid()).min(1).max(ROOM_OPS_LIMITS.seatsMax),
});
export type RestoreSeatsRequest = z.infer<typeof restoreSeatsRequestSchema>;

/** A seat under maintenance that a booking still holds in a showtime to come. */
export const affectedBookingSchema = z.object({
  showtimeId: z.uuid(),
  startsAt: z.string(),
  movieTitle: z.string(),
  seatId: z.uuid(),
  seatLabel: z.string(),
  bookingId: z.uuid(),
  bookingCode: z.string(),
  /** HELD (payment not finished) or SOLD. */
  seatStatus: z.string(),
});
export type AffectedBooking = z.infer<typeof affectedBookingSchema>;

export const roomMaintenanceSchema = z.object({
  room: z.object({
    id: z.uuid(),
    name: z.string(),
    status: z.enum(RoomStatus),
    statusReason: z.string().nullable(),
    statusUntil: z.string().nullable(),
  }),
  seats: z.array(
    z.object({
      incidentId: z.uuid(),
      seatId: z.uuid(),
      seatLabel: z.string(),
      reason: z.string(),
      since: z.string(),
      openedByName: z.string(),
    }),
  ),
  /** Bookings on maintenance seats to move with UC-M05 (or refund, UC-M04). */
  affected: z.array(affectedBookingSchema),
});
export type RoomMaintenance = z.infer<typeof roomMaintenanceSchema>;

/** One showtime that keeps a room from being closed (UC-M03, MC-17). */
export const upcomingShowtimeSchema = z.object({
  id: z.uuid(),
  startsAt: z.string(),
  movieTitle: z.string(),
  soldCount: z.number().int(),
  heldCount: z.number().int(),
});
export type UpcomingShowtime = z.infer<typeof upcomingShowtimeSchema>;
