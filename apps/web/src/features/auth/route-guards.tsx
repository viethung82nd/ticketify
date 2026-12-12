import type { Role } from '@ticketify/shared';
import { Loader2 } from 'lucide-react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { useAuthStore } from './auth-store';
import { homePathFor } from './home-path';

/** Router state carried to /login so the user returns where they were. */
export interface FromState {
  from?: string;
}

function SessionPending() {
  return (
    <div role="status" className="flex justify-center py-24 text-muted-foreground">
      <Loader2 className="size-6 animate-spin" aria-hidden />
      <span className="sr-only">Đang kiểm tra phiên đăng nhập…</span>
    </div>
  );
}

/**
 * Layout route: renders its children only for a signed-in user with one of `roles`
 * (any role when omitted). Guests go to /login, other roles to /forbidden.
 */
export function RequireAuth({ roles }: { roles?: Role[] }) {
  const status = useAuthStore((state) => state.status);
  const user = useAuthStore((state) => state.user);
  const signedOut = useAuthStore((state) => state.signedOut);
  const location = useLocation();

  if (status === 'idle' || status === 'loading') return <SessionPending />;
  if (!user) {
    // Only an expired session comes back here; after "Đăng xuất" the next account (maybe another
    // role) starts at its own home.
    const state: FromState | undefined = signedOut
      ? undefined
      : { from: `${location.pathname}${location.search}` };
    return <Navigate to="/login" replace state={state} />;
  }
  if (roles && !roles.includes(user.role)) return <Navigate to="/forbidden" replace />;
  return <Outlet />;
}

/** Layout route for /login and /register: signed-in users are sent back where they came from. */
export function GuestOnly() {
  const status = useAuthStore((state) => state.status);
  const role = useAuthStore((state) => state.user?.role);
  const location = useLocation();

  if (status === 'idle' || status === 'loading') return <SessionPending />;
  if (status === 'authenticated') {
    const from = (location.state as FromState | null)?.from;
    return <Navigate to={from ?? homePathFor(role)} replace />;
  }
  return <Outlet />;
}
