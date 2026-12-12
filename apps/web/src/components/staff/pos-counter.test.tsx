import { Role } from '@ticketify/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { PosShowtimePicker } from './pos-showtime-picker';
import { PosTill } from './pos-till';
import { StaffLayout } from './staff-layout';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api-client', () => ({
  apiClient: { get, post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CINEMA = { id: uuid(1), code: 'MAIN', name: 'Rạp Trung Tâm' };
const ROOM_1 = { id: uuid(11), name: 'Phòng 1', format: 'F2D' };
const ROOM_2 = { id: uuid(12), name: 'Phòng 2', format: 'F2D' };
const SCOPE = {
  allRooms: false,
  rooms: [ROOM_1, ROOM_2].map(({ id, name }) => ({ id, name, cinemaId: CINEMA.id })),
  cinemas: [{ id: CINEMA.id, name: CINEMA.name }],
};
// Far in the future: always upcoming whatever day the test runs.
const STARTS = '2099-01-01T12:00:00.000Z';

const showtime = (id: number, room: typeof ROOM_1, goodSeatsLeft: number) => ({
  id: uuid(id),
  movie: { id: uuid(100), title: 'Phim Hai Phòng', slug: 'phim', duration: 100, ageRating: 'T13' },
  cinema: CINEMA,
  room,
  startsAt: STARTS,
  endsAt: '2099-01-01T14:00:00.000Z',
  adsMinutes: 15,
  filmStartsAt: '2099-01-01T12:15:00.000Z',
  status: 'SCHEDULED',
  isSpecial: false,
  audio: 'SUBTITLED',
  seatCount: 100,
  soldCount: 10,
  heldCount: 0,
  seatsLeft: 90,
  goodSeatCount: 24,
  goodSeatsLeft,
  createdAt: STARTS,
});

const respond = (showtimes: unknown[]) =>
  get.mockImplementation((path: string) =>
    Promise.resolve({ data: path === '/staff/scope' ? SCOPE : showtimes }),
  );

const withQuery = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
);

beforeEach(() => get.mockReset());

describe('counter showtime list (UC-S01)', () => {
  it('one film at one time in two rooms: both rows, more good seats first, rooms named', async () => {
    // The API order puts the crowded room first; the list must not.
    respond([showtime(2, ROOM_2, 2), showtime(1, ROOM_1, 20)]);
    render(
      withQuery(
        <PosShowtimePicker
          today="2099-01-01"
          date="2099-01-01"
          onDate={() => {}}
          onSelect={() => {}}
        />,
      ),
    );

    const list = await screen.findByRole('list', { name: 'Suất còn bán' });
    const rows = await within(list).findAllByRole('button');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Phòng 1');
    expect(rows[0]).toHaveTextContent('Nhiều ghế đẹp');
    expect(rows[1]).toHaveTextContent('Phòng 2');
    expect(rows[1]).toHaveTextContent('Còn ít ghế giữa');
    expect(rows[1]).not.toHaveTextContent('Nhiều ghế đẹp');
    expect(rows[0]).toHaveTextContent('T13');
    expect(rows[0]).toHaveTextContent('2D Phụ đề');
    expect(rows[0]).toHaveTextContent('còn 90');
    expect(rows[0]).not.toHaveTextContent('ghế giữa');
    // Rooms only narrow the list: "Tất cả" by default.
    expect(screen.getByRole('button', { name: 'Tất cả' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('staff header room chip', () => {
  const renderAt = (path: string, role: Role) => {
    useAuthStore.setState({
      status: 'authenticated',
      user: {
        id: uuid(9),
        email: 'nv@test.local',
        fullName: 'Nhân viên',
        phone: null,
        role,
        createdAt: STARTS,
      },
    });
    respond([]);
    const router = createMemoryRouter(
      [{ path: '/staff', element: <StaffLayout />, children: [{ path: '*', element: <p>x</p> }] }],
      { initialEntries: [path] },
    );
    render(withQuery(<RouterProvider router={router} />));
  };

  it('the counter shows no room on duty: it serves the whole cinema', async () => {
    renderAt('/staff/pos', Role.POS_STAFF);
    expect(await screen.findByText('x')).toBeInTheDocument();
    expect(screen.queryByText('Đang trực:')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Phòng đang trực')).not.toBeInTheDocument();
    // Titled by its cinema, with who sells and whether a shift is open.
    expect(await screen.findByText(CINEMA.name)).toBeInTheDocument();
    expect(screen.getByText('Quầy bán vé · Nhân viên')).toBeInTheDocument();
    expect(await screen.findByText('Chưa mở ca')).toBeInTheDocument();
  });

  it('the door keeps its room on duty', async () => {
    renderAt('/staff/check-in', Role.TICKET_CHECKER);
    expect(await screen.findByLabelText('Phòng đang trực')).toBeInTheDocument();
    expect(screen.getByText('Đang trực:')).toBeInTheDocument();
  });
});

describe('counter shift (UC-M08)', () => {
  it('shows what managers gave away, marks the discounted sale, and explains a negative till', async () => {
    const till = {
      id: uuid(50),
      cinemaId: CINEMA.id,
      staff: { id: uuid(9), fullName: 'Quản lý' },
      status: 'OPEN',
      openingFloat: 0,
      openedAt: STARTS,
      closeRequestedAt: null,
      closedAt: null,
      closedByName: null,
      summary: {
        cashSales: 0,
        cardSales: 0,
        cashRefunds: 90_000,
        cashSystem: -90_000,
        transactions: 2,
        ticketOrders: 1,
        ticketRevenue: 0,
        concessionOrders: 0,
        concessionRevenue: 0,
        managerDiscount: 90_000,
        managerDiscountOrders: 1,
      },
      cashActual: null,
      diff: null,
      explanation: null,
      cinemaName: CINEMA.name,
      handover: null,
      recent: [
        {
          kind: 'TICKET',
          code: 'FREE123456',
          at: STARTS,
          roomName: ROOM_1.name,
          amount: 0,
          method: 'CASH',
          managerDiscount: 90_000,
        },
      ],
    };
    get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/staff/scope' ? SCOPE : [till] }),
    );
    render(withQuery(<PosTill />));

    expect(await screen.findByText('Giảm giá quản lý · 1 đơn')).toBeInTheDocument();
    expect(screen.getByText(/Âm do hoàn vé/)).toBeInTheDocument();
    const row = screen.getByText('FREE123456').closest('tr')!;
    expect(row).toHaveTextContent('(quản lý duyệt)');
  });
});
