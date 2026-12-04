import { ReviewFilter } from '@ticketify/shared';
import { ExternalLink, LogOut, Menu, X } from 'lucide-react';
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

function PendingCount() {
  // Same query as the work queue's first page, so resolving a booking there updates this too.
  const { data } = useNeedsReview({ filter: ReviewFilter.OPEN, page: 1 });
  if (!data?.total) return null;
  return (
    <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-xs font-semibold text-white tabular-nums">
      {data.total}
      <span className="sr-only"> đơn đang chờ</span>
    </span>
  );
}

function Sidebar({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  return (
    <aside
      id="admin-sidebar"
      className={cn(
        'fixed top-16 bottom-0 left-0 z-40 w-64 flex-col border-r border-white/8 bg-surface lg:top-0 lg:flex',
        open ? 'flex' : 'hidden',
      )}
    >
      <div className="flex h-16 shrink-0 items-center gap-2 border-b border-white/8 px-5">
        <Link to="/admin/dashboard" onClick={onNavigate} aria-label="Ticketify – quản trị">
          <Logo />
        </Link>
        <span className="rounded-md bg-brand px-1.5 py-0.5 text-[0.6875rem] font-semibold tracking-wide text-brand-foreground">
          ADMIN
        </span>
      </div>
      <nav aria-label="Quản trị" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {ADMIN_NAV.map((group) => (
          <div key={group.label}>
            <p className="px-3 pb-1.5 text-xs text-muted-foreground">{group.label}</p>
            <ul className="space-y-0.5">
              {group.items.map(({ to, label, icon: Icon, pendingBadge }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'flex h-9 items-center gap-3 rounded-lg px-3 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
                        isActive
                          ? 'bg-brand font-semibold text-brand-foreground'
                          : 'text-muted-foreground hover:bg-white/5 hover:text-cream',
                      )
                    }
                  >
                    <Icon className="size-4 shrink-0" aria-hidden />
                    <span className="truncate">{label}</span>
                    {pendingBadge && <PendingCount />}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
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
        <li aria-hidden className="hidden text-muted-foreground/60 sm:block">
          /
        </li>
        <li className="truncate">
          {onList ? (
            <span aria-current="page" className="font-medium text-cream">
              {section.item.label}
            </span>
          ) : (
            <Link to={section.item.to} className="font-medium text-cream hover:underline">
              {section.item.label}
            </Link>
          )}
        </li>
      </ol>
    </nav>
  );
}

function AccountActions() {
  const user = useAuthStore((state) => state.user);
  const [pending, setPending] = useState(false);
  if (!user) return null;
  return (
    <div className="flex shrink-0 items-center gap-2">
      <a
        href="/"
        target="_blank"
        rel="noopener"
        className="flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm text-muted-foreground transition-colors hover:bg-white/5 hover:text-cream"
      >
        <ExternalLink className="size-4" aria-hidden />
        <span className="hidden md:inline">Về trang khách</span>
        <span className="sr-only md:hidden">Về trang khách</span>
        <span className="sr-only"> (mở tab mới)</span>
      </a>
      <div className="hidden border-l border-white/8 pl-3 text-right leading-tight sm:block">
        <p className="text-sm font-medium whitespace-nowrap text-cream" title={user.email}>
          {user.fullName}
        </p>
        <p className="text-xs whitespace-nowrap text-muted-foreground">{ROLE_LABELS[user.role]}</p>
      </div>
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          setPending(true);
          void logout().finally(() => setPending(false));
        }}
        className="flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm text-muted-foreground transition-colors hover:bg-white/5 hover:text-cream disabled:opacity-50"
      >
        <LogOut className="size-4" aria-hidden />
        <span className="hidden md:inline">Đăng xuất</span>
        <span className="sr-only md:hidden">Đăng xuất</span>
      </button>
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
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b border-white/8 bg-surface px-4 sm:px-6">
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="admin-sidebar"
            aria-label={menuOpen ? 'Đóng menu quản trị' : 'Mở menu quản trị'}
            onClick={() => setMenuOpen((open) => !open)}
            className="flex size-9 shrink-0 items-center justify-center rounded-lg text-cream transition-colors hover:bg-white/8 lg:hidden"
          >
            {menuOpen ? (
              <X className="size-5" aria-hidden />
            ) : (
              <Menu className="size-5" aria-hidden />
            )}
          </button>
          <Breadcrumb />
          <div className="ml-auto">
            <AccountActions />
          </div>
        </header>
        {/* After the header in the DOM: on small screens the open menu is the next Tab stop. */}
        <Sidebar open={menuOpen} onNavigate={closeMenu} />
        {menuOpen && (
          <div
            aria-hidden
            className="fixed inset-x-0 top-16 bottom-0 z-30 bg-black/60 lg:hidden"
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
