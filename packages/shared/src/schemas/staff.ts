import { z } from 'zod';
import { Permission, rolesWith } from './admin-users.js';
import type { Role } from '../enums.js';

/** Counter staff area (`/staff/*`, UC-S01–S06, docs/STAFF_PLAN.md). */

/** Every role that has a screen in the staff area: it sells, checks tickets or reports seats. */
export const STAFF_AREA_ROLES: readonly Role[] = [
  ...new Set(
    [Permission.POS_SELL, Permission.CHECK_IN, Permission.SEAT_INCIDENT].flatMap(rolesWith),
  ),
];

/** `GET /staff/scope`: the rooms the member of staff works in (D1: scope by room). */
export const staffScopeSchema = z.object({
  /** `true` for roles without a room scope (ADMIN, the legacy STAFF): every room. */
  allRooms: z.boolean(),
  rooms: z.array(z.object({ id: z.uuid(), name: z.string() })),
});
export type StaffScope = z.infer<typeof staffScopeSchema>;
