import { MovieStatus } from '@ticketify/shared';
import {
  Activity,
  CalendarClock,
  Clapperboard,
  Film,
  ListChecks,
  type LucideIcon,
  Ticket,
} from 'lucide-react';
import { Link } from 'react-router';

interface QuickLink {
  to: string;
  eyebrow: string;
  title: string;
  icon: LucideIcon;
}

/** Only pages that exist: every link leads somewhere real. */
const LINKS: QuickLink[] = [
  {
    to: `/movies?status=${MovieStatus.NOW_SHOWING}`,
    eyebrow: 'Đặt vé ngay',
    title: 'Đang chiếu',
    icon: Clapperboard,
  },
  {
    to: `/movies?status=${MovieStatus.COMING_SOON}`,
    eyebrow: 'Sắp ra rạp',
    title: 'Sắp chiếu',
    icon: CalendarClock,
  },
  { to: '/movies', eyebrow: 'Kho phim', title: 'Tất cả phim', icon: Film },
  { to: '/me/bookings', eyebrow: 'Tài khoản', title: 'Vé của tôi', icon: Ticket },
  { to: '/#rap', eyebrow: 'Hướng dẫn', title: 'Cách đặt vé', icon: ListChecks },
  { to: '/status', eyebrow: 'Hỗ trợ', title: 'Trạng thái', icon: Activity },
];

/** Six shortcuts in one quiet strip under the hero: icon, page name and a short hint. */
export function QuickLinks() {
  return (
    <nav aria-label="Truy cập nhanh" className="mx-auto max-w-7xl px-4 pt-8 sm:px-6">
      <ul className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-white/8 bg-white/8 md:grid-cols-3 xl:grid-cols-6">
        {LINKS.map((link) => {
          const Icon = link.icon;
          return (
            <li key={link.to} className="bg-surface">
              <Link
                to={link.to}
                className="flex h-full items-center gap-3 px-4 py-4 transition-colors outline-none hover:bg-surface-raised focus-visible:bg-surface-raised focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
              >
                <Icon
                  className="size-[18px] shrink-0 text-muted-foreground"
                  strokeWidth={1.5}
                  aria-hidden
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-cream">
                    {link.title}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {link.eyebrow}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
