import { ApprovalErrorCode, PosShiftStatus } from '@ticketify/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError } from '@/test/api-error';
import { ManagerFeedbackPage } from './feedback-page';
import { ManagerPosShiftsPage } from './pos-shifts-page';

// Only the HTTP client is fake: the pages, their forms and the shared schemas run for real.
const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api-client', () => ({
  apiClient: { get, post, patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

const CINEMA = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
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
});

describe('UC-M08 shift close', () => {
  it('counts notes, shows the difference, asks for an explanation and sends the PIN', async () => {
    get.mockResolvedValue({ data: [shift] });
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
    get.mockResolvedValue({ data: [shift] });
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
