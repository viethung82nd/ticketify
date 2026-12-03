import { MovieStatus, Role } from '@ticketify/shared';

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
  {
    to: `/movies?status=${MovieStatus.NOW_SHOWING}`,
    label: 'Đang chiếu',
    isActive: moviesWithStatus(MovieStatus.NOW_SHOWING),
  },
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
  if (role === Role.STAFF || role === Role.TICKET_CHECKER || role === Role.ADMIN) {
    items.push({ to: '/staff', label: 'Soát vé', isActive: startsWith('/staff') });
  }
  if (role === Role.ADMIN) {
    items.push({ to: '/admin/movies', label: 'Quản trị', isActive: startsWith('/admin') });
  }
  return items;
}

/** The genre menu is "on" for the movie list without a status tab (all movies or one genre). */
export const isGenreMenuActive = (pathname: string, search: URLSearchParams) =>
  pathname === '/movies' && !search.get('status');
