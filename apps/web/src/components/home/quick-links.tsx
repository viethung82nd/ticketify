import { MovieStatus } from '@ticketify/shared';
import {
  CalendarClock,
  ChevronRight,
  Clapperboard,
  Film,
  type LucideIcon,
  ListChecks,
  Activity,
  Ticket,
} from 'lucide-react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';

type Tone = 'yellow' | 'sky' | 'slate' | 'rose' | 'emerald' | 'violet';

/** Full class strings per tone, so Tailwind sees every one of them. */
const TONES: Record<Tone, { tile: string; icon: string; glow: string }> = {
  yellow: {
    tile: 'border-brand/25 from-brand/12',
    icon: 'border-brand/40 bg-brand/15 text-brand',
    glow: 'via-brand/70',
  },
  sky: {
    tile: 'border-sky-400/25 from-sky-400/12',
    icon: 'border-sky-400/40 bg-sky-400/15 text-sky-300',
    glow: 'via-sky-400/70',
  },
  slate: {
    tile: 'border-slate-300/20 from-slate-300/10',
    icon: 'border-slate-300/30 bg-slate-300/10 text-slate-200',
    glow: 'via-slate-300/60',
  },
  rose: {
    tile: 'border-rose-400/25 from-rose-400/12',
    icon: 'border-rose-400/40 bg-rose-400/15 text-rose-300',
    glow: 'via-rose-400/70',
  },
  emerald: {
    tile: 'border-emerald-400/25 from-emerald-400/12',
    icon: 'border-emerald-400/40 bg-emerald-400/15 text-emerald-300',
    glow: 'via-emerald-400/70',
  },
  violet: {
    tile: 'border-violet-400/25 from-violet-400/12',
    icon: 'border-violet-400/40 bg-violet-400/15 text-violet-300',
    glow: 'via-violet-400/70',
  },
};

interface QuickLink {
  to: string;
  eyebrow: string;
  title: string;
  icon: LucideIcon;
  tone: Tone;
}

/** Only pages that exist: every tile leads somewhere real. */
const LINKS: QuickLink[] = [
  {
    to: `/movies?status=${MovieStatus.NOW_SHOWING}`,
    eyebrow: 'Đặt vé ngay',
    title: 'Đang chiếu',
    icon: Clapperboard,
    tone: 'yellow',
  },
  {
    to: `/movies?status=${MovieStatus.COMING_SOON}`,
    eyebrow: 'Sắp ra rạp',
    title: 'Sắp chiếu',
    icon: CalendarClock,
    tone: 'sky',
  },
  { to: '/movies', eyebrow: 'Kho phim', title: 'Tất cả phim', icon: Film, tone: 'slate' },
  { to: '/me/bookings', eyebrow: 'Tài khoản', title: 'Vé của tôi', icon: Ticket, tone: 'rose' },
  { to: '/#rap', eyebrow: 'Hướng dẫn', title: 'Cách đặt vé', icon: ListChecks, tone: 'emerald' },
  { to: '/status', eyebrow: 'Hỗ trợ', title: 'Trạng thái', icon: Activity, tone: 'violet' },
];

/** Row of six coloured shortcut tiles under the header. */
export function QuickLinks() {
  return (
    <nav aria-label="Truy cập nhanh" className="mx-auto max-w-7xl px-4 pt-6">
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {LINKS.map((link) => {
          const tone = TONES[link.tone];
          const Icon = link.icon;
          return (
            <li key={link.to}>
              <Link
                to={link.to}
                className={cn(
                  'group relative flex h-full items-center gap-2.5 overflow-hidden rounded-2xl border bg-gradient-to-br to-surface/80 p-3 transition-transform outline-none hover:-translate-y-0.5 focus-visible:ring-3 focus-visible:ring-ring/50',
                  tone.tile,
                )}
              >
                <span
                  className={cn(
                    'flex size-9 shrink-0 items-center justify-center rounded-xl border',
                    tone.icon,
                  )}
                >
                  <Icon className="size-[18px]" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                    {link.eyebrow}
                  </span>
                  <span className="block truncate text-[15px] font-bold text-cream">
                    {link.title}
                  </span>
                </span>
                <ChevronRight
                  className="hidden size-6 shrink-0 rounded-full bg-white/5 p-1 text-cream/70 transition-colors group-hover:text-cream sm:block xl:hidden 2xl:block"
                  aria-hidden
                />
                {/* Thin glow along the bottom edge, in the tile's colour. */}
                <span
                  aria-hidden
                  className={cn(
                    'absolute inset-x-4 bottom-0 h-px bg-gradient-to-r from-transparent to-transparent',
                    tone.glow,
                  )}
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
