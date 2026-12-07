import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BookingDetailPage } from './booking-detail-page';

// Only the HTTP client is fake.
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ apiClient: { get, post: vi.fn() } }));

const BOOKING_ID = '01a17e75-7100-7679-b8b1-000000000001';

/** `GET /bookings/:id` answering a whole booking with this status, its hold far in the future. */
const bookingAnswer = (status: string) => ({
  data: {
    id: BOOKING_ID,
    code: 'K7PX3MQ9TA',
    showtimeId: '01a17e75-7100-7679-b8b1-0000000000a1',
    movie: { id: '01a17e75-7100-7679-b8b1-0000000000b1', title: 'Phim', slug: 'phim' },
    showtime: {
      id: '01a17e75-7100-7679-b8b1-0000000000a1',
      startsAt: '2099-11-02T12:00:00.000Z',
      endsAt: '2099-11-02T13:55:00.000Z',
    },
    cinema: {
      id: '01a17e75-7100-7679-b8b1-0000000000c1',
      code: 'MAIN',
      name: 'Ticketify Trung tâm',
      address: '12 Lê Lợi',
    },
    room: { id: '01a17e75-7100-7679-b8b1-0000000000d1', name: 'Phòng 1' },
    status,
    expiresAt: '2099-11-01T10:10:00.000Z',
    holdUntil: '2099-11-01T10:15:00.000Z',
    expired: false,
    seats: [],
    combos: [],
    subtotal: 180_000,
    discount: 0,
    total: 180_000,
    voucherCode: null,
    createdAt: '2099-11-01T10:00:00.000Z',
  },
  headers: {},
});

/** Bookings answer with `status()`; anything else (tickets) never answers. */
function answerWith(status: () => string) {
  get.mockImplementation((url: string) =>
    url === `/bookings/${BOOKING_ID}`
      ? Promise.resolve(bookingAnswer(status()))
      : new Promise(() => undefined),
  );
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/bookings/${BOOKING_ID}`]}>
        <Routes>
          <Route path="/bookings/:id" element={<BookingDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return queryClient;
}

beforeEach(() => {
  get.mockReset();
  document.title = 'Ticketify';
});

describe('BookingDetailPage: title and focus when the booking changes under the user', () => {
  it('names the tab after the booking code', async () => {
    answerWith(() => 'PENDING');
    renderPage();
    await screen.findByTestId('countdown');
    expect(document.title).toBe('Đơn K7PX3MQ9TA · Ticketify');
  });

  it('opened already expired: the expiry is an alert and focus is left alone', async () => {
    answerWith(() => 'EXPIRED');
    renderPage();
    const expired = await screen.findByTestId('booking-expired');
    expect(expired).toHaveAttribute('role', 'alert');
    expect(document.body).toHaveFocus();
  });

  it('expires while the user is on a payment button: focus moves to "Đơn đã hết hạn"', async () => {
    let status = 'PENDING';
    answerWith(() => status);
    const queryClient = renderPage();
    const vnpay = await screen.findByTestId('pay-vnpay');
    vnpay.focus();

    status = 'EXPIRED';
    await queryClient.refetchQueries();

    const heading = await screen.findByRole('heading', { name: 'Đơn đã hết hạn' });
    await waitFor(() => expect(heading).toHaveFocus());
    // Focus already reads it: no alert saying it a second time.
    expect(screen.getByTestId('booking-expired')).not.toHaveAttribute('role');
  });

  it('confirmed while the transfer panel waits: focus moves to the new status', async () => {
    let status = 'PENDING';
    answerWith(() => status);
    const queryClient = renderPage();
    (await screen.findByTestId('pay-sepay')).focus();

    status = 'CONFIRMED';
    await queryClient.refetchQueries({ queryKey: ['bookings'] });

    const line = await screen.findByText(/Trạng thái: Đã xác nhận/);
    await waitFor(() => expect(line).toHaveFocus());
  });
});
