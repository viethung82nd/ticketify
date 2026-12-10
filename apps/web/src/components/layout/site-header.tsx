import { ChevronDown, LogIn, LogOut, Menu, UserRound, X } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { Logo } from '@/components/brand/logo';
import { logout } from '@/features/auth/auth-api';
import { useAuthStore } from '@/features/auth/auth-store';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { cn } from '@/lib/utils';
import { HeaderSearch } from './header-search';
import { navItemsFor } from './nav-items';

/** Nav links: the page on screen gets a red underline, the rest are quiet ink. */
const pillClass = (active: boolean) =>
  cn(
    'relative flex h-10 items-center rounded-md px-3 text-[15px] whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60 after:absolute after:inset-x-3 after:bottom-0.5 after:h-0.5 after:rounded-full after:bg-brand-vivid after:transition-transform after:duration-200 after:ease-(--ease-out)',
    active ? 'text-cream after:scale-x-100' : 'text-cream/80 after:scale-x-0 hover:text-cream',
  );

function useNav() {
  const role = useAuthStore((state) => state.user?.role);
  const { pathname } = useLocation();
  return navItemsFor(role).map((item) => ({ ...item, active: item.isActive(pathname) }));
}

const menuItemClass =
  'flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground outline-none data-highlighted:bg-secondary data-highlighted:text-cream data-disabled:opacity-50';

/** Right-hand side: guest links, or the profile menu (account, tickets, logout). */
function AuthActions({ onNavigate }: { onNavigate?: () => void }) {
  const status = useAuthStore((state) => state.status);
  const user = useAuthStore((state) => state.user);
  const [pending, setPending] = useState(false);

  if (status === 'idle' || status === 'loading') {
    return <span className="h-5 w-28 animate-pulse rounded-full bg-line/10" aria-hidden />;
  }

  if (user) {
    const handleLogout = () => {
      setPending(true);
      onNavigate?.();
      void logout().finally(() => setPending(false));
    };
    return (
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger className="flex h-9 min-w-0 items-center gap-2 rounded-lg px-2 text-sm text-cream transition-colors outline-none hover:bg-line/8 focus-visible:ring-2 focus-visible:ring-ring/60">
          <UserRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="max-w-40 truncate" title={user.email}>
            {user.fullName}
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={10}
            className="z-50 w-56 rounded-xl border border-line/8 bg-popover p-2 shadow-[0_8px_24px_rgb(0_0_0/0.45)] data-[state=open]:animate-in data-[state=open]:fade-in-0"
          >
            <DropdownMenu.Item asChild>
              <Link to="/me/bookings" onClick={onNavigate} className={menuItemClass}>
                Vé của tôi
              </Link>
            </DropdownMenu.Item>
            <DropdownMenu.Item asChild>
              <Link to="/me/profile" onClick={onNavigate} className={menuItemClass}>
                Tài khoản và điểm
              </Link>
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-line/8" />
            <DropdownMenu.Item disabled={pending} onSelect={handleLogout} className={menuItemClass}>
              <LogOut className="size-4" aria-hidden />
              Đăng xuất
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <Link
        to="/login"
        onClick={onNavigate}
        className="flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-cream"
      >
        <LogIn className="size-4" aria-hidden />
        Đăng nhập
      </Link>
      <Link
        to="/register"
        onClick={onNavigate}
        className="flex h-11 items-center rounded-full bg-brand px-6 text-[15px] font-semibold text-brand-foreground transition-colors hover:bg-brand/90"
      >
        Đăng ký
      </Link>
    </div>
  );
}

export function SiteHeader() {
  const items = useNav();
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);

  return (
    <header className="sticky top-0 z-40 bg-background/95 backdrop-blur-sm">
      <div className="mx-auto flex h-20 max-w-7xl items-center gap-8 px-4 sm:px-6">
        <Link to="/" aria-label="Ticketify – trang chủ" onClick={closeMenu} className="shrink-0">
          <Logo />
        </Link>

        {/* Wide screens: the whole nav in one row of pills. */}
        <nav aria-label="Điều hướng chính" className="hidden items-center gap-1 xl:flex">
          {items.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              aria-current={item.active ? 'page' : undefined}
              className={pillClass(item.active)}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex min-w-0 items-center gap-3">
          <HeaderSearch className="hidden w-56 sm:flex 2xl:w-64" />
          <NotificationBell />
          <div className="hidden xl:block">
            <AuthActions />
          </div>
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            aria-label={menuOpen ? 'Đóng menu' : 'Mở menu'}
            onClick={() => setMenuOpen((open) => !open)}
            className="flex size-9 items-center justify-center rounded-lg text-cream transition-colors hover:bg-line/8 xl:hidden"
          >
            {menuOpen ? (
              <X className="size-5" aria-hidden />
            ) : (
              <Menu className="size-5" aria-hidden />
            )}
          </button>
        </div>
      </div>

      {/* Narrower screens: a disclosure panel with the same links. */}
      {menuOpen && (
        <div id="mobile-menu" className="border-t border-line/8 bg-background xl:hidden">
          <div className="mx-auto max-w-7xl space-y-4 px-4 py-4 sm:px-6">
            <HeaderSearch onSearch={closeMenu} className="sm:hidden" />
            <nav aria-label="Điều hướng chính" className="flex flex-wrap gap-1">
              {items.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={closeMenu}
                  aria-current={item.active ? 'page' : undefined}
                  className={pillClass(item.active)}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
            <div className="border-t border-line/8 pt-4">
              <AuthActions onNavigate={closeMenu} />
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
