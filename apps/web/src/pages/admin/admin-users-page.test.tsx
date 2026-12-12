import { type AdminCinema, type AdminUser, Role } from '@ticketify/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminUsersPage } from './admin-users-page';

// Only the HTTP client is fake: the page's grouping and the shared schemas run for real.
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api-client', () => ({
  apiClient: { get, post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

const id = (n: number) => `00000000-0000-7000-8000-00000000000${n}`;
const cinema = (n: number, name: string): AdminCinema => ({
  id: id(n),
  code: `C${n}`,
  name,
  address: '1 Test',
  city: 'TP. Hồ Chí Minh',
  phone: null,
  email: null,
  status: 'ACTIVE',
  manager: null,
  roomCount: 0,
  closingMinutes: 1440,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
});
const user = (n: number, fullName: string, role: Role, cinemas: AdminCinema[] = []): AdminUser => ({
  id: id(n),
  email: `u${n}@test.local`,
  fullName,
  phone: null,
  role,
  lockedAt: null,
  lockedReason: null,
  rooms: [],
  cinemas: cinemas.map(({ id, name }) => ({ id, name })),
  tier: 'MEMBER',
  pointsBalance: 0,
  ticketCount: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
});

const thuDuc = cinema(1, 'Rạp Thủ Đức');
const center = cinema(2, 'Rạp Trung Tâm');
const staff = [
  user(3, 'Lan Quầy', Role.POS_STAFF, [thuDuc]),
  user(4, 'Minh Quản Lý', Role.CINEMA_MANAGER, [thuDuc]),
  user(5, 'Hoa Mới', Role.TICKET_CHECKER),
  user(6, 'An Admin', Role.ADMIN),
];

beforeEach(() => {
  get.mockReset();
  get.mockImplementation((url: string) =>
    Promise.resolve({
      data:
        url === '/admin/cinemas'
          ? [thuDuc, center]
          : { items: staff, total: staff.length, page: 1, pageSize: 100 },
    }),
  );
});

/** Query params of the latest request to `url`. */
const paramsOf = (url: string) =>
  (get.mock.calls as [string, { params?: object }?][]).findLast(([u]) => u === url)?.[1]?.params;

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin/users']}>
        <AdminUsersPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Admin users page', () => {
  it('groups staff: unassigned first, then each cinema with its manager above the employees', async () => {
    renderPage();

    const unassigned = await screen.findByRole('table', { name: 'Nhân sự chưa gắn rạp' });
    expect(within(unassigned).getByText('Hoa Mới')).toBeInTheDocument();
    expect(within(unassigned).getByLabelText('Gán rạp cho Hoa Mới')).toBeInTheDocument();

    const rows = within(screen.getByRole('table', { name: 'Nhân sự Rạp Thủ Đức' })).getAllByRole(
      'row',
    );
    expect(rows.slice(1).map((row) => row.textContent)).toEqual([
      expect.stringContaining('Minh Quản Lý'),
      expect.stringContaining('Lan Quầy'),
    ]);
    // A cinema nobody works at yet still shows, ready for "Thêm nhân viên".
    expect(screen.getByText('Rạp chưa có quản lý hay nhân viên.')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Quản trị viên' })).toHaveTextContent('An Admin');
    // The staff tab never offers the customer role.
    const roles = within(screen.getByLabelText('Vai trò của Lan Quầy')).getAllByRole('option');
    expect(roles.map((o) => o.textContent)).not.toContain('Khách hàng');
    expect(paramsOf('/admin/users')).toMatchObject({ type: 'staff', pageSize: 100 });
  });

  it('the customer tab asks for customers only and shows their tier, points and tickets', async () => {
    renderPage();
    get.mockImplementation(() =>
      Promise.resolve({
        data: {
          items: [
            {
              ...user(7, 'Khách Vip', Role.USER),
              tier: 'VIP',
              pointsBalance: 1200,
              ticketCount: 9,
            },
          ],
          total: 1,
          page: 1,
          pageSize: 20,
        },
      }),
    );

    await userEvent.setup().click(screen.getByRole('tab', { name: 'Khách hàng' }));

    const table = await screen.findByRole('table', { name: 'Danh sách khách hàng' });
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent(/Khách Vip.*VIP.*1\.200.*9/);
    expect(within(table).queryByRole('combobox')).toBeNull();
    expect(paramsOf('/admin/users')).toMatchObject({ type: 'customer' });
  });
});
