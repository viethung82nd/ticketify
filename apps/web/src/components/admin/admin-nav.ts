import {
  ArrowLeftRight,
  BarChart3,
  Building2,
  CalendarClock,
  DoorOpen,
  Film,
  LayoutDashboard,
  MessageSquareText,
  Popcorn,
  Receipt,
  ShieldAlert,
  Store,
  Tags,
  TicketPercent,
  Users,
  WalletCards,
  type LucideIcon,
} from 'lucide-react';

interface AdminNavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Shows the open needs-review count next to the label. */
  pendingBadge?: boolean;
  /** Active on this exact page only, not on the pages under it. */
  end?: boolean;
}

type Nav = { label: string; items: AdminNavItem[] }[];

export const ADMIN_NAV: Nav = [
  {
    label: 'Tổng quan',
    items: [
      { to: '/admin/dashboard', label: 'Tổng quan', icon: LayoutDashboard },
      { to: '/admin/reports', label: 'Báo cáo', icon: BarChart3 },
    ],
  },
  {
    label: 'Nội dung & Rạp',
    items: [
      { to: '/admin/movies', label: 'Phim', icon: Film },
      { to: '/admin/genres', label: 'Thể loại', icon: Tags },
      { to: '/admin/cinemas', label: 'Rạp', icon: Building2 },
      { to: '/admin/rooms', label: 'Phòng chiếu', icon: DoorOpen },
    ],
  },
  {
    label: 'Lịch & Kinh doanh',
    items: [
      { to: '/admin/showtimes', label: 'Suất chiếu', icon: CalendarClock },
      { to: '/admin/pricing', label: 'Giá vé & ngày lễ', icon: WalletCards },
      { to: '/admin/combos', label: 'Combo', icon: Popcorn },
      { to: '/admin/vouchers', label: 'Voucher', icon: TicketPercent },
    ],
  },
  {
    label: 'Giao dịch & Đối soát',
    items: [
      { to: '/admin/bookings', label: 'Đơn hàng', icon: Receipt },
      { to: '/admin/review', label: 'Đơn cần xử lý', icon: ShieldAlert, pendingBadge: true },
      { to: '/admin/reconciliation', label: 'Đối soát', icon: ArrowLeftRight },
    ],
  },
  {
    label: 'Hệ thống',
    items: [
      { to: '/admin/users', label: 'Người dùng', icon: Users },
      { to: '/admin/reviews', label: 'Đánh giá phim', icon: MessageSquareText },
    ],
  },
];

const MANAGER_PATH = /^\/manager\/cinemas\/([^/]+)/;

/** The sidebar of a cinema manager (docs/MULTI_CINEMA.md): one cinema's pages, or the picker. */
export function managerNav(cinemaId?: string): Nav {
  const mine = { to: '/manager', label: 'Rạp của tôi', icon: Store, end: true };
  if (!cinemaId) return [{ label: 'Quản lý rạp', items: [mine] }];
  const base = `/manager/cinemas/${cinemaId}`;
  return [
    {
      label: 'Rạp',
      items: [
        { to: base, label: 'Tổng quan', icon: LayoutDashboard, end: true },
        { to: `${base}/rooms`, label: 'Phòng chiếu', icon: DoorOpen },
        { to: `${base}/showtimes`, label: 'Suất chiếu', icon: CalendarClock },
        { to: `${base}/bookings`, label: 'Đơn hàng', icon: Receipt },
        { to: `${base}/team`, label: 'Nhân sự', icon: Users },
      ],
    },
    { label: 'Quản lý rạp', items: [mine] },
  ];
}

/** The sidebar for a page: a manager's under `/manager`, the platform admin's elsewhere. */
export function navOf(pathname: string): Nav {
  if (!pathname.startsWith('/manager')) return ADMIN_NAV;
  return managerNav(MANAGER_PATH.exec(pathname)?.[1]);
}

/** The group and item of the page on screen; sub-pages (`/admin/movies/new`) count as their list. */
export function adminSectionOf(pathname: string) {
  let found: { group: string; item: AdminNavItem } | null = null;
  for (const group of navOf(pathname)) {
    for (const item of group.items) {
      const { to } = item;
      const matches = pathname === to || (!item.end && pathname.startsWith(`${to}/`));
      // The longest match wins: `/manager/cinemas/x/rooms` is "Phòng chiếu", not "Tổng quan".
      if (matches && (!found || to.length > found.item.to.length))
        found = { group: group.label, item };
    }
  }
  return found;
}
