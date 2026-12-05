import { ReviewFilter } from '@ticketify/shared';
import { ExternalLink, LogOut, Menu, Moon, Sun, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { Logo } from '@/components/brand/logo';
import { SkipLink } from '@/components/layout/app-layout';
import { MAIN_ID, useHashScroll, useRouteFocus } from '@/components/layout/route-effects';
import { Toaster } from '@/components/ui/toast';
import { useNeedsReview } from '@/features/admin-review/admin-review-api';
import { ROLE_LABELS } from '@/features/admin-users/role-labels';
import { logout } from '@/features/auth/auth-api';
import { useAuthStore } from '@/features/auth/auth-store';
import { useNotificationStream } from '@/features/notifications/use-notification-stream';
import { cn } from '@/lib/utils';
import { ADMIN_NAV, adminSectionOf } from './admin-nav';
import { useAdminTheme } from './admin-theme';

const iconButton =
  'flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-line/6 hover:text-cream outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50';

function PendingCount() {
  // Same query as the work queue's first page, so resolving a booking there updates this too.
  const { data } = useNeedsReview({ filter: ReviewFilter.OPEN, page: 1 });
  if (!data?.total) return null;
  return (
    <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-xs font-semibold text-background tabular-nums">
      {data.total}
      <span className="sr-only"> đơn đang chờ</span>
    </span>
  );
}

function initials(fullName: string) {
  const words = fullName.trim().split(/\s+/);
  return (
    (words[0]?.[0] ?? '') + (words.length > 1 ? (words.at(-1)?.[0] ?? '') : '')
  ).toUpperCase();
}

/** Who is signed in, at the foot of the sidebar (Adminator's workspace card). */
function UserCard() {
  const user = useAuthStore((state) => state.user);
  if (!user) return null;
  return (
    <div className="flex items-center gap-3 rounded-lg px-2 py-1.5" title={user.email}>
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand text-sm font-semibold text-brand-foreground"
      >
        {initials(user.fullName)}
      </span>
      <div className="min-w-0 leading-tight">
        <p className="truncate text-sm font-medium text-cream">{user.fullName}</p>
        <p className="truncate text-xs text-muted-foreground">{ROLE_LABELS[user.role]}</p>
      </div>
    </div>
  );
}

function Sidebar({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  return (
    <aside
      id="admin-sidebar"
      className={cn(
        'fixed top-16 bottom-0 left-0 z-40 w-64 flex-col border-r border-border bg-sidebar lg:top-0 lg:flex',
        open ? 'flex' : 'hidden',
      )}
    >
      <div className="mx-4 flex h-16 shrink-0 items-center gap-2 border-b border-border px-1">
        <Link to="/admin/dashboard" onClick={onNavigate} aria-label="Ticketify – quản trị">
          <Logo />
        </Link>
        <span className="text-xs text-muted-foreground">Quản trị</span>
      </div>
      <nav aria-label="Quản trị" className="flex-1 space-y-6 overflow-y-auto px-4 py-5">
        {ADMIN_NAV.map((group) => (
          <div key={group.label}>
            <p className="px-3 pb-2 text-xs font-medium text-muted-foreground">{group.label}</p>
            <ul className="space-y-0.5">
              {group.items.map(({ to, label, icon: Icon, pendingBadge }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
                        isActive
                          ? 'bg-brand-soft text-brand shadow-[inset_3px_0_0_var(--brand)]'
                          : 'text-muted-foreground hover:bg-line/5 hover:text-cream',
                      )
                    }
                  >
                    <Icon className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
                    <span className="truncate">{label}</span>
                    {pendingBadge && <PendingCount />}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="mx-4 shrink-0 border-t border-border py-3">
        <UserCard />
      </div>
    </aside>
  );
}

function Breadcrumb() {
  const { pathname } = useLocation();
  const section = adminSectionOf(pathname);
  if (!section) return null;
  const onList = pathname === section.item.to;
  return (
    <nav aria-label="Vị trí" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-2 text-sm">
        <li className="hidden shrink-0 text-muted-foreground sm:block">{section.group}</li>
        <li aria-hidden className="hidden text-muted-foreground sm:block">
          ›
        </li>
        <li className="truncate">
          {onList ? (
            <span aria-current="page" className="font-semibold text-cream">
              {section.item.label}
            </span>
          ) : (
            <Link to={section.item.to} className="font-semibold text-cream hover:underline">
              {section.item.label}
            </Link>
          )}
        </li>
      </ol>
    </nav>
  );
}

function TopbarActions() {
  const user = useAuthStore((state) => state.user);
  const [theme, toggleTheme] = useAdminTheme();
  const [pending, setPending] = useState(false);
  const dark = theme === 'dark';
  return (
    <div className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        onClick={toggleTheme}
        aria-pressed={dark}
        aria-label="Giao diện tối"
        title={dark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
        className={iconButton}
      >
        {dark ? (
          <Sun className="size-[18px]" aria-hidden />
        ) : (
          <Moon className="size-[18px]" aria-hidden />
        )}
      </button>
      <a
        href="/"
        target="_blank"
        rel="noopener"
        className={cn(iconButton, 'md:w-auto md:gap-2 md:px-3')}
      >
        <ExternalLink className="size-4" aria-hidden />
        <span className="hidden text-sm md:inline">Về trang khách</span>
        <span className="sr-only md:hidden">Về trang khách</span>
        <span className="sr-only"> (mở tab mới)</span>
      </a>
      {user && (
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setPending(true);
            void logout().finally(() => setPending(false));
          }}
          className={cn(iconButton, 'md:w-auto md:gap-2 md:px-3')}
        >
          <LogOut className="size-4" aria-hidden />
          <span className="hidden text-sm md:inline">Đăng xuất</span>
          <span className="sr-only md:hidden">Đăng xuất</span>
        </button>
      )}
    </div>
  );
}

/** Frame of every `/admin/*` page: grouped sidebar, breadcrumb bar, full-width workspace. */
export function AdminLayout() {
  useHashScroll();
  useRouteFocus();
  useNotificationStream();
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <div className="min-h-svh bg-background text-foreground">
      <SkipLink />
      <div className="flex min-h-svh flex-col lg:pl-64">
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b border-border bg-(--overlay) px-4 backdrop-blur-md sm:px-6 xl:px-8">
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="admin-sidebar"
            aria-label={menuOpen ? 'Đóng menu quản trị' : 'Mở menu quản trị'}
            onClick={() => setMenuOpen((open) => !open)}
            className={cn(iconButton, 'text-cream lg:hidden')}
          >
            {menuOpen ? (
              <X className="size-5" aria-hidden />
            ) : (
              <Menu className="size-5" aria-hidden />
            )}
          </button>
          <Breadcrumb />
          <div className="ml-auto">
            <TopbarActions />
          </div>
        </header>
        {/* After the header in the DOM: on small screens the open menu is the next Tab stop. */}
        <Sidebar open={menuOpen} onNavigate={closeMenu} />
        {menuOpen && (
          <div
            aria-hidden
            className="fixed inset-x-0 top-16 bottom-0 z-30 bg-slate-950/50 backdrop-blur-[2px] lg:hidden"
            onClick={closeMenu}
          />
        )}
        <main id={MAIN_ID} tabIndex={-1} className="w-full flex-1 p-4 outline-none sm:p-6 xl:p-8">
          <Outlet />
        </main>
      </div>
      <Toaster />
    </div>
  );
}
