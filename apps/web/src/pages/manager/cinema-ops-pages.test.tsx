import {
  ApprovalErrorCode,
  PosShiftErrorCode,
  PosShiftStatus,
  RefundReason,
  RefundStatus,
  Role,
} from '@ticketify/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { apiError } from '@/test/api-error';
import { ManagerBookingOpsPage } from './booking-ops-page';
import { ManagerFeedbackPage } from './feedback-page';
import { ManagerPosShiftsPage } from './pos-shifts-page';

// Only the HTTP client is fake: the pages, their forms and the shared schemas run for real.
const { get, post, patch } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('@/lib/api-client', () => ({
  apiClient: { get, post, patch, put: vi.fn(), delete: vi.fn() },
}));

const CINEMA = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const LAST = '33333333-3333-4333-8333-333333333333';
const T = '2026-12-01T03:00:00.000Z';

function renderAt(path: string, page: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/manager/cinemas/${CINEMA}/${path}`]}>
        <Routes>
          <Route path={`/manager/cinemas/:cinemaId/${path}`} element={page} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const shift = {
  id: ID,
  cinemaId: CINEMA,
  staff: { id: ID, fullName: 'Lan' },
  status: PosShiftStatus.CLOSE_REQUESTED,
  openingFloat: 500_000,
  openedAt: T,
  closeRequestedAt: T,
  closedAt: null,
  closedByName: null,
  summary: {
    cashSales: 300_000,
    cardSales: 0,
    cashRefunds: 0,
    cashSystem: 800_000,
    transactions: 2,
    ticketOrders: 2,
    ticketRevenue: 300_000,
    concessionOrders: 0,
    concessionRevenue: 0,
    managerDiscount: 0,
    managerDiscountOrders: 0,
  },
  cashActual: null,
  diff: null,
  explanation: null,
  cinemaName: 'Rạp Test',
  counter: { id: ID, code: 'Q01', name: 'Quầy 1' },
  assignment: null,
  shiftEnd: null,
  sellUntil: null,
  handover: null,
  recent: [],
};

const feedback = {
  id: ID,
  authorName: 'Minh N.',
  rating: 1,
  category: 'CLEANLINESS',
  content: 'Sàn phòng chiếu dính nước ngọt',
  response: null,
  respondedAt: null,
  createdAt: T,
  cinemaId: CINEMA,
  cinemaName: 'Rạp A',
  bookingCode: 'TK-1',
  status: 'OPEN',
  visibility: 'VISIBLE',
  respondedByName: null,
  resolvedAt: null,
  facilityIncident: false,
  incidentNote: null,
  reportedAt: null,
  reportReason: null,
  hideReason: null,
  moderatedAt: null,
  moderationNote: null,
  updatedAt: T,
};

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  patch.mockReset();
});

const COUNTER_2 = '33333333-3333-4333-8333-333333333333';
const counters = [
  { id: ID, code: 'Q01', name: 'Quầy 1', isActive: true, heldBy: 'Lan', awaitingClose: false },
  {
    id: COUNTER_2,
    code: 'Q02',
    name: 'Quầy 2',
    isActive: true,
    heldBy: 'Minh',
    awaitingClose: true,
  },
];
/** Tills on the till list, counters on the counter list. */
const answerShifts = (tills: unknown[]) =>
  get.mockImplementation((path: string) =>
    Promise.resolve({ data: path.endsWith('/counters') ? counters : tills }),
  );
const signInAs = (role: Role) =>
  useAuthStore.setState({
    status: 'authenticated',
    user: { id: ID, email: 'ql@test.local', fullName: 'QL', phone: null, role, createdAt: T },
  });

describe('UC-M08 counters and overtime', () => {
  const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
  const overdue = {
    ...shift,
    status: PosShiftStatus.OPEN,
    closeRequestedAt: null,
    assignment: {
      id: ID,
      shiftName: 'Sáng',
      date: T.slice(0, 10),
      startAt: minutes(-400),
      endAt: minutes(-45),
    },
    shiftEnd: { id: ID, endAt: minutes(-45) },
    sellUntil: minutes(-15),
  };

  it('names the counter, filters by it, marks a till past its grace and extends the shift', async () => {
    signInAs(Role.CINEMA_MANAGER);
    answerShifts([overdue]);
    patch.mockResolvedValue({
      data: {
        id: ID,
        shiftId: ID,
        shiftName: 'Sáng',
        date: T.slice(0, 10),
        startAt: overdue.assignment.startAt,
        endAt: minutes(15),
        userId: ID,
        fullName: 'Lan',
        role: Role.POS_STAFF,
      },
    });
    const user = renderAt('pos-shifts', <ManagerPosShiftsPage />);

    const card = (await screen.findByText(/Q01 · Lan · Đang mở/)).closest('section')!;
    expect(within(card).getByText('Quá giờ')).toBeInTheDocument();

    await user.selectOptions(await screen.findByLabelText('Lọc theo quầy'), COUNTER_2);
    expect(get).toHaveBeenLastCalledWith(`/manager/cinemas/${CINEMA}/pos-shifts`, {
      params: { status: PosShiftStatus.CLOSE_REQUESTED, counterId: COUNTER_2 },
    });

    const extended = (await screen.findByText(/Q01 · Lan/)).closest('section')!;
    const before = Date.now();
    await user.click(within(extended).getByRole('button', { name: '+1 giờ' }));
    const [path, body] = patch.mock.calls[0] as [string, { endAt: string }];
    expect(path).toBe(`/manager/cinemas/${CINEMA}/shifts/${ID}`);
    // Already past its end: one hour from now, not from the end.
    expect(Date.parse(body.endAt) - before).toBeGreaterThanOrEqual(60 * 60_000 - 1_000);
    expect(Date.parse(body.endAt) - before).toBeLessThanOrEqual(60 * 60_000 + 5_000);
  });

  it("an admin sees the overtime label but cannot extend: that is the manager's call", async () => {
    signInAs(Role.ADMIN);
    answerShifts([overdue]);
    renderAt('pos-shifts', <ManagerPosShiftsPage />);
    expect(await screen.findByText('Quá giờ')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Gia hạn ca' })).not.toBeInTheDocument();
  });

  it('offers the extension from 30 minutes before the end of back-to-back shifts, on the last one', async () => {
    signInAs(Role.CINEMA_MANAGER);
    const endAt = minutes(20);
    // Opened in Sáng, which ended long ago; Chiều right after it ends in 20 minutes.
    answerShifts([{ ...overdue, shiftEnd: { id: LAST, endAt }, sellUntil: minutes(50) }]);
    patch.mockResolvedValue({ data: {} });
    const user = renderAt('pos-shifts', <ManagerPosShiftsPage />);

    const card = (await screen.findByText(/Q01 · Lan · Đang mở/)).closest('section')!;
    expect(within(card).queryByText('Quá giờ')).not.toBeInTheDocument();
    const group = within(card).getByRole('group', { name: 'Gia hạn ca' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['+30 phút', '+1 giờ', '+2 giờ']);
    // Not over yet: added to the end, not to now.
    await user.click(within(group).getByRole('button', { name: '+30 phút' }));
    const [path, body] = patch.mock.calls[0] as [string, { endAt: string }];
    expect(path).toBe(`/manager/cinemas/${CINEMA}/shifts/${LAST}`);
    expect(body.endAt).toBe(new Date(Date.parse(endAt) + 30 * 60_000).toISOString());
  });

  it('a till ending in more than 30 minutes is not offered an extension yet', async () => {
    signInAs(Role.CINEMA_MANAGER);
    answerShifts([
      {
        ...overdue,
        assignment: { ...overdue.assignment, endAt: minutes(45) },
        shiftEnd: { id: ID, endAt: minutes(45) },
        sellUntil: minutes(75),
      },
    ]);
    renderAt('pos-shifts', <ManagerPosShiftsPage />);
    expect(await screen.findByText(/Q01 · Lan · Đang mở/)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Gia hạn ca' })).not.toBeInTheDocument();
  });

  it('a handed-over till names the counter it keeps until it is closed', async () => {
    signInAs(Role.CINEMA_MANAGER);
    answerShifts([shift]);
    renderAt('pos-shifts', <ManagerPosShiftsPage />);
    const card = (await screen.findByText(/Q01 · Lan · Chờ chốt/)).closest('section')!;
    expect(card).toHaveTextContent('Quầy Q01 được giữ tới khi chốt ca này');
    const list = await screen.findByRole('list', { name: 'Danh sách quầy' });
    expect(within(list).getByText('Q02').closest('li')).toHaveTextContent(
      'Chờ quản lý chốt ca của Minh',
    );
  });

  it('adds a counter, renames one and cannot switch off one in use', async () => {
    signInAs(Role.CINEMA_MANAGER);
    answerShifts([]);
    post.mockResolvedValue({ data: {} });
    patch.mockRejectedValueOnce(apiError(409, PosShiftErrorCode.COUNTER_IN_USE));
    patch.mockResolvedValue({ data: {} });
    const user = renderAt('pos-shifts', <ManagerPosShiftsPage />);

    const list = await screen.findByRole('list', { name: 'Danh sách quầy' });
    const q01 = within(list).getByText('Q01').closest('li')!;
    expect(q01).toHaveTextContent('Lan đang mở ca');
    await user.click(within(q01).getByRole('button', { name: 'Tắt quầy' }));
    expect(await within(q01).findByText(/Quầy đang có ca chưa chốt/)).toBeInTheDocument();
    expect(patch).toHaveBeenCalledWith(`/manager/cinemas/${CINEMA}/counters/${ID}`, {
      isActive: false,
    });

    const name = within(list).getByLabelText('Tên quầy Q02');
    await user.clear(name);
    await user.type(name, 'Quầy VIP');
    await act(() =>
      user.click(within(name.closest('li')!).getByRole('button', { name: 'Lưu tên' })),
    );
    expect(patch).toHaveBeenLastCalledWith(`/manager/cinemas/${CINEMA}/counters/${COUNTER_2}`, {
      name: 'Quầy VIP',
    });

    const form = screen.getByRole('form', { name: 'Thêm quầy' });
    await user.type(within(form).getByLabelText('Mã quầy'), 'q03');
    await user.type(within(form).getByLabelText('Tên quầy'), 'Quầy 3');
    await user.click(within(form).getByRole('button', { name: 'Thêm quầy' }));
    expect(post).toHaveBeenCalledWith(`/manager/cinemas/${CINEMA}/counters`, {
      code: 'Q03',
      name: 'Quầy 3',
    });
  });
});

describe('UC-M04 refund approval when the asker’s till is past its shift', () => {
  const ASSIGNMENT = '44444444-4444-4444-8444-444444444444';
  const request = {
    id: ID,
    status: RefundStatus.PENDING,
    reason: RefundReason.CUSTOMER_CANCEL,
    note: null,
    booking: { id: ID, code: 'ABC123', status: 'CONFIRMED', total: 90_000 },
    showtime: { startsAt: T, movieTitle: 'Phim' },
    requestedBy: 'Lan',
    requestedAt: T,
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    method: null,
    amount: null,
    policyException: false,
    exceptionReason: null,
    pointsReversed: 0,
    stockReturned: false,
  };
  const message =
    'Ca quầy của Lan tại Q01 hết giờ lúc 14:00, đã khóa bán từ 14:30. ' +
    'Hãy gia hạn ca hoặc yêu cầu nhân viên kết ca trước khi duyệt.';
  const endAt = new Date(Date.now() - 45 * 60_000).toISOString();
  const overtime = () => {
    const error = apiError(409, PosShiftErrorCode.POS_SHIFT_OVERTIME, {
      sellUntil: new Date(Date.parse(endAt) + 30 * 60_000).toISOString(),
      endAt,
      assignmentId: ASSIGNMENT,
      staffName: 'Lan',
      counterCode: 'Q01',
    });
    (error.response!.data as { message: string }).message = message;
    return error;
  };

  it('tells whose till and since when, and extends the shift right there', async () => {
    signInAs(Role.CINEMA_MANAGER);
    get.mockResolvedValue({ data: [request] });
    post.mockRejectedValueOnce(overtime());
    patch.mockResolvedValue({
      data: {
        id: ASSIGNMENT,
        userId: ID,
        date: T.slice(0, 10),
        shiftId: ID,
        fullName: 'Lan',
        status: 'ACTIVE',
        startAt: T,
        endAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        till: 'OPEN',
      },
    });
    const user = renderAt('booking-ops', <ManagerBookingOpsPage />);

    await user.type(await screen.findByLabelText('Mã PIN quản lý'), '482913');
    await user.click(screen.getByRole('button', { name: 'Duyệt' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    const group = screen.getByRole('group', { name: 'Gia hạn ca' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['+30 phút', '+1 giờ']);

    const before = Date.now();
    await user.click(within(group).getByRole('button', { name: '+30 phút' }));
    const [path, body] = patch.mock.calls[0] as [string, { endAt: string }];
    expect(path).toBe(`/manager/cinemas/${CINEMA}/shifts/${ASSIGNMENT}`);
    // Already past its end: from now.
    expect(Date.parse(body.endAt) - before).toBeGreaterThanOrEqual(30 * 60_000 - 1_000);
    expect(Date.parse(body.endAt) - before).toBeLessThanOrEqual(30 * 60_000 + 5_000);
    // Extended: the refusal is gone, approve again.
    await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
    expect(screen.queryByRole('group', { name: 'Gia hạn ca' })).not.toBeInTheDocument();
  });

  it('an admin is told the same but extending stays the manager’s call', async () => {
    signInAs(Role.ADMIN);
    get.mockResolvedValue({ data: [request] });
    post.mockRejectedValueOnce(overtime());
    const user = renderAt('booking-ops', <ManagerBookingOpsPage />);

    await user.type(await screen.findByLabelText('Mã PIN quản lý'), '482913');
    await user.click(screen.getByRole('button', { name: 'Duyệt' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Gia hạn ca' })).not.toBeInTheDocument();
  });

  it('a cash refund with no till at a counter says so', async () => {
    signInAs(Role.CINEMA_MANAGER);
    get.mockResolvedValue({ data: [request] });
    const error = apiError(409, PosShiftErrorCode.CASH_TILL_REQUIRED);
    (error.response!.data as { message: string }).message =
      'Hoàn tiền mặt cần một ca quầy đang mở. Hãy mở ca tại một quầy rồi duyệt lại.';
    post.mockRejectedValueOnce(error);
    const user = renderAt('booking-ops', <ManagerBookingOpsPage />);

    await user.type(await screen.findByLabelText('Mã PIN quản lý'), '482913');
    await user.click(screen.getByRole('button', { name: 'Duyệt' }));
    expect(
      await screen.findByText(
        'Hoàn tiền mặt cần một ca quầy đang mở. Hãy mở ca tại một quầy rồi duyệt lại.',
      ),
    ).toBeInTheDocument();
  });
});

describe('UC-M08 shift close', () => {
  it('counts notes, shows the difference, asks for an explanation and sends the PIN', async () => {
    answerShifts([shift]);
    post.mockResolvedValue({ data: {} });
    const user = renderAt('pos-shifts', <ManagerPosShiftsPage />);

    const note = await screen.findByLabelText('500.000 ₫');
    await user.type(note, '1');
    await user.type(screen.getByLabelText('200.000 ₫'), '1');
    expect(screen.getByText(/Đếm được/)).toHaveTextContent('lệch -100.000 ₫');

    await user.type(screen.getByLabelText('Giải trình chênh lệch'), 'Thối nhầm cho khách');
    await user.type(screen.getByLabelText('Mã PIN quản lý'), '482913');
    await user.click(screen.getByRole('button', { name: 'Chốt ca' }));

    expect(post).toHaveBeenCalledWith(`/manager/cinemas/${CINEMA}/pos-shifts/${ID}/close`, {
      cashActual: 700_000,
      denominations: { '500000': 1, '200000': 1 },
      managerPin: '482913',
      explanation: 'Thối nhầm cho khách',
    });
  });

  it('a wrong PIN is told in Vietnamese', async () => {
    answerShifts([shift]);
    post.mockRejectedValue(apiError(403, ApprovalErrorCode.MANAGER_PIN_INVALID));
    const user = renderAt('pos-shifts', <ManagerPosShiftsPage />);

    await user.type(await screen.findByLabelText('500.000 ₫'), '1');
    await user.type(screen.getByLabelText('200.000 ₫'), '1');
    await user.type(screen.getByLabelText('100.000 ₫'), '1');
    await user.type(screen.getByLabelText('Mã PIN quản lý'), '000000');
    await user.click(screen.getByRole('button', { name: 'Chốt ca' }));

    expect(await screen.findByText('Mã PIN (hoặc email quản lý) không đúng.')).toBeInTheDocument();
  });
});

describe('UC-M12 feedback', () => {
  it('filters by rating and responds with a note', async () => {
    get.mockResolvedValue({ data: [feedback] });
    post.mockResolvedValue({ data: feedback });
    const user = renderAt('feedback', <ManagerFeedbackPage />);

    await screen.findByText('Sàn phòng chiếu dính nước ngọt');
    await user.selectOptions(screen.getByLabelText('Lọc theo số sao'), '1');
    expect(get).toHaveBeenLastCalledWith(`/manager/cinemas/${CINEMA}/feedback`, {
      params: { rating: 1 },
    });
    // The filtered list is a new query: the card is rendered again from its answer.
    const card = (await screen.findByText('Sàn phòng chiếu dính nước ngọt')).closest('article')!;

    await user.selectOptions(within(card).getByLabelText('Thao tác'), 'respond');
    await user.type(
      within(card).getByLabelText('Trả lời khách (hiển thị công khai)'),
      'Rạp xin lỗi quý khách',
    );
    await user.click(within(card).getByRole('button', { name: 'Gửi trả lời' }));

    expect(post).toHaveBeenCalledWith(`/manager/cinemas/${CINEMA}/feedback/${ID}/respond`, {
      note: 'Rạp xin lỗi quý khách',
    });
  });
});
