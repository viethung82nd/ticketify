import {
  ArrowLeftRight,
  BarChart3,
  CalendarClock,
  DoorOpen,
  Film,
  LayoutDashboard,
  MessageSquareText,
  Popcorn,
  Receipt,
  ShieldAlert,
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
}

export const ADMIN_NAV: { label: string; items: AdminNavItem[] }[] = [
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

/** The group and item of the page on screen; sub-pages (`/admin/movies/new`) count as their list. */
export function adminSectionOf(pathname: string) {
  for (const group of ADMIN_NAV) {
    const item = group.items.find(({ to }) => pathname === to || pathname.startsWith(`${to}/`));
    if (item) return { group: group.label, item };
  }
  return null;
}
