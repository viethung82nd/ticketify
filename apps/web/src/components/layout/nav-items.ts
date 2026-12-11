import { can, Permission, type Role, STAFF_AREA_ROLES } from '@ticketify/shared';

export interface NavItem {
  /** The page it links to, or `null` for "Rạp", which opens the list of cinemas instead. */
  to: string | null;
  label: string;
  /** Whether the item is the page on screen. */
  isActive: (pathname: string) => boolean;
}

const startsWith = (prefix: string) => (pathname: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

// The logo links home; the signed-in user's pages live in the profile menu.
const PUBLIC_NAV: NavItem[] = [
  { to: null, label: 'Rạp', isActive: startsWith('/cinemas') },
  { to: '/showtimes', label: 'Lịch chiếu', isActive: (pathname) => pathname === '/showtimes' },
];

/** The header links for a visitor with this role (`undefined` = signed out). */
export function navItemsFor(role: Role | undefined): NavItem[] {
  const items = [...PUBLIC_NAV];
  // The permission matrix (UC-A08) decides, as on the API.
  if (role && STAFF_AREA_ROLES.includes(role)) {
    items.push({ to: '/staff', label: 'Nhân viên', isActive: startsWith('/staff') });
  }
  if (can(role, Permission.USERS_MANAGE)) {
    items.push({ to: '/admin/movies', label: 'Quản trị', isActive: startsWith('/admin') });
  }
  return items;
}
