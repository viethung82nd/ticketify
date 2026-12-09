import { can, MovieStatus, Permission, type Role, STAFF_AREA_ROLES } from '@ticketify/shared';

export interface NavItem {
  to: string;
  label: string;
  /** Whether the item is the page on screen. NavLink alone ignores `?status=`. */
  isActive: (pathname: string, search: URLSearchParams) => boolean;
}

const startsWith = (prefix: string) => (pathname: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

const moviesWithStatus = (status: MovieStatus) => (pathname: string, search: URLSearchParams) =>
  pathname === '/movies' && search.get('status') === status;

const PUBLIC_NAV: NavItem[] = [
  { to: '/', label: 'Trang chủ', isActive: (pathname) => pathname === '/' },
  { to: '/showtimes', label: 'Lịch chiếu', isActive: (pathname) => pathname === '/showtimes' },
  { to: '/cinemas', label: 'Rạp', isActive: startsWith('/cinemas') },
  {
    to: `/movies?status=${MovieStatus.COMING_SOON}`,
    label: 'Sắp chiếu',
    isActive: moviesWithStatus(MovieStatus.COMING_SOON),
  },
];

/** The header links for a visitor with this role (`undefined` = signed out). */
export function navItemsFor(role: Role | undefined): NavItem[] {
  const items = [...PUBLIC_NAV];
  if (role) items.push({ to: '/me/bookings', label: 'Vé của tôi', isActive: startsWith('/me') });
  // The permission matrix (UC-A08) decides, as on the API.
  if (role && STAFF_AREA_ROLES.includes(role)) {
    items.push({ to: '/staff', label: 'Nhân viên', isActive: startsWith('/staff') });
  }
  if (can(role, Permission.USERS_MANAGE)) {
    items.push({ to: '/admin/movies', label: 'Quản trị', isActive: startsWith('/admin') });
  }
  return items;
}

/** The genre menu is "on" for the movie list without a status tab (all movies or one genre). */
export const isGenreMenuActive = (pathname: string, search: URLSearchParams) =>
  pathname === '/movies' && !search.get('status');
