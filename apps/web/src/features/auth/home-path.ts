import { Role } from '@ticketify/shared';

/** Where a sign-in lands when no page asked for it: admins start in the admin area. */
export const homePathFor = (role: Role | undefined): string =>
  role === Role.ADMIN ? '/admin/dashboard' : '/';
