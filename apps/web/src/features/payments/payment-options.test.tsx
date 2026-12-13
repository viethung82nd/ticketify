import { PaymentErrorCode } from '@ticketify/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError } from '@/test/api-error';
import { PaymentOptions } from './payment-options';

// The HTTP client is fake; the component, its schemas and messages are real.
const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ apiClient: { get, post } }));

const BOOKING_ID = '01a17e75-7100-7679-b8b1-000000000001';
const PAYMENT_ID = '01a17e75-7100-7679-b8b1-0000000000f1';

function renderOptions() {
  const onStale = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <PaymentOptions bookingId={BOOKING_ID} onStale={onStale} />
    </QueryClientProvider>,
  );
  return { onStale, user: userEvent.setup(), sepay: screen.getByTestId('pay-sepay') };
}

beforeEach(() => {
  post.mockReset();
  // The transfer panel polls the booking; it never answers here (the page owns that query).
  get.mockReset();
  get.mockReturnValue(new Promise(() => undefined));
});

/** `201` of `POST /payments/sepay` (test values; nothing secret is ever in it). */
const SEPAY_CREATED = {
  paymentId: PAYMENT_ID,
  provider: 'SEPAY',
  amount: 180_000,
  transferContent: 'TKF04817263',
  qrCodeUrl:
    'https://vietqr.app/img?acc=0071000888999&bank=MBBank&amount=180000&des=TKF04817263&template=compact',
  bankCode: 'MBBank',
  accountNumber: '0071000888999',
  accountHolder: 'CONG TY TICKETIFY',
  expiresAt: '2099-11-01T10:10:00.000Z',
  reused: false,
};

describe('PaymentOptions', () => {
  it.each([
    [503, PaymentErrorCode.PAYMENT_NOT_CONFIGURED, 'đang tạm ngưng'],
    [429, PaymentErrorCode.TOO_MANY_ATTEMPTS, 'quá nhanh'],
  ])('%i %s: a message, no panel, the button usable again', async (status, code, text) => {
    post.mockRejectedValue(apiError(status, code));
    const { user, sepay, onStale } = renderOptions();

    await user.click(sepay);

    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.queryByTestId('sepay-panel')).not.toBeInTheDocument();
    expect(sepay).toBeEnabled();
    expect(onStale).not.toHaveBeenCalled();
  });

  it('422 BOOKING_EXPIRED: the booking shown is reloaded', async () => {
    post.mockRejectedValue(apiError(422, PaymentErrorCode.BOOKING_EXPIRED));
    const { user, sepay, onStale } = renderOptions();

    await user.click(sepay);

    expect(await screen.findByRole('alert')).toHaveTextContent('Đã hết thời gian thanh toán');
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it('offers a bank transfer through SePay', () => {
    const { sepay } = renderOptions();

    expect(sepay).toHaveTextContent('Chuyển khoản ngân hàng (VietQR)');
  });

  it('SePay: sends only the booking id, shows the QR, the exact amount and content, and waits', async () => {
    post.mockResolvedValue({ data: SEPAY_CREATED });
    const { user, sepay } = renderOptions();

    await user.click(sepay);

    expect(post).toHaveBeenCalledWith('/payments/sepay', { bookingId: BOOKING_ID });
    const panel = await screen.findByTestId('sepay-panel');
    expect(within(panel).getByTestId('sepay-qr')).toHaveAttribute('src', SEPAY_CREATED.qrCodeUrl);
    expect(within(panel).getByTestId('sepay-amount')).toHaveTextContent('180.000 ₫');
    expect(within(panel).getByTestId('sepay-content')).toHaveTextContent('TKF04817263');
    expect(within(panel).getByTestId('sepay-account')).toHaveTextContent('0071000888999');
    expect(
      within(panel)
        .getAllByRole('status')
        .some((status) => status.textContent?.includes('Đang chờ ngân hàng báo nhận tiền')),
    ).toBe(true);
    expect(within(panel).getByTestId('sepay-countdown')).toHaveTextContent(/^\d{2,}:\d{2}$/);
    // The booking is read again (polling) to learn when the webhook confirmed it.
    expect(get).toHaveBeenCalledWith(`/bookings/${BOOKING_ID}`);
  });

  it('SePay: one click at a time; the button is disabled until the API answers', async () => {
    let answer: (value: unknown) => void = () => undefined;
    post.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { user, sepay } = renderOptions();

    await user.click(sepay);
    await user.click(sepay);

    expect(sepay).toBeDisabled();
    expect(sepay).toHaveTextContent('Đang tạo mã chuyển khoản…');
    expect(post).toHaveBeenCalledTimes(1);
    answer({ data: SEPAY_CREATED });
    expect(await screen.findByTestId('sepay-panel')).toBeInTheDocument();
  });

  it('SePay: "Chọn phương thức khác" goes back to the button', async () => {
    post.mockResolvedValue({ data: SEPAY_CREATED });
    const { user, sepay } = renderOptions();
    await user.click(sepay);

    await user.click(await screen.findByRole('button', { name: 'Chọn phương thức khác' }));

    expect(screen.queryByTestId('sepay-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('pay-sepay')).toBeEnabled();
  });

  it('SePay: focus goes to the panel heading, then back to the transfer button (never to <body>)', async () => {
    post.mockResolvedValue({ data: SEPAY_CREATED });
    const { user, sepay } = renderOptions();
    await user.click(sepay);

    const heading = await screen.findByRole('heading', { name: 'Chuyển khoản ngân hàng (VietQR)' });
    expect(heading).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Chọn phương thức khác' }));
    expect(screen.getByTestId('pay-sepay')).toHaveFocus();
  });

  it('SePay: the countdown is a timer outside every live region (not read out each second)', async () => {
    post.mockResolvedValue({ data: SEPAY_CREATED });
    const { user, sepay } = renderOptions();
    await user.click(sepay);

    const countdown = await screen.findByTestId('sepay-countdown');
    expect(countdown).toHaveAttribute('role', 'timer');
    expect(countdown.closest('[role="status"],[role="alert"],[aria-live]')).toBeNull();
    expect(screen.getByText(/Đang chờ ngân hàng báo nhận tiền/)).toHaveAttribute('role', 'status');
  });

  it('SePay: copying is announced, and a refused clipboard says to copy by hand', async () => {
    post.mockResolvedValue({ data: SEPAY_CREATED });
    const { user, sepay } = renderOptions();
    await user.click(sepay);

    await user.click(await screen.findByRole('button', { name: 'Sao chép số tiền' }));
    expect(await screen.findByText('Đã sao chép số tiền')).toHaveAttribute('role', 'status');

    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
    await user.click(screen.getByRole('button', { name: 'Sao chép nội dung' }));
    const refused = await screen.findByText('Không sao chép được, hãy chép tay');
    expect(refused).toHaveAttribute('role', 'status');
    expect(refused).not.toHaveClass('sr-only');
  });

  it('SePay 409 BOOKING_ALREADY_PAID: the booking shown is reloaded', async () => {
    post.mockRejectedValue(apiError(409, PaymentErrorCode.BOOKING_ALREADY_PAID));
    const { user, sepay, onStale } = renderOptions();

    await user.click(sepay);

    expect(await screen.findByRole('alert')).toHaveTextContent('đã được thanh toán');
    expect(onStale).toHaveBeenCalledTimes(1);
  });
});
