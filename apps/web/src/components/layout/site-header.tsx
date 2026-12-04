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

/** Nav links: the page on screen is full-strength text on a faint surface step. */
const pillClass = (active: boolean) =>
  cn(
    'flex h-9 items-center rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
    active ? 'bg-white/8 text-cream' : 'text-muted-foreground hover:text-cream',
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
          <UserRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="max-w-40 truncate" title={user.email}>
            {user.fullName}
          </span>
        </span>
        <button
          type="button"
          onClick={handleLogout}
          disabled={pending}
          className="flex h-9 shrink-0 items-center gap-2 rounded-lg px-2 text-sm text-muted-foreground transition-colors hover:text-cream disabled:opacity-50"
        >
          <LogOut className="size-4" aria-hidden />
          Đăng xuất
        </button>
      </div>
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
        className="flex h-9 items-center rounded-lg bg-brand px-4 text-sm font-medium text-brand-foreground transition-colors hover:bg-brand/90"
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
    <header className="sticky top-0 z-40 border-b border-white/8 bg-sunken">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-6 px-4 sm:px-6">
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
          <GenreMenu triggerClassName={pillClass(genresActive)} />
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
            className="flex size-9 items-center justify-center rounded-lg text-cream transition-colors hover:bg-white/8 xl:hidden"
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
        <div id="mobile-menu" className="border-t border-white/8 bg-sunken xl:hidden">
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
            <GenreChips onNavigate={closeMenu} />
            <div className="border-t border-white/8 pt-4">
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
      <p className="text-xs text-muted-foreground">Thể loại</p>
      <ul className="flex flex-wrap gap-2">
        {genres.data.map((genre) => (
          <li key={genre.id}>
            <Link
              to={`/movies?genre=${genre.slug}`}
              onClick={onNavigate}
              className="flex h-8 items-center rounded-md border border-white/8 px-3 text-sm text-cream transition-colors hover:bg-white/8"
            >
              {genre.name}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
