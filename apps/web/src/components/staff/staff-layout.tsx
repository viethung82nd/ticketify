import { LogOut, MapPin } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { Logo } from '@/components/brand/logo';
import { SkipLink } from '@/components/layout/app-layout';
import { MAIN_ID, useRouteFocus } from '@/components/layout/route-effects';
import { Toaster } from '@/components/ui/toast';
import { ROLE_LABELS } from '@/features/admin-users/role-labels';
import { logout } from '@/features/auth/auth-api';
import { useAuthStore } from '@/features/auth/auth-store';
import { useStaffScope } from '@/features/staff/staff-api';
import { cn } from '@/lib/utils';
import { staffModesFor } from './staff-modes';

/** "Đang trực: Phòng 1, Phòng 2": the rooms this member of staff may work in. */
function ScopeChip() {
  const { data, isError } = useStaffScope();
  if (isError) return null;
  const label = !data
    ? '…'
    : data.allRooms
      ? 'Tất cả phòng'
      : data.rooms.length === 0
        ? 'Chưa được giao phòng'
        : data.rooms.map((room) => room.name).join(', ');
  return (
    <p
      className={cn(
        'hidden max-w-xs items-center gap-1.5 truncate rounded-lg border px-2.5 py-1 text-sm md:flex',
        data && !data.allRooms && data.rooms.length === 0
          ? 'border-destructive/60 text-destructive'
          : 'border-white/10 text-cream',
      )}
      title={label}
    >
      <MapPin className="size-4 shrink-0 text-brand" aria-hidden />
      <span className="text-muted-foreground">Đang trực:</span>
      <span className="truncate font-medium">{label}</span>
    </p>
  );
}

function Account() {
  const user = useAuthStore((state) => state.user);
  const [pending, setPending] = useState(false);
  if (!user) return null;
  return (
    <div className="flex shrink-0 items-center gap-2">
      <div className="hidden text-right leading-tight sm:block">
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
        className="flex h-10 items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground transition-colors hover:bg-white/5 hover:text-cream disabled:opacity-50"
      >
        <LogOut className="size-4" aria-hidden />
        <span className="hidden md:inline">Đăng xuất</span>
        <span className="sr-only md:hidden">Đăng xuất</span>
      </button>
    </div>
  );
}

/**
 * Frame of every `/staff/*` screen: one dense topbar (brand, working mode, rooms on duty,
 * account) over a full-height workspace. No customer header or footer: the counter and the door
 * are working screens, not the shop.
 */
export function StaffLayout() {
  useRouteFocus();
  const role = useAuthStore((state) => state.user?.role);
  const modes = staffModesFor(role);

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <SkipLink />
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/8 bg-surface px-3 sm:px-4">
        <Link to="/staff" aria-label="Ticketify – nhân viên" className="flex items-center gap-2">
          <Logo />
          <span className="rounded-md bg-brand px-1.5 py-0.5 text-[0.6875rem] font-semibold tracking-wide text-brand-foreground">
            STAFF
          </span>
        </Link>
        {modes.length > 1 && (
          <nav aria-label="Chế độ làm việc" className="ml-2 flex rounded-xl bg-sunken p-1">
            {modes.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  cn(
                    'flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
                    isActive
                      ? 'bg-brand text-brand-foreground'
                      : 'text-muted-foreground hover:text-cream',
                  )
                }
              >
                <Icon className="size-4" aria-hidden />
                {label}
              </NavLink>
            ))}
          </nav>
        )}
        <div className="ml-auto flex items-center gap-3">
          <ScopeChip />
          <Account />
        </div>
      </header>
      <main id={MAIN_ID} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none">
        <Outlet />
      </main>
      <Toaster />
    </div>
  );
}
