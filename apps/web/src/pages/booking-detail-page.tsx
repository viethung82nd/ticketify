import { type Booking, BookingStatus, formatVnd } from '@ticketify/shared';
import { AlertTriangle, CircleCheck, Clock, Download, Info, TimerOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { BookingStepper } from '@/components/booking/booking-stepper';
import { PriceSummary } from '@/components/booking/price-summary';
import { Button } from '@/components/ui/button';
import { useBooking } from '@/features/bookings/bookings-api';
import { formatCountdown, useCountdown } from '@/features/bookings/use-countdown';
import { errorCodeOf } from '@/features/catalog/catalog-errors';
import { PaymentOptions } from '@/features/payments/payment-options';
import { SEAT_TYPE_NAMES } from '@/features/seats/seat-selection';
import { TicketQrList } from '@/features/tickets/ticket-qr-list';
import { useTicketPdf } from '@/features/tickets/tickets-api';
import { cinemaDate, cinemaTime, longDayLabel } from '@/lib/cinema-time';
import type { BookingPageState } from './booking-page';

const vnd = (amount: number) => `${formatVnd(amount)} ₫`;

const STATUS_LABELS: Record<BookingStatus, string> = {
  [BookingStatus.PENDING]: 'Chờ thanh toán',
  [BookingStatus.CONFIRMED]: 'Đã xác nhận',
  [BookingStatus.NEEDS_REVIEW]: 'Đang được xử lý',
  [BookingStatus.EXPIRED]: 'Đã hết hạn',
};

function Countdown({
  booking,
  serverOffsetMs,
  onElapsed,
}: {
  booking: Booking;
  serverOffsetMs: number;
  onElapsed: () => void;
}) {
  const remaining = useCountdown(booking.expiresAt, serverOffsetMs);
  const elapsed = remaining <= 0;
  useEffect(() => {
    if (elapsed) onElapsed();
  }, [elapsed, onElapsed]);
  if (elapsed) return null;
  const urgent = remaining < 60_000;
  return (
    <div className="flex items-center justify-between gap-4 rounded-2xl border border-brand/40 bg-brand/10 px-5 py-4">
      <div className="flex items-center gap-3">
        <Clock className="size-6 text-brand" aria-hidden />
        <div>
          <p className="font-semibold text-cream">Ghế đang được giữ cho bạn</p>
          <p className="text-sm text-muted-foreground">
            Hoàn tất thanh toán trước khi hết giờ (hạn {cinemaTime(booking.expiresAt)}).
          </p>
        </div>
      </div>
      <p
        role="timer"
        aria-label="Thời gian giữ ghế còn lại"
        data-testid="countdown"
        data-remaining-ms={remaining}
        className={
          urgent
            ? 'text-3xl font-extrabold text-destructive tabular-nums'
            : 'text-3xl font-extrabold text-brand tabular-nums'
        }
      >
        {formatCountdown(remaining)}
      </p>
    </div>
  );
}

function ExpiredScreen({ booking }: { booking: Booking }) {
  return (
    <div
      role="alert"
      data-testid="booking-expired"
      className="flex flex-col items-center gap-4 rounded-2xl border border-white/10 bg-surface px-6 py-12 text-center"
    >
      <TimerOff className="size-10 text-muted-foreground" aria-hidden />
      <div className="space-y-1">
        <h2 className="text-xl font-bold text-cream">Đơn đã hết hạn</h2>
        <p className="max-w-md text-sm text-muted-foreground">
          Thời gian giữ ghế của đơn {booking.code} đã kết thúc. Ghế sẽ được trả lại cho suất chiếu.
        </p>
      </div>
      <Button asChild className="h-11 rounded-xl px-6 font-semibold">
        <Link to={`/showtimes/${booking.showtimeId}/book`}>Chọn lại ghế</Link>
      </Button>
    </div>
  );
}

/**
 * The ticket PDF of a confirmed booking (ROADMAP 4.8). Right after the payment the worker may
 * still be drawing it, so a 409 TICKET_PDF_NOT_READY is an ordinary answer here, not an error to
 * apologise for: the notification that arrives when it is done tells the page to reload anyway.
 */
function TicketPdfButton({ bookingId }: { bookingId: string }) {
  const pdf = useTicketPdf();
  const notReady = errorCodeOf(pdf.error) === 'TICKET_PDF_NOT_READY';

  return (
    <div className="space-y-1.5">
      <Button
        className="h-11 w-full rounded-xl font-semibold sm:w-auto sm:px-6"
        disabled={pdf.isPending}
        onClick={() => pdf.mutate(bookingId)}
      >
        <Download className="size-4" aria-hidden />
        {pdf.isPending ? 'Đang lấy vé…' : 'Tải vé PDF'}
      </Button>
      {pdf.isError && (
        <p role="status" className="text-sm text-muted-foreground">
          {notReady
            ? 'Vé đang được chuẩn bị, vui lòng thử lại sau một lát.'
            : 'Chưa tải được vé. Vui lòng thử lại.'}
        </p>
      )}
    </div>
  );
}

/**
 * `/bookings/:id` (ROADMAP 2.13): the booking and, while it is PENDING, a countdown to `expiresAt`
 * anchored to the server clock. Past it, or once the API reports `expired`, the "Đơn đã hết hạn"
 * screen replaces the clock. Any other status is shown as is, without a clock.
 */
export function BookingDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const { data, isPending, error, refetch } = useBooking(id);
  const shownSubtotal = (location.state as BookingPageState | null)?.localSubtotal;
  /** The countdown reached 0 on the server clock (the API may still say PENDING: grace period). */
  const [clockElapsed, setClockElapsed] = useState(false);
  const onElapsed = useCallback(() => {
    setClockElapsed(true);
    void refetch();
  }, [refetch]);

  if (isPending) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <div
          role="status"
          aria-label="Đang tải đơn"
          className="h-80 animate-pulse rounded-2xl bg-white/5"
        />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        {errorCodeOf(error) === 'BOOKING_NOT_FOUND' ? (
          <EmptyState title="Không tìm thấy đơn">
            <p>Đơn không tồn tại hoặc không thuộc tài khoản của bạn.</p>
          </EmptyState>
        ) : (
          <ErrorState error={error} onRetry={() => void refetch()} />
        )}
      </div>
    );
  }

  const { booking, serverOffsetMs } = data;
  const pending = booking.status === BookingStatus.PENDING;
  const expired =
    booking.status === BookingStatus.EXPIRED || (pending && (booking.expired || clockElapsed));
  const showClock = pending && !expired;

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6">
      <header className="space-y-1">
        <p className="text-sm text-muted-foreground">Mã đơn</p>
        <h1
          className="text-3xl font-extrabold tracking-wider text-cream"
          data-testid="booking-code"
        >
          {booking.code}
        </h1>
      </header>
      <BookingStepper current={2} />

      {shownSubtotal !== undefined && shownSubtotal !== booking.subtotal && (
        <p
          role="status"
          className="flex gap-2 rounded-xl border border-brand/40 bg-brand/10 px-4 py-2.5 text-sm text-cream"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
          Tạm tính máy chủ tính là {vnd(booking.subtotal)}, khác với {vnd(shownSubtotal)} hiển thị
          lúc chọn (giá combo hoặc giá vé vừa thay đổi). Đơn dùng giá của máy chủ.
        </p>
      )}

      {expired ? (
        <ExpiredScreen booking={booking} />
      ) : showClock ? (
        <>
          <Countdown booking={booking} serverOffsetMs={serverOffsetMs ?? 0} onElapsed={onElapsed} />
          {serverOffsetMs === null && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <AlertTriangle className="size-3.5" aria-hidden />
              Thời gian có thể không chính xác.
            </p>
          )}
        </>
      ) : (
        <p
          role="status"
          className="flex items-center gap-2 rounded-2xl border border-white/10 bg-surface px-5 py-4 font-semibold text-cream"
        >
          <CircleCheck className="size-5 text-brand" aria-hidden />
          Trạng thái: {STATUS_LABELS[booking.status]}
        </p>
      )}

      {booking.status === BookingStatus.CONFIRMED && <TicketPdfButton bookingId={booking.id} />}
      {booking.status === BookingStatus.CONFIRMED && <TicketQrList bookingId={booking.id} />}

      <section
        aria-label="Chi tiết đơn"
        className="space-y-5 rounded-2xl border border-white/10 bg-surface p-5"
      >
        <div>
          <h2 className="text-lg font-bold text-cream">{booking.movie.title}</h2>
          <p className="text-sm text-muted-foreground">
            {cinemaTime(booking.showtime.startsAt)},{' '}
            {longDayLabel(cinemaDate(booking.showtime.startsAt))} · {booking.room.name}
          </p>
        </div>
        <div className="border-t border-white/10 pt-4">
          <PriceSummary
            lines={[
              ...booking.seats.map((seat) => ({
                key: seat.seatId,
                label: `Ghế ${seat.label} · ${SEAT_TYPE_NAMES[seat.type]}`,
                amount: seat.price,
              })),
              ...booking.combos.map((combo) => ({
                key: combo.comboId,
                label: `${combo.name} × ${combo.quantity}`,
                amount: combo.amount,
              })),
            ]}
            subtotal={booking.subtotal}
            voucher={
              booking.voucherCode ? { code: booking.voucherCode, discount: booking.discount } : null
            }
            total={booking.total}
            totalLabel="Tổng cộng"
            totalTestId="booking-total"
          />
        </div>
        {showClock && (
          <div className="space-y-3 border-t border-white/10 pt-4">
            <PaymentOptions
              bookingId={booking.id}
              onStale={() => void refetch()}
              serverOffsetMs={serverOffsetMs ?? 0}
            />
            <p className="text-xs text-muted-foreground">
              VNPay và MoMo: bạn sẽ được chuyển sang cổng thanh toán đã chọn. Chuyển khoản: quét mã
              VietQR, đơn được xác nhận khi ngân hàng báo nhận tiền. Hiện chưa thể hủy giữ ghế trên
              trang này: nếu bạn rời trang, ghế vẫn được giữ đến khi hết hạn.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
