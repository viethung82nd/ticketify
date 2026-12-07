import { Role, STAFF_AREA_ROLES } from '@ticketify/shared';
import { staffHomeFor } from '@/components/staff/staff-modes';

/**
 * Where a sign-in lands when no page asked for it: admins start in the admin area, cinema managers
 * in theirs, counter staff at their first working screen, everyone else on the home page.
 */
export const homePathFor = (role: Role | undefined): string => {
  if (role === Role.ADMIN) return '/admin/dashboard';
  if (role === Role.CINEMA_MANAGER) return '/manager';
  if (role && STAFF_AREA_ROLES.includes(role)) return staffHomeFor(role);
  return '/';
};
