import { PosShiftStatus } from '@ticketify/shared';
import { DropdownMenu } from 'radix-ui';
import { Clock3, LogOut, MapPin, Moon, Sun, Wifi, WifiOff } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { topbarIconButton, useAdminTheme } from '@/components/admin/admin-theme';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/brand/logo';
import { SkipLink } from '@/components/layout/app-layout';
import { MAIN_ID, useRouteFocus } from '@/components/layout/route-effects';
import { Toaster } from '@/components/ui/toast';
import { ROLE_LABELS } from '@/features/admin-users/role-labels';
import { useMyTills } from '@/features/cinema-ops/ops-api';
import { logout } from '@/features/auth/auth-api';
import { useAuthStore } from '@/features/auth/auth-store';
import { Select } from '@/components/ui/select';
import { useDutyRoom } from '@/features/staff/duty-room';
import { useStaffScope } from '@/features/staff/staff-api';
import { cinemaTime } from '@/lib/cinema-time';
import { initials } from '@/lib/initials';
import { cn } from '@/lib/utils';
import { staffModesFor } from './staff-modes';

/**
 * "Đang trực: Phòng 1, Phòng 2": the rooms this member of staff may work in. With more than one,
 * it is a picker that narrows the showtime lists to the room this device is on duty at. Door only:
 * the counter works for the whole cinema.
 */
function ScopeChip() {
  const { data, isError } = useStaffScope();
  const { roomId, setRoomId } = useDutyRoom();
  if (isError) return null;
  if (data && data.rooms.length > 1) {
    const current = data.rooms.some((room) => room.id === roomId) ? roomId : null;
    return (
      <label className="hidden h-9 items-center gap-1.5 rounded-lg border border-border bg-surface pl-3 text-sm text-cream md:flex">
        <MapPin className="size-4 shrink-0 text-brand" aria-hidden />
        <span className="text-muted-foreground">Đang trực:</span>
        <Select
          value={current ?? ''}
          onChange={(event) => setRoomId(event.target.value || null)}
          aria-label="Phòng đang trực"
          className="h-8 w-auto border-0 bg-transparent pr-7 pl-1 font-medium md:text-sm"
        >
          <option value="">Tất cả phòng</option>
          {data.rooms.map((room) => (
            <option key={room.id} value={room.id}>
              {room.name}
            </option>
          ))}
        </Select>
      </label>
    );
  }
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
        'hidden h-9 max-w-xs items-center gap-1.5 truncate rounded-lg border bg-surface px-3 text-sm md:flex',
        data && !data.allRooms && data.rooms.length === 0
          ? 'border-destructive/60 text-destructive'
          : 'border-border text-cream',
      )}
      title={label}
    >
      <MapPin className="size-4 shrink-0 text-brand" aria-hidden />
      <span className="text-muted-foreground">Đang trực:</span>
      <span className="truncate font-medium">{label}</span>
    </p>
  );
}

/** The counter's title: the cinema it sells for (from `cinema_staff`), then who is selling. */
function CounterTitle() {
  const { data } = useStaffScope();
  const name = useAuthStore((state) => state.user?.fullName);
  return (
    <Link
      to="/staff"
      className="min-w-0 leading-tight outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      <span className="block truncate text-lg font-semibold text-cream">
        {data ? data.cinemas.map((cinema) => cinema.name).join(', ') || 'Chưa được giao rạp' : '…'}
      </span>
      <span className="block truncate text-xs text-muted-foreground">Quầy bán vé · {name}</span>
    </Link>
  );
}

/** Nothing sells outside an open shift: the header says whether one is open, and since when. */
function ShiftStatus() {
  const { data } = useMyTills();
  if (!data) return null;
  const open = data.find((till) => till.status === PosShiftStatus.OPEN);
  return (
    <p
      role="status"
      className={cn(
        'flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium whitespace-nowrap',
        open
          ? 'border-success/40 text-success'
          : 'border-amber-300/60 bg-amber-300/10 text-amber-300',
      )}
    >
      <Clock3 className="size-4" aria-hidden />
      {open
        ? `${open.counter ? `Quầy ${open.counter.code} · ` : ''}Trong ca từ ${cinemaTime(open.openedAt)}`
        : 'Chưa mở ca'}
    </p>
  );
}

/** The door's clock: what "doors open at 20:35" is read against. */
function Clock() {
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date().toISOString()), 10_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="text-lg font-medium text-cream tabular-nums" aria-label="Giờ hiện tại">
      {cinemaTime(now)}
    </p>
  );
}

const subscribeOnline = (onChange: () => void) => {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
};

/** Online or not, from the browser's own events: a scan offline cannot be checked. */
function Connection() {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  return (
    <p
      role="status"
      className={cn(
        'flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-medium',
        online ? 'text-success' : 'bg-destructive text-white',
      )}
    >
      {online ? (
        <Wifi className="size-4" aria-hidden />
      ) : (
        <WifiOff className="size-4" aria-hidden />
      )}
      <span className={online ? 'sr-only lg:not-sr-only' : ''}>
        {online ? 'Đang kết nối' : 'Mất mạng'}
      </span>
    </p>
  );
}

function Account({ dark, onTheme }: { dark: boolean; onTheme: () => void }) {
  const user = useAuthStore((state) => state.user);
  const [pending, setPending] = useState(false);
  if (!user) return null;
  return (
    <div className="flex shrink-0 items-center gap-1">
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger
          className="flex h-11 items-center gap-2.5 rounded-lg px-2 text-left transition-colors outline-none hover:bg-line/6 focus-visible:ring-2 focus-visible:ring-ring/60"
          title={user.email}
        >
          <span
            aria-hidden
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand text-sm font-semibold text-brand-foreground"
          >
            {initials(user.fullName)}
          </span>
          <span className="hidden leading-tight sm:block">
            <span className="block text-sm font-medium whitespace-nowrap text-cream">
              {user.fullName}
            </span>
            <span className="block text-xs whitespace-nowrap text-muted-foreground">
              {ROLE_LABELS[user.role]}
            </span>
          </span>
          <span className="sr-only sm:hidden">{user.fullName}</span>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={8}
            className="z-50 w-56 rounded-xl border border-border bg-popover p-1 shadow-card"
          >
            <DropdownMenu.Item
              onSelect={onTheme}
              className="flex h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm text-cream outline-none data-highlighted:bg-line/6"
            >
              {dark ? (
                <Sun className="size-4" aria-hidden />
              ) : (
                <Moon className="size-4" aria-hidden />
              )}
              {dark ? 'Giao diện sáng' : 'Giao diện tối'}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <button
            type="button"
            disabled={pending}
            className={cn(topbarIconButton, 'size-11 md:w-auto md:gap-2 md:px-3')}
          >
            <LogOut className="size-4" aria-hidden />
            <span className="hidden md:inline">Đăng xuất</span>
            <span className="sr-only md:hidden">Đăng xuất</span>
          </button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogTitle>Đăng xuất khỏi máy này?</AlertDialogTitle>
          <AlertDialogDescription>
            Đang soát hoặc bán vé thì người sau phải đăng nhập lại mới làm tiếp được
          </AlertDialogDescription>
          <div className="flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button variant="outline" className="h-11">
                Ở lại
              </Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="destructive"
                className="h-11"
                onClick={() => {
                  setPending(true);
                  void logout().finally(() => setPending(false));
                }}
              >
                Đăng xuất
              </Button>
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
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
  // The layout owns the theme (light by default); the switch sits in the account menu.
  const [theme, toggleTheme] = useAdminTheme();
  // The counter serves every room of its cinema (S14): no room on duty to show there.
  const atCounter = useLocation().pathname.startsWith('/staff/pos');

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <SkipLink />
      <header className="flex h-16 shrink-0 items-center gap-3 border-b border-border bg-(--overlay) px-3 backdrop-blur-md sm:px-6">
        {atCounter ? (
          <CounterTitle />
        ) : (
          <Link to="/staff" aria-label="Ticketify – nhân viên" className="flex items-center gap-2">
            <Logo />
            <span className="hidden text-xs text-muted-foreground sm:inline">Nhân viên</span>
          </Link>
        )}
        {modes.length > 1 && (
          <nav
            aria-label="Chế độ làm việc"
            className="ml-2 flex gap-1 rounded-xl border border-border bg-sunken p-1"
          >
            {modes.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  cn(
                    'flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
                    isActive
                      ? 'bg-surface text-brand shadow-card'
                      : 'text-muted-foreground hover:bg-line/5 hover:text-cream',
                  )
                }
              >
                <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden />
                {label}
              </NavLink>
            ))}
          </nav>
        )}
        <div className="ml-auto flex items-center gap-3">
          <Clock />
          <Connection />
          {atCounter ? <ShiftStatus /> : <ScopeChip />}
          <Account dark={theme === 'dark'} onTheme={toggleTheme} />
        </div>
      </header>
      <main id={MAIN_ID} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none">
        <Outlet />
      </main>
      <Toaster />
    </div>
  );
}
