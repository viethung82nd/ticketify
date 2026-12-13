/**
 * Users, roles, room scopes and account locks (UC-A08). The permission matrix is the one source
 * for the API's role guards and the web menu.
 */
import { z } from 'zod';
import { MemberTier, Role } from '../enums.js';

export const Permission = {
  CATALOG_MANAGE: 'catalog.manage',
  SHOWTIMES_MANAGE: 'showtimes.manage',
  PRICING_MANAGE: 'pricing.manage',
  COMBOS_MANAGE: 'combos.manage',
  VOUCHERS_MANAGE: 'vouchers.manage',
  BOOKINGS_ADMIN: 'bookings.admin',
  REPORTS_VIEW: 'reports.view',
  USERS_MANAGE: 'users.manage',
  REVIEWS_MODERATE: 'reviews.moderate',
  /** Scanning tickets at the door; scoped roles only for their rooms. */
  CHECK_IN: 'tickets.check_in',
  /** Selling tickets and snacks at the counter (UC-S01–S04); scoped roles only for their rooms. */
  POS_SELL: 'pos.sell',
  /** Taking a broken seat out of sale (UC-S06); scoped roles only for their rooms. */
  SEAT_INCIDENT: 'seats.incident',
  /** Buying tickets for oneself (every signed-in user). */
  BOOK: 'bookings.book',
} as const;
export type Permission = (typeof Permission)[keyof typeof Permission];

const ALL = Object.values(Permission);

/** What each role may do. ADMIN may do everything. */
export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  [Role.USER]: [Permission.BOOK],
  [Role.ADMIN]: ALL,
  /** Kept for compatibility: the door staff of before 12/2026, every room. */
  [Role.STAFF]: [Permission.BOOK, Permission.CHECK_IN, Permission.SEAT_INCIDENT],
  [Role.CINEMA_MANAGER]: [
    Permission.BOOK,
    Permission.CHECK_IN,
    Permission.POS_SELL,
    Permission.SEAT_INCIDENT,
  ],
  [Role.POS_STAFF]: [Permission.BOOK, Permission.POS_SELL],
  [Role.TICKET_CHECKER]: [Permission.BOOK, Permission.CHECK_IN, Permission.SEAT_INCIDENT],
};

/**
 * Roles that act only on the rooms of their scope (`staff_room_scopes`). A CINEMA_MANAGER is
 * scoped too, but by the cinemas they manage (`cinema_managers`, docs/product/multi-cinema.md).
 */
export const SCOPED_ROLES: readonly Role[] = [Role.POS_STAFF, Role.TICKET_CHECKER];

export const can = (role: Role | undefined, permission: Permission): boolean =>
  role !== undefined && ROLE_PERMISSIONS[role].includes(permission);

/** Every role holding `permission`, for `@Roles(...)`. */
export const rolesWith = (permission: Permission): Role[] =>
  (Object.keys(ROLE_PERMISSIONS) as Role[]).filter((role) => can(role, permission));

/** Internal accounts: the "Nhân sự" tab of `/admin/users`; USER is the "Khách hàng" tab. */
export const INTERNAL_ROLES: readonly Role[] = [
  Role.ADMIN,
  Role.CINEMA_MANAGER,
  Role.POS_STAFF,
  Role.TICKET_CHECKER,
  Role.STAFF,
];

/** `GET /admin/users?type=`. */
export const AdminUserType = { STAFF: 'staff', CUSTOMER: 'customer' } as const;
export type AdminUserType = (typeof AdminUserType)[keyof typeof AdminUserType];

/** `GET /admin/users?status=`. */
export const AdminUserStatus = { ACTIVE: 'active', LOCKED: 'locked' } as const;
export type AdminUserStatus = (typeof AdminUserStatus)[keyof typeof AdminUserStatus];

export const ADMIN_USER_LIMITS = {
  pageSizeDefault: 20,
  pageSizeMax: 100,
  lockReasonMax: 500,
  queryMax: 100,
} as const;

// ─── Requests ───

export const updateUserRoleSchema = z.object({ role: z.enum(Role) });
export type UpdateUserRole = z.infer<typeof updateUserRoleSchema>;

/**
 * `PUT /manager/cinemas/:cinemaId/staff/:userId/rooms` (CINEMA_MANAGER only): the whole pick, rooms
 * of that cinema; empty = every room of it.
 */
export const setRoomScopeSchema = z.object({ roomIds: z.array(z.uuid()).max(100) });
export type SetRoomScope = z.infer<typeof setRoomScopeSchema>;

/** `PUT /admin/users/:id/cinema` (ADMIN): the cinema of a POS_STAFF or TICKET_CHECKER without one. */
export const setUserCinemaSchema = z.object({ cinemaId: z.uuid() });
export type SetUserCinema = z.infer<typeof setUserCinemaSchema>;

export const lockUserSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, { error: 'Vui lòng nhập lý do' })
    .max(ADMIN_USER_LIMITS.lockReasonMax),
});
export type LockUser = z.infer<typeof lockUserSchema>;

// ─── Responses ───

export const adminUserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  fullName: z.string(),
  phone: z.string().nullable(),
  role: z.enum(Role),
  lockedAt: z.string().nullable(),
  lockedReason: z.string().nullable(),
  rooms: z.array(z.object({ id: z.uuid(), name: z.string() })),
  /**
   * Where they work: the cinema of a POS_STAFF / TICKET_CHECKER (`cinema_staff`, at most one),
   * the cinemas a CINEMA_MANAGER runs now (`cinema_managers`); empty for everyone else.
   */
  cinemas: z.array(z.object({ id: z.uuid(), name: z.string() })),
  tier: z.enum(MemberTier),
  pointsBalance: z.number().int(),
  /** Tickets of their CONFIRMED bookings. */
  ticketCount: z.number().int(),
  createdAt: z.string(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

export const AdminUserErrorCode = {
  USER_NOT_FOUND: 'USER_NOT_FOUND',
  /** 422: an admin cannot lock themselves or change their own role. */
  CANNOT_CHANGE_SELF: 'CANNOT_CHANGE_SELF',
  /** 409: the change would leave no active ADMIN. */
  LAST_ADMIN: 'LAST_ADMIN',
  /** 422: room ids that do not exist; `details.roomIds`. */
  INVALID_ROOMS: 'INVALID_ROOMS',
  /** 422: only POS_STAFF and TICKET_CHECKER have a room scope (managers: by cinema). */
  NOT_SCOPED_ROLE: 'NOT_SCOPED_ROLE',
  /** 403: a CINEMA_MANAGER acting on someone who is not an employee of a cinema they run. */
  USER_OUT_OF_SCOPE: 'USER_OUT_OF_SCOPE',
  /** 409: the employee already works for a cinema (moving would orphan their shifts). */
  STAFF_HAS_CINEMA: 'STAFF_HAS_CINEMA',
  /** 403: the showtime's room is not in the staff member's scope (or managed cinemas). */
  ROOM_OUT_OF_SCOPE: 'ROOM_OUT_OF_SCOPE',
} as const;
export type AdminUserErrorCode = (typeof AdminUserErrorCode)[keyof typeof AdminUserErrorCode];
