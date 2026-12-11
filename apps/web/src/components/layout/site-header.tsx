import { ArrowRight, ChevronDown, LogIn, LogOut, Menu, X } from 'lucide-react';
import { DropdownMenu, NavigationMenu } from 'radix-ui';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { Logo } from '@/components/brand/logo';
import { logout } from '@/features/auth/auth-api';
import { useAuthStore } from '@/features/auth/auth-store';
import { useCinemas } from '@/features/cinemas/cinemas-api';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { initials } from '@/lib/initials';
import { cn } from '@/lib/utils';
import { HeaderSearch } from './header-search';
import { type NavItem, navItemsFor } from './nav-items';

/** Nav links inside the glass bar: the page on screen is filled indigo, the rest are quiet ink. */
const pillClass = (active: boolean) =>
  cn(
    'flex h-11 items-center rounded-lg px-4 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
    active ? 'bg-brand text-brand-foreground' : 'text-cream hover:bg-white/70',
  );

function useNav() {
  const role = useAuthStore((state) => state.user?.role);
  const { pathname } = useLocation();
  return navItemsFor(role).map((item) => ({ ...item, active: item.isActive(pathname) }));
}

/** The cinemas as "Name (City)", each opening its page: the content of the "Rạp" menu. */
function CinemaLinks({ onNavigate }: { onNavigate?: () => void }) {
  const { data, isPending, error } = useCinemas();
  const { pathname } = useLocation();
  const note = 'px-3 py-2 text-sm text-muted-foreground';
  if (isPending)
    return (
      <p role="status" className={note}>
        Đang tải danh sách rạp
      </p>
    );
  if (error) return <p className={note}>Không tải được danh sách rạp</p>;
  if (data.length === 0) return <p className={note}>Chưa có rạp nào</p>;
  return (
    <ul className="max-h-96 overflow-y-auto">
      {data.map((cinema) => (
        <li key={cinema.id}>
          <NavigationMenu.Link asChild active={pathname === `/cinemas/${cinema.id}`}>
            <Link
              to={`/cinemas/${cinema.id}`}
              onClick={onNavigate}
              className="block rounded-lg px-3 py-2 text-sm text-cream transition-colors outline-none hover:bg-secondary focus-visible:bg-secondary data-active:font-medium"
            >
              {cinema.name} <span className="text-muted-foreground">({cinema.city})</span>
            </Link>
          </NavigationMenu.Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The main links as pills; "Rạp" opens the cinema list on hover (or click, for touch and
 * keyboard) instead of linking to a page.
 */
function MainNav({
  items,
  onNavigate,
  className,
}: {
  items: (NavItem & { active: boolean })[];
  onNavigate?: () => void;
  className?: string;
}) {
  return (
    <NavigationMenu.Root aria-label="Điều hướng chính" className={className}>
      <NavigationMenu.List className="flex flex-wrap items-center gap-1">
        {items.map((item) => (
          <NavigationMenu.Item key={item.label} className="relative">
            {item.to === null ? (
              <>
                <NavigationMenu.Trigger className={cn(pillClass(item.active), 'group gap-1.5')}>
                  {item.label}
                  <ChevronDown
                    className="size-4 transition-transform group-data-[state=open]:rotate-180"
                    aria-hidden
                  />
                </NavigationMenu.Trigger>
                {/* Padding, not margin, above the list: the pointer crosses it without leaving the menu. */}
                <NavigationMenu.Content className="absolute top-full left-0 z-50 pt-2">
                  <div className="w-[min(20rem,calc(100vw-3rem))] rounded-2xl border border-line/8 bg-popover p-2 shadow-card">
                    <CinemaLinks onNavigate={onNavigate} />
                  </div>
                </NavigationMenu.Content>
              </>
            ) : (
              <NavigationMenu.Link asChild active={item.active}>
                <Link to={item.to} onClick={onNavigate} className={pillClass(item.active)}>
                  {item.label}
                </Link>
              </NavigationMenu.Link>
            )}
          </NavigationMenu.Item>
        ))}
      </NavigationMenu.List>
    </NavigationMenu.Root>
  );
}

const menuItemClass =
  'flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground outline-none data-highlighted:bg-secondary data-highlighted:text-cream data-disabled:opacity-50';

/** Right-hand side: guest links, or the profile menu (account, tickets, logout). */
function AuthActions({ onNavigate }: { onNavigate?: () => void }) {
  const status = useAuthStore((state) => state.status);
  const user = useAuthStore((state) => state.user);
  const [pending, setPending] = useState(false);

  if (status === 'idle' || status === 'loading') {
    return <span className="mx-2 h-5 w-28 animate-pulse rounded-full bg-line/10" aria-hidden />;
  }

  if (user) {
    const handleLogout = () => {
      setPending(true);
      onNavigate?.();
      void logout().finally(() => setPending(false));
    };
    return (
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger className="flex h-11 min-w-0 items-center gap-2 rounded-lg pr-3 pl-1.5 text-sm font-medium text-cream transition-colors outline-none hover:bg-white/70 focus-visible:ring-2 focus-visible:ring-ring/60">
          <span
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-peach text-xs font-semibold text-[#232246]"
          >
            {initials(user.fullName)}
          </span>
          <span className="max-w-40 truncate" title={user.email}>
            {user.fullName}
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={10}
            className="z-50 w-56 rounded-2xl border border-line/8 bg-popover p-2 shadow-card data-[state=open]:animate-in data-[state=open]:fade-in-0"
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
    <div className="flex items-center gap-1">
      <Link
        to="/login"
        onClick={onNavigate}
        className="flex h-11 items-center gap-2 rounded-lg px-4 text-sm font-medium text-cream transition-colors hover:bg-white/70"
      >
        <LogIn className="size-4" aria-hidden />
        Đăng nhập
      </Link>
      <Link
        to="/register"
        onClick={onNavigate}
        className="flex h-11 items-center gap-2 rounded-lg bg-brand pr-2 pl-5 text-sm font-medium text-brand-foreground transition-colors hover:bg-brand/90"
      >
        Đăng ký
        <span
          aria-hidden
          className="flex size-7 items-center justify-center rounded-md bg-peach text-[#232246]"
        >
          <ArrowRight className="size-4" />
        </span>
      </Link>
    </div>
  );
}

/**
 * Three glass pills floating over the page, as in the owner's reference: the logo; the nav and the
 * search; the notifications and the account. Narrow screens fold the nav into a disclosure panel.
 */
export function SiteHeader() {
  const items = useNav();
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);

  return (
    <header className="sticky top-0 z-40 pt-3">
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-3 sm:px-6">
        <Link
          to="/"
          aria-label="Ticketify – trang chủ"
          onClick={closeMenu}
          className="glass flex h-14 shrink-0 items-center rounded-2xl pr-5 pl-2.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Logo />
        </Link>

        <div className="glass hidden h-14 min-w-0 flex-1 items-center gap-1 rounded-2xl p-1.5 sm:flex">
          {/* Wide screens: the whole nav in the bar, then the search. */}
          <MainNav items={items} className="hidden xl:block" />
          <span aria-hidden className="mx-2 hidden h-6 w-px bg-line/12 xl:block" />
          <HeaderSearch className="min-w-0 flex-1" />
        </div>

        <div className="glass ml-auto flex h-14 shrink-0 items-center gap-1 rounded-2xl px-1.5 sm:ml-0">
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
            className="flex size-11 items-center justify-center rounded-lg text-cream transition-colors hover:bg-white/70 xl:hidden"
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
        <div id="mobile-menu" className="mx-auto mt-2 max-w-7xl px-3 sm:px-6 xl:hidden">
          <div className="glass space-y-4 rounded-3xl p-4">
            <HeaderSearch onSearch={closeMenu} className="bg-surface-raised sm:hidden" />
            <MainNav items={items} onNavigate={closeMenu} />
            <div className="border-t border-line/8 pt-4">
              <AuthActions onNavigate={closeMenu} />
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
