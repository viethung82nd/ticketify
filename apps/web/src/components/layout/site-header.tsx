import { LogIn, LogOut, Menu, UserRound, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { Logo } from '@/components/brand/logo';
import { logout } from '@/features/auth/auth-api';
import { useAuthStore } from '@/features/auth/auth-store';
import { useGenres } from '@/features/catalog/use-catalog';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { cn } from '@/lib/utils';
import { GenreMenu } from './genre-menu';
import { HeaderSearch } from './header-search';
import { isGenreMenuActive, navItemsFor } from './nav-items';

/** Pill links: the page on screen is yellow-tinted, like a selected tab. */
const pillClass = (active: boolean) =>
  cn(
    'rounded-xl px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors',
    active
      ? 'bg-brand/15 text-brand ring-1 ring-brand/40'
      : 'text-cream/85 hover:bg-white/5 hover:text-cream',
  );

function useNav() {
  const role = useAuthStore((state) => state.user?.role);
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  return {
    items: navItemsFor(role).map((item) => ({ ...item, active: item.isActive(pathname, params) })),
    genresActive: isGenreMenuActive(pathname, params),
  };
}

/** Right-hand side: guest links or the signed-in user's name + logout. */
function AuthActions({ onNavigate }: { onNavigate?: () => void }) {
  const status = useAuthStore((state) => state.status);
  const user = useAuthStore((state) => state.user);
  const [pending, setPending] = useState(false);

  if (status === 'idle' || status === 'loading') {
    return <span className="h-5 w-28 animate-pulse rounded-full bg-white/10" aria-hidden />;
  }

  if (user) {
    const handleLogout = () => {
      setPending(true);
      onNavigate?.();
      void logout().finally(() => setPending(false));
    };
    return (
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex min-w-0 items-center gap-2 text-sm text-cream">
          <UserRound className="size-4 shrink-0 text-brand" aria-hidden />
          <span className="max-w-40 truncate" title={user.email}>
            {user.fullName}
          </span>
        </span>
        <button
          type="button"
          onClick={handleLogout}
          disabled={pending}
          className="flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1 text-sm text-muted-foreground transition-colors hover:text-cream disabled:opacity-50"
        >
          <LogOut className="size-4" aria-hidden />
          Đăng xuất
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1">
      <Link
        to="/login"
        onClick={onNavigate}
        className="flex items-center gap-1.5 rounded-full px-3 py-2 text-sm text-cream transition-colors hover:text-brand"
      >
        <LogIn className="size-4" aria-hidden />
        Đăng nhập
      </Link>
      <Link
        to="/register"
        onClick={onNavigate}
        className="rounded-full px-3 py-2 text-sm font-semibold text-brand transition-opacity hover:opacity-80"
      >
        Đăng ký
      </Link>
    </div>
  );
}

export function SiteHeader() {
  const { items, genresActive } = useNav();
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);

  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-sunken/85 backdrop-blur">
      <div className="mx-auto flex h-18 max-w-7xl items-center gap-4 px-4">
        <Link to="/" aria-label="Ticketify – trang chủ" onClick={closeMenu} className="shrink-0">
          <Logo />
        </Link>

        {/* Wide screens: the whole nav in one row of pills. */}
        <nav
          aria-label="Điều hướng chính"
          className="hidden items-center gap-1 rounded-2xl border border-white/10 bg-surface/60 p-1 xl:flex"
        >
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
          <GenreMenu triggerClassName={pillClass(genresActive)} />
        </nav>

        <div className="ml-auto flex min-w-0 items-center gap-2">
          <HeaderSearch className="hidden w-52 sm:flex 2xl:w-64" />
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
            className="rounded-xl p-2 text-cream xl:hidden"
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
        <div id="mobile-menu" className="border-t border-white/10 bg-surface xl:hidden">
          <div className="mx-auto max-w-7xl space-y-4 px-4 py-4">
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
            <GenreChips onNavigate={closeMenu} />
            <div className="border-t border-white/10 pt-3">
              <AuthActions onNavigate={closeMenu} />
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

/** Genres as chips in the mobile menu (a dropdown inside a disclosure is awkward to use). */
function GenreChips({ onNavigate }: { onNavigate: () => void }) {
  const genres = useGenres();
  if (!genres.data?.length) return null;
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
        Thể loại
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {genres.data.map((genre) => (
          <li key={genre.id}>
            <Link
              to={`/movies?genre=${genre.slug}`}
              onClick={onNavigate}
              className="block rounded-lg border border-white/10 px-2.5 py-1 text-xs text-cream/85 hover:border-brand/50 hover:text-brand"
            >
              {genre.name}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
