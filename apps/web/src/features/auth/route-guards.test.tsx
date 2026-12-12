import { Role } from '@ticketify/shared';
import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { useAuthStore } from './auth-store';
import { type FromState, RequireAuth } from './route-guards';

function renderStaffPos() {
  const router = createMemoryRouter(
    [
      { element: <RequireAuth />, children: [{ path: '/staff/pos', element: <p>POS</p> }] },
      { path: '/login', element: <p>Đăng nhập</p> },
    ],
    { initialEntries: ['/staff/pos'] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  useAuthStore.getState().setSession({
    accessToken: 'token',
    user: { id: 'u1', email: 'staff@example.com', fullName: 'Nhân viên', role: Role.STAFF },
  } as never);
});

describe('RequireAuth', () => {
  it('an expired session remembers the page, so signing in again returns there', () => {
    const router = renderStaffPos();
    act(() => useAuthStore.getState().clear());
    expect(screen.getByText('Đăng nhập')).toBeInTheDocument();
    expect((router.state.location.state as FromState).from).toBe('/staff/pos');
  });

  it('"Đăng xuất" forgets the page, so the next account starts at its own home', () => {
    const router = renderStaffPos();
    act(() => useAuthStore.getState().clear(true));
    expect(screen.getByText('Đăng nhập')).toBeInTheDocument();
    expect(router.state.location.state).toBeNull();
  });
});
