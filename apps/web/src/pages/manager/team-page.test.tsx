import { CinemaOpsErrorCode, Role, type WeekShifts } from '@ticketify/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { apiError } from '@/test/api-error';
import { ManagerTeamPage } from './team-page';

// Only the HTTP client is fake: the roster, its rules and the shared helpers run for real.
const { get, patch } = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
vi.mock('@/lib/api-client', () => ({
  apiClient: { get, patch, post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

const CINEMA = '11111111-1111-4111-8111-111111111111';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [LAN, MINH, HUY, KHOA] = [uuid(1), uuid(2), uuid(3), uuid(4)];
const [MORNING, AFTERNOON, EVENING] = [uuid(11), uuid(12), uuid(13)];
/** Tuesday 01/12/2026 10:00 in Vietnam: Monday is over, Tuesday's Sáng (08:00) has started. */
const NOW = '2026-12-01T03:00:00.000Z';

const person = (id: string, fullName: string, role: Role, lockedAt: string | null = null) => ({
  id,
  email: `${id}@test.local`,
  fullName,
  phone: null,
  role,
  lockedAt,
  lockedReason: lockedAt ? 'Nghỉ' : null,
  rooms: [],
  assignedAt: NOW,
});
const STAFF = [
  person(LAN, 'Lan', Role.POS_STAFF),
  person(MINH, 'Minh', Role.TICKET_CHECKER),
  person(HUY, 'Huy', Role.POS_STAFF, NOW),
  person(KHOA, 'Khoa', Role.POS_STAFF, NOW),
];
const entry = (
  id: number,
  userId: string,
  fullName: string,
  date: string,
  shiftId: string,
  startAt: string,
  endAt: string,
  till: 'OPEN' | 'DONE' | null = null,
) => ({ id: uuid(id), userId, fullName, date, shiftId, status: 'ACTIVE', startAt, endAt, till });
const WEEK: WeekShifts = {
  weekStart: '2026-11-30',
  now: NOW,
  maxDailyShiftHours: 12,
  shifts: [
    {
      id: MORNING,
      name: 'Sáng',
      startTime: '08:00',
      endTime: '14:00',
      isActive: true,
      minCounterStaff: 1,
    },
    {
      id: AFTERNOON,
      name: 'Chiều',
      startTime: '14:00',
      endTime: '20:00',
      isActive: true,
      minCounterStaff: 1,
    },
    {
      id: EVENING,
      name: 'Tối',
      startTime: '18:00',
      endTime: '01:00',
      isActive: true,
      minCounterStaff: 1,
    },
  ],
  entries: [
    entry(
      21,
      LAN,
      'Lan',
      '2026-12-01',
      MORNING,
      '2026-12-01T01:00:00.000Z',
      '2026-12-01T07:00:00.000Z',
      'OPEN',
    ),
    entry(
      22,
      LAN,
      'Lan',
      '2026-12-02',
      EVENING,
      '2026-12-02T11:00:00.000Z',
      '2026-12-02T18:00:00.000Z',
    ),
    entry(
      23,
      HUY,
      'Huy',
      '2026-12-03',
      AFTERNOON,
      '2026-12-03T07:00:00.000Z',
      '2026-12-03T13:00:00.000Z',
    ),
  ] as WeekShifts['entries'],
};

function renderTeam() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: '/manager/cinemas/:cinemaId/team', element: <ManagerTeamPage /> },
      { path: '/elsewhere', element: <p>Trang khác</p> },
    ],
    { initialEntries: [`/manager/cinemas/${CINEMA}/team`] },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), router };
}

const roster = () => within(screen.getByRole('region', { name: 'Lịch ca tuần' }));
const chip = async (name: string, day: string, shift: string) =>
  roster().findByRole('button', { name: new RegExp(`^${name}, ${day}, ca ${shift} `) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  useAuthStore.setState({
    status: 'authenticated',
    user: {
      id: uuid(99),
      email: 'ql@test.local',
      fullName: 'Quản lý',
      phone: null,
      role: Role.CINEMA_MANAGER,
      createdAt: NOW,
    },
  });
  get.mockReset();
  patch.mockReset();
  get.mockImplementation((url: string) =>
    Promise.resolve({
      data: url.endsWith('/staff') ? STAFF : url.endsWith('/shifts') ? WEEK : [],
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('UC-M10 week roster', () => {
  it('shows the templates’ hours, locks past and started shifts, a used assignment and overlapping shifts', async () => {
    renderTeam();
    expect(
      await screen.findByText('Sáng 08:00–14:00 · Chiều 14:00–20:00 · Tối 18:00–01:00 (+1 ngày)'),
    ).toBeInTheDocument();

    const used = await chip('Lan', 'T3 01/12', 'Sáng');
    expect(used).toHaveAttribute('aria-pressed', 'true');
    expect(used).toHaveAttribute('aria-disabled', 'true');
    expect(used).toHaveTextContent('Đang làm');
    // Monday is over; Tuesday's afternoon has not started yet.
    expect(await chip('Minh', 'T2 30/11', 'Chiều')).toHaveAttribute(
      'title',
      'Ca đã bắt đầu hoặc đã qua',
    );
    expect(await chip('Minh', 'T3 01/12', 'Chiều')).not.toHaveAttribute('aria-disabled');
    // Lan works Tối on Wednesday: Chiều the same day overlaps it (18:00–20:00), Sáng does not
    // but 6 + 7 hours is over the cinema's 12-hour day.
    expect(await chip('Lan', 'T4 02/12', 'Chiều')).toHaveAttribute(
      'title',
      'Trùng giờ với ca Tối (18:00–01:00)',
    );
    expect(await chip('Lan', 'T4 02/12', 'Sáng')).toHaveAttribute(
      'title',
      'Vượt quá 12 giờ làm trong ngày',
    );

    // A suspended employee with a shift this week stays, read-only; one without is hidden.
    expect(await chip('Huy', 'T5 03/12', 'Chiều')).toHaveAttribute(
      'title',
      'Nhân viên đã bị khóa: chỉ xem',
    );
    expect(roster().queryByText('Khoa')).not.toBeInTheDocument();
    expect(roster().getByText('Soát vé')).toBeInTheDocument();
  });

  it('saves only the changes, counts people per shift at once, and asks before leaving unsaved changes', async () => {
    patch.mockResolvedValue({ data: WEEK });
    const { user, router } = renderTeam();
    const save = await screen.findByRole('button', { name: 'Lưu lịch tuần' });
    expect(save).toBeDisabled();

    const footer = () => roster().getAllByRole('row').at(-1)!;
    await user.click(await chip('Minh', 'T5 03/12', 'Chiều'));
    await user.click(await chip('Lan', 'T4 02/12', 'Tối'));
    expect(screen.getByRole('button', { name: 'Lưu lịch tuần (2)' })).toBeEnabled();
    // Lan's Tối is unticked: her Wednesday Chiều is free again.
    expect(await chip('Lan', 'T4 02/12', 'Chiều')).not.toHaveAttribute('aria-disabled');
    // Thursday afternoon: Minh (door) only; Huy is suspended and not counted.
    expect(within(footer()).getAllByTitle(/^Ca Chiều/)[3]).toHaveAttribute(
      'title',
      'Ca Chiều 14:00–20:00: 1 người (0 nhân viên quầy, 1 soát vé). Cần tối thiểu 1 nhân viên quầy.',
    );

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await user.click(screen.getByRole('button', { name: 'Tuần sau' }));
    expect(confirm).toHaveBeenCalled();
    void router.navigate('/elsewhere');
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Trang khác')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Lưu lịch tuần (2)' }));
    expect(patch).toHaveBeenCalledWith(`/manager/cinemas/${CINEMA}/shifts`, {
      weekStart: '2026-11-30',
      add: [{ userId: MINH, date: '2026-12-03', shiftId: AFTERNOON }],
      cancel: [{ userId: LAN, date: '2026-12-02', shiftId: EVENING }],
    });
  });

  it('shows the hours of a day over 8 as a warning, up to the cinema’s limit', async () => {
    get.mockImplementation((url: string) =>
      Promise.resolve({
        data: url.endsWith('/staff')
          ? STAFF
          : url.endsWith('/shifts')
            ? { ...WEEK, maxDailyShiftHours: 13 }
            : [],
      }),
    );
    const { user } = renderTeam();
    const cell = async () => (await chip('Minh', 'T5 03/12', 'Sáng')).closest('td')!;
    await user.click(await chip('Minh', 'T5 03/12', 'Sáng'));
    expect(within(await cell()).queryByText(/giờ$/)).not.toBeInTheDocument();
    // Sáng 6 h + Chiều 6 h = 12 h: warned, allowed.
    await user.click(await chip('Minh', 'T5 03/12', 'Chiều'));
    expect(within(await cell()).getByText('12 giờ')).toBeInTheDocument();
    // Tối overlaps Chiều; once Chiều is off, Sáng + Tối (to 01:00) is 13 h, the limit: allowed.
    await user.click(await chip('Minh', 'T5 03/12', 'Chiều'));
    await user.click(await chip('Minh', 'T5 03/12', 'Tối'));
    expect(within(await cell()).getByText('13 giờ')).toBeInTheDocument();
  });

  describe('counter staff per shift (the totals row)', () => {
    const footer = () => roster().getAllByRole('row').at(-1)!;
    /** The totals of one template, one per day of the week (Mon 30/11 … Sun 06/12). */
    const line = (shift: string) => within(footer()).getAllByTitle(new RegExp(`^Ca ${shift} `));

    it('is one row of the table: a cell under each day, in the same order', async () => {
      renderTeam();
      await chip('Lan', 'T3 01/12', 'Sáng');
      const days = roster()
        .getAllByRole('columnheader')
        .slice(1)
        .map((header) => header.id);
      expect(days).toHaveLength(7);
      const cells = within(footer()).getAllByRole('cell');
      expect(cells.map((cell) => cell.getAttribute('headers'))).toEqual(days);
      expect(roster().getByRole('table').querySelectorAll('col')).toHaveLength(8);
      expect(within(footer()).getByRole('rowheader')).toHaveTextContent(
        'Nhân viên quầy / carê chuột để xem tổng số người',
      );
    });

    it('enough, short, none needed, and days gone by', async () => {
      get.mockImplementation((url: string) =>
        Promise.resolve({
          data: url.endsWith('/staff')
            ? STAFF
            : url.endsWith('/shifts')
              ? {
                  ...WEEK,
                  shifts: WEEK.shifts.map((shift) =>
                    shift.id === EVENING ? { ...shift, minCounterStaff: 0 } : shift,
                  ),
                }
              : [],
        }),
      );
      const { user } = renderTeam();
      await chip('Lan', 'T3 01/12', 'Sáng');
      // Today (Tue 01/12, 10:00): Lan works Sáng, under way: enough.
      const enough = line('Sáng')[1]!;
      expect(enough).toHaveTextContent(/^Sáng1 quầy/);
      expect(enough).not.toHaveClass('text-destructive');
      expect(enough).toHaveAttribute(
        'title',
        'Ca Sáng 08:00–14:00: 1 người (1 nhân viên quầy, 0 soát vé). Cần tối thiểu 1 nhân viên quầy.',
      );
      // Today's Chiều has nobody yet: short.
      const short = line('Chiều')[1]!;
      expect(short).toHaveTextContent(/^Chiều0\/1 quầy · thiếu 1/);
      expect(short).toHaveClass('text-destructive');
      // Ticking a cashier fills it at once.
      await user.click(await chip('Lan', 'T3 01/12', 'Chiều'));
      expect(line('Chiều')[1]).toHaveTextContent(/^Chiều1 quầy/);
      expect(line('Chiều')[1]).not.toHaveClass('text-destructive');

      // Tối needs no counter staff: nobody there is not a warning.
      const none = line('Tối')[3]!;
      expect(none).toHaveTextContent(/^Tối0 quầy/);
      expect(none).toHaveClass('text-muted-foreground');
      expect(none.title).toBe(
        'Ca Tối 18:00–01:00: 0 người (0 nhân viên quầy, 0 soát vé). Ca này không yêu cầu nhân viên quầy.',
      );

      // Monday is over: grey, never short.
      for (const past of [line('Sáng')[0]!, line('Chiều')[0]!]) {
        expect(past).toHaveTextContent(/0 quầy/);
        expect(past).not.toHaveTextContent('thiếu');
        expect(past).toHaveClass('text-muted-foreground');
        expect(past.title).toMatch(/Ca đã kết thúc\.$/);
      }
    });

    it('a shift of today that has ended is grey; one still to end keeps the warning', async () => {
      vi.setSystemTime(new Date('2026-12-01T08:00:00.000Z'));
      get.mockImplementation((url: string) =>
        Promise.resolve({
          data: url.endsWith('/staff')
            ? STAFF
            : url.endsWith('/shifts')
              ? { ...WEEK, now: '2026-12-01T08:00:00.000Z' } // 15:00: Sáng is over
              : [],
        }),
      );
      renderTeam();
      await chip('Lan', 'T3 01/12', 'Sáng');
      expect(line('Sáng')[1]).toHaveClass('text-muted-foreground');
      expect(line('Sáng')[1]!.title).toMatch(/Ca đã kết thúc\.$/);
      expect(line('Chiều')[1]).toHaveTextContent('thiếu 1');
    });
  });

  it('marks the cells the server refused, with its message', async () => {
    const message = 'Minh, 03/12, ca Chiều: ca đã bắt đầu hoặc đã qua, không thể xếp thêm.';
    patch.mockRejectedValue(
      apiError(422, CinemaOpsErrorCode.INVALID_SHIFTS, {
        errors: [
          {
            action: 'add',
            userId: MINH,
            date: '2026-12-03',
            shiftId: AFTERNOON,
            reason: 'STARTED',
            message,
          },
        ],
      }),
    );
    const { user } = renderTeam();
    await user.click(await chip('Minh', 'T5 03/12', 'Chiều'));
    await user.click(screen.getByRole('button', { name: 'Lưu lịch tuần (1)' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(await chip('Minh', 'T5 03/12', 'Chiều')).toHaveAttribute('title', message);

    await user.click(screen.getByRole('button', { name: 'Hủy thay đổi' }));
    expect(screen.getByRole('button', { name: 'Lưu lịch tuần' })).toBeDisabled();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it('copies last week’s shifts as unsaved changes and says what it skipped', async () => {
    const last: WeekShifts = {
      ...WEEK,
      weekStart: '2026-11-23',
      entries: [
        entry(
          31,
          MINH,
          'Minh',
          '2026-11-24',
          AFTERNOON,
          '2026-11-24T07:00:00.000Z',
          '2026-11-24T13:00:00.000Z',
        ),
        entry(
          32,
          MINH,
          'Minh',
          '2026-11-26',
          MORNING,
          '2026-11-26T01:00:00.000Z',
          '2026-11-26T07:00:00.000Z',
        ),
        entry(
          33,
          LAN,
          'Lan',
          '2026-11-25',
          AFTERNOON,
          '2026-11-25T07:00:00.000Z',
          '2026-11-25T13:00:00.000Z',
        ),
        entry(
          34,
          MINH,
          'Minh',
          '2026-11-23',
          MORNING,
          '2026-11-23T01:00:00.000Z',
          '2026-11-23T07:00:00.000Z',
        ),
        entry(
          35,
          HUY,
          'Huy',
          '2026-11-27',
          MORNING,
          '2026-11-27T01:00:00.000Z',
          '2026-11-27T07:00:00.000Z',
        ),
      ] as WeekShifts['entries'],
    };
    get.mockImplementation((url: string, options?: { params?: { weekStart?: string } }) =>
      Promise.resolve({
        data: url.endsWith('/staff')
          ? STAFF
          : url.endsWith('/shifts')
            ? options?.params?.weekStart === '2026-11-23'
              ? last
              : WEEK
            : [],
      }),
    );
    const { user } = renderTeam();
    await chip('Minh', 'T3 01/12', 'Chiều');
    await user.click(screen.getByRole('button', { name: 'Sao chép tuần trước' }));

    const report = await screen.findByText(/^Đã thêm 2, bỏ qua 3/);
    expect(report).toBeInTheDocument();
    expect(
      screen.getByText('Lan, T4 02/12, ca Chiều: trùng giờ với ca Tối (18:00–01:00)'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Minh, T2 30/11, ca Sáng: ca đã bắt đầu hoặc đã qua'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Huy, T6 04/12, ca Sáng: nhân viên đã bị khóa hoặc không còn ở rạp'),
    ).toBeInTheDocument();
    expect(await chip('Minh', 'T3 01/12', 'Chiều')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Lưu lịch tuần (2)' })).toBeEnabled();
  });
});
