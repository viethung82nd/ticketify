import type { AuthSession, CurrentUser } from '@ticketify/shared';
import { create } from 'zustand';

/**
 * - `idle`: nothing tried yet (before `startSession()`).
 * - `loading`: restoring the session from the refresh cookie.
 * - `authenticated` / `anonymous`: settled.
 */
export type AuthStatus = 'idle' | 'loading' | 'authenticated' | 'anonymous';

interface AuthState {
  status: AuthStatus;
  /** Kept in memory only — never persisted (localStorage is readable by any injected script). */
  accessToken: string | null;
  user: CurrentUser | null;
  /** Set by "Đăng xuất": the next sign-in must not return to the page the last account was on. */
  signedOut: boolean;
  setLoading: () => void;
  setSession: (session: AuthSession) => void;
  clear: (signedOut?: boolean) => void;
}

export const useAuthStore = create<AuthState>()((set) => ({
  status: 'idle',
  accessToken: null,
  user: null,
  signedOut: false,
  setLoading: () => set({ status: 'loading' }),
  setSession: (session) =>
    set({
      status: 'authenticated',
      accessToken: session.accessToken,
      user: session.user,
      signedOut: false,
    }),
  clear: (signedOut = false) =>
    set({ status: 'anonymous', accessToken: null, user: null, signedOut }),
}));
