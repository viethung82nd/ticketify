import { PosShiftErrorCode, Role } from '@ticketify/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { cinemaTime, cinemaToday } from '@/lib/cinema-time';
import { PosPage } from '@/pages/staff/pos-page';
import { apiError } from '@/test/api-error';
import { PosShowtimePicker } from './pos-showtime-picker';
import { PosTill } from './pos-till';
import { StaffLayout } from './staff-layout';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api-client', () => ({
  apiClient: { get, post, patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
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

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

const signInAs = (role: Role) =>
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

/** Answers GET by path; anything else gets an empty list. */
const answer = (byPath: Record<string, unknown>) =>
  get.mockImplementation((path: string) =>
    Promise.resolve({ data: path in byPath ? byPath[path] : [] }),
  );

/** An OPEN till of the signed-in cashier at Q01, from a roster assignment. */
const openTill = (overrides: Record<string, unknown> = {}) => ({
  id: uuid(50),
  cinemaId: CINEMA.id,
  staff: { id: uuid(9), fullName: 'Nhân viên' },
  status: 'OPEN',
  openingFloat: 0,
  openedAt: STARTS,
  closeRequestedAt: null,
  closedAt: null,
  closedByName: null,
  summary: {
    cashSales: 0,
    cardSales: 0,
    cashRefunds: 0,
    cashSystem: 0,
    transactions: 0,
    ticketOrders: 0,
    ticketRevenue: 0,
    concessionOrders: 0,
    concessionRevenue: 0,
    managerDiscount: 0,
    managerDiscountOrders: 0,
  },
  cashActual: null,
  diff: null,
  explanation: null,
  cinemaName: CINEMA.name,
  counter: { id: uuid(60), code: 'Q01', name: 'Quầy 1' },
  assignment: null,
  shiftEnd: null,
  sellUntil: null,
  handover: null,
  recent: [],
  ...overrides,
});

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
      counter: null,
      assignment: null,
      shiftEnd: null,
      sellUntil: null,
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

  it('the open form shows the shift now and the counters; a taken one is greyed with who holds it', async () => {
    signInAs(Role.POS_STAFF);
    const today = cinemaToday();
    answer({
      '/staff/scope': SCOPE,
      '/staff/pos-shifts': [],
      '/staff/pos-shifts/options': {
        assignment: {
          id: uuid(70),
          shiftName: 'Chiều',
          date: today,
          startAt: `${today}T07:00:00.000Z`,
          endAt: `${today}T13:00:00.000Z`,
        },
        counters: [
          {
            id: uuid(61),
            code: 'Q01',
            name: 'Quầy 1',
            isActive: true,
            heldBy: 'Lan',
            awaitingClose: false,
          },
          // Handed over, its cash not counted yet: still taken.
          {
            id: uuid(63),
            code: 'Q02',
            name: 'Quầy 2',
            isActive: true,
            heldBy: 'Minh',
            awaitingClose: true,
          },
          {
            id: uuid(62),
            code: 'Q03',
            name: 'Quầy 3',
            isActive: true,
            heldBy: null,
            awaitingClose: false,
          },
        ],
      },
    });
    post.mockResolvedValue({ data: {} });
    const user = userEvent.setup();
    render(withQuery(<PosTill />));

    expect(await screen.findByText('Ca Chiều 14:00–20:00 hôm nay')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Q01/ })).toBeDisabled();
    expect(screen.getByText('Lan đang mở ca')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Q02/ })).toBeDisabled();
    expect(screen.getByText('Chờ quản lý chốt ca của Minh')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Q03/ })).toBeChecked();

    const form = screen.getByRole('form', { name: 'Mở ca' });
    await user.type(within(form).getByLabelText('Tiền lẻ đầu ca'), '500000');
    await user.click(within(form).getByRole('button', { name: 'Mở ca' }));
    expect(post).toHaveBeenCalledWith('/staff/pos-shifts', {
      cinemaId: CINEMA.id,
      counterId: uuid(62),
      openingFloat: 500_000,
    });
  });

  it('a cashier not rostered now cannot open a till', async () => {
    signInAs(Role.POS_STAFF);
    answer({
      '/staff/scope': SCOPE,
      '/staff/pos-shifts': [],
      '/staff/pos-shifts/options': {
        assignment: null,
        counters: [
          {
            id: uuid(61),
            code: 'Q01',
            name: 'Quầy 1',
            isActive: true,
            heldBy: null,
            awaitingClose: false,
          },
        ],
      },
    });
    render(withQuery(<PosTill />));
    expect(await screen.findByText(/chưa được xếp ca/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mở ca' })).toBeDisabled();
  });
});

describe('counter screen past the end of the shift (UC-M08)', () => {
  const renderPos = (till: Record<string, unknown>, more: Record<string, unknown> = {}) => {
    signInAs(Role.POS_STAFF);
    answer({ '/staff/scope': SCOPE, '/staff/pos-shifts': [till], ...more });
    render(
      withQuery(
        <RouterProvider
          router={createMemoryRouter([{ path: '/', element: <PosPage /> }], {
            initialEntries: ['/'],
          })}
        />,
      ),
    );
  };
  const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
  const assignment = (endAt: string) => ({
    id: uuid(70),
    shiftName: 'Sáng',
    date: cinemaToday(),
    startAt: minutes(-360),
    endAt,
  });

  /** What the API and the locked screen say: both marks. */
  const lockedText = (endAt: string, sellUntil: string) =>
    `Ca của bạn hết giờ lúc ${cinemaTime(endAt)}, đã khóa bán từ ${cinemaTime(sellUntil)}. ` +
    'Hãy kết ca hoặc nhờ quản lý gia hạn.';

  it('back-to-back shifts: the till sells on past the first one, up to the end of the last', async () => {
    const endAt = minutes(-10);
    const lastEnd = minutes(350);
    renderPos(
      openTill({
        assignment: assignment(endAt),
        shiftEnd: { id: uuid(71), endAt: lastEnd },
        sellUntil: minutes(380),
      }),
    );
    expect(
      await screen.findByText(new RegExp(`nối ca đến ${cinemaTime(lastEnd)}`)),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('tabpanel', { name: 'Vé & suất chiếu' })).toBeVisible();
  });

  it('in the grace: a fixed warning with the end and the lock times, selling still open', async () => {
    const endAt = minutes(-10);
    const sellUntil = minutes(20);
    renderPos(
      openTill({ assignment: assignment(endAt), shiftEnd: { id: uuid(70), endAt }, sellUntil }),
    );
    const bar = await screen.findByRole('alert');
    expect(bar).toHaveTextContent(
      `Ca của bạn hết giờ lúc ${cinemaTime(endAt)}, sẽ khóa bán từ ${cinemaTime(sellUntil)}. Vui lòng kết ca.`,
    );
    expect(within(bar).getByRole('button', { name: 'Chốt ca' })).toBeInTheDocument();
    expect(screen.getByRole('tabpanel', { name: 'Vé & suất chiếu' })).toBeVisible();
  });

  it('past the grace: the sale tabs are locked, only the hand-over is left', async () => {
    const user = userEvent.setup();
    const endAt = minutes(-40);
    const sellUntil = minutes(-10);
    renderPos(
      openTill({ assignment: assignment(endAt), shiftEnd: { id: uuid(70), endAt }, sellUntil }),
    );
    expect(await screen.findByText(/Đã khóa bán vé và bắp nước/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(lockedText(endAt, sellUntil));
    expect(screen.queryByRole('tabpanel', { name: 'Vé & suất chiếu' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Bắp nước' }));
    expect(screen.getByText(/Đã khóa bán vé và bắp nước/)).toBeInTheDocument();
    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Chốt ca' }));
    expect(screen.getByRole('tab', { name: 'Ca quầy' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('form', { name: 'Kết ca' })).toBeInTheDocument();
  });

  it('a sale refused for overtime says why and locks the counter at once, not at the next poll', async () => {
    const endAt = minutes(-10);
    const sellUntil = minutes(20);
    renderPos(
      openTill({ assignment: assignment(endAt), shiftEnd: { id: uuid(70), endAt }, sellUntil }),
      {
        '/cinemas': [{ ...CINEMA, address: 'Hà Nội', city: 'Hà Nội', phone: null, email: null }],
        '/combos': [
          {
            id: uuid(80),
            name: 'Bắp lớn',
            description: null,
            price: 60_000,
            category: 'COMBO',
            inStock: true,
          },
        ],
      },
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('tab', { name: 'Bắp nước' }));
    await user.click(await screen.findByRole('button', { name: /Bắp lớn/ }));
    await user.click(screen.getByRole('radio', { name: 'Thẻ / CK' }));
    const refusal = apiError(409, PosShiftErrorCode.POS_SHIFT_OVERTIME, { sellUntil, endAt });
    (refusal.response!.data as { message: string }).message = lockedText(endAt, sellUntil);
    post.mockRejectedValueOnce(refusal);
    const tillReads = () => get.mock.calls.filter(([path]) => path === '/staff/pos-shifts').length;
    const reads = tillReads();
    // The server's clock is past the grace; the screen's own 15 s tick has not come yet.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.parse(sellUntil) + 60_000);
      await user.click(screen.getByRole('button', { name: 'Thu tiền' }));
      expect(await screen.findByText(/Đã khóa bán vé và bắp nước/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
    // Reloaded once, right away: the 60 s poll did not do it.
    expect(tillReads()).toBe(reads + 1);
    expect(screen.getByRole('alert')).toHaveTextContent(lockedText(endAt, sellUntil));
    expect(screen.queryByRole('button', { name: 'Thu tiền' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Chốt ca' })).toBeInTheDocument();
  });
});
