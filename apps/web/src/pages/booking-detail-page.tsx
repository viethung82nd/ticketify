import { type Booking, BookingStatus, formatVnd } from '@ticketify/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CircleCheck, Clock, Download, Info, Loader2, TimerOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { BookingStepper } from '@/components/booking/booking-stepper';
import { PriceSummary } from '@/components/booking/price-summary';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { FormAlert } from '@/features/auth/auth-card';
import { cancelErrorMessage } from '@/features/bookings/booking-errors';
import { cancelBooking, myBookingKeys, useBooking } from '@/features/bookings/bookings-api';
import { formatCountdown, useCountdown } from '@/features/bookings/use-countdown';
import { errorCodeOf } from '@/features/catalog/catalog-errors';
import { PaymentOptions } from '@/features/payments/payment-options';
import { SEAT_TYPE_NAMES } from '@/features/seats/seat-selection';
import { TicketQrList } from '@/features/tickets/ticket-qr-list';
import { useTicketPdf } from '@/features/tickets/tickets-api';
import { cinemaDate, cinemaTime, longDayLabel } from '@/lib/cinema-time';
import { useFocusOnMount } from '@/lib/focus';
import { usePageTitle } from '@/lib/page-title';
import { cn } from '@/lib/utils';
import { BookingFeedback } from '@/features/cinema-ops/customer-feedback';
import type { BookingPageState } from './booking-page';

const vnd = (amount: number) => `${formatVnd(amount)} ₫`;

const STATUS_LABELS: Record<BookingStatus, string> = {
  [BookingStatus.PENDING]: 'Chờ thanh toán',
  [BookingStatus.CONFIRMED]: 'Đã xác nhận',
  [BookingStatus.NEEDS_REVIEW]: 'Đang được xử lý',
  [BookingStatus.EXPIRED]: 'Đã hết hạn',
  [BookingStatus.REFUNDED]: 'Đã hoàn tiền',
  [BookingStatus.EXCHANGED]: 'Đã đổi sang đơn khác',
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
    <div className="flex items-center justify-between gap-4 panel rounded-2xl px-5 py-4">
      <div className="flex items-center gap-3">
        <Clock className="size-5 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        <div>
          <p className="font-medium text-cream">Ghế đang được giữ cho bạn</p>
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
            ? 'text-3xl font-medium tracking-[-0.01em] text-destructive tabular-nums'
            : 'text-3xl font-medium tracking-[-0.01em] text-cream tabular-nums'
        }
      >
        {formatCountdown(remaining)}
      </p>
    </div>
  );
}

/**
 * `takeFocus`: the booking expired while the page was open, so the clock and the payment buttons
 * the user may have been on are gone. Focus moves to the heading, which a screen reader reads,
 * instead of an alert reading the same words a second time.
 */
function ExpiredScreen({
  booking,
  takeFocus,
  cancelled,
}: {
  booking: Booking;
  takeFocus: boolean;
  /** The user cancelled it on this page (the API stores a cancel as EXPIRED too). */
  cancelled: boolean;
}) {
  const heading = useFocusOnMount<HTMLHeadingElement>(takeFocus);
  return (
    <div
      role={takeFocus ? undefined : 'alert'}
      data-testid="booking-expired"
      className="flex flex-col items-center gap-4 panel rounded-2xl px-6 py-12 text-center"
    >
      <TimerOff className="size-8 text-muted-foreground" strokeWidth={1.5} aria-hidden />
      <div className="space-y-1">
        <h2
          ref={heading}
          tabIndex={-1}
          data-focus-target
          className="text-xl font-medium text-cream"
        >
          {cancelled ? 'Đã hủy đơn' : 'Đơn đã hết hạn'}
        </h2>
        <p className="max-w-md text-sm text-muted-foreground">
          {cancelled
            ? `Đơn ${booking.code} đã được hủy và ghế đã được trả lại cho suất chiếu.`
            : `Thời gian giữ ghế của đơn ${booking.code} đã kết thúc. Ghế sẽ được trả lại cho suất chiếu.`}
        </p>
      </div>
      <Button asChild className="h-11 px-6">
        <Link to={`/showtimes/${booking.showtimeId}/book`}>Chọn lại ghế</Link>
      </Button>
    </div>
  );
}

/**
 * The booking's status once it is no longer waiting for payment. `takeFocus`: it just replaced the
 * clock and the payment panel (the transfer was confirmed while the page was open).
 */
function StatusLine({ booking, takeFocus }: { booking: Booking; takeFocus: boolean }) {
  const line = useFocusOnMount<HTMLParagraphElement>(takeFocus);
  return (
    <p
      ref={line}
      tabIndex={takeFocus ? -1 : undefined}
      data-focus-target
      role="status"
      className="flex items-center gap-2 panel rounded-2xl px-5 py-4 font-medium text-cream"
    >
      <CircleCheck className="size-5 text-brand" aria-hidden />
      Trạng thái: {STATUS_LABELS[booking.status]}
    </p>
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
    <div>
      <Button
        className="h-11 w-full sm:w-auto sm:px-6"
        disabled={pdf.isPending}
        onClick={() => pdf.mutate(bookingId)}
      >
        <Download className="size-4" aria-hidden />
        {pdf.isPending ? 'Đang lấy vé…' : 'Tải vé PDF'}
      </Button>
      {/* Always in the page, empty until needed: a live region added together with its text
          is often not read out. */}
      <p role="status" className={cn('text-sm text-muted-foreground', pdf.isError && 'mt-1.5')}>
        {pdf.isError
          ? notReady
            ? 'Vé đang được chuẩn bị, vui lòng thử lại sau một lát.'
            : 'Chưa tải được vé. Vui lòng thử lại.'
          : null}
      </p>
    </div>
  );
}

/** "Hủy thanh toán": after a confirm, gives the held seats back and ends the booking. */
function CancelBookingButton({
  booking,
  onCancelled,
}: {
  booking: Booking;
  onCancelled: () => void;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const cancel = useMutation({
    mutationFn: () => cancelBooking(booking.id),
    onSuccess: async () => {
      setOpen(false);
      onCancelled();
      await queryClient.invalidateQueries({ queryKey: myBookingKeys.all });
    },
  });

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) cancel.reset();
        setOpen(next);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant="outline" className="h-11 w-full">
          Hủy thanh toán
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogTitle>Hủy đơn {booking.code}?</AlertDialogTitle>
        <AlertDialogDescription>
          Ghế đang giữ sẽ được trả lại ngay cho suất chiếu. Muốn xem phim này bạn cần chọn ghế lại.
          Nếu bạn vừa chuyển khoản, hãy chờ xác nhận thay vì hủy: tiền về sau khi hủy chỉ giữ lại
          được ghế khi ghế còn trống, nếu không đơn sẽ được kiểm tra để hoàn tiền.
        </AlertDialogDescription>
        <FormAlert message={cancel.error ? cancelErrorMessage(cancel.error) : null} />
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <AlertDialogCancel asChild>
            <Button variant="outline">Tiếp tục thanh toán</Button>
          </AlertDialogCancel>
          <Button variant="destructive" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            {cancel.isPending && <Loader2 className="animate-spin" aria-hidden />}
            Hủy đơn
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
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
  const [cancelled, setCancelled] = useState(false);
  const onElapsed = useCallback(() => {
    setClockElapsed(true);
    void refetch();
  }, [refetch]);
  usePageTitle(
    data
      ? `Đơn ${data.booking.code}`
      : errorCodeOf(error) === 'BOOKING_NOT_FOUND'
        ? 'Không tìm thấy đơn'
        : undefined,
  );

  const status = data?.booking.status;
  const pending = status === BookingStatus.PENDING;
  const expired =
    status === BookingStatus.EXPIRED || (pending && (data?.booking.expired || clockElapsed));
  const showClock = pending && !expired;
  /**
   * What the page shows for the booking. When it changes while the page is open (the hold ran out,
   * or the transfer was confirmed), the block that replaces the clock and the payment buttons
   * takes focus; on the first render it does not.
   */
  const phase = data ? (expired ? 'expired' : showClock ? 'pending' : 'settled') : null;
  const [shownPhase, setShownPhase] = useState(phase);
  const [phaseChanged, setPhaseChanged] = useState(false);
  if (phase !== shownPhase) {
    setShownPhase(phase);
    setPhaseChanged(shownPhase !== null);
  }

  if (isPending) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <div
          role="status"
          aria-label="Đang tải đơn"
          className="h-80 animate-pulse rounded-xl bg-line/5"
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

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6">
      <header className="space-y-1">
        <p className="text-sm text-muted-foreground">Mã đơn</p>
        <h1 className="font-mono text-2xl font-medium text-cream" data-testid="booking-code">
          {booking.code}
        </h1>
      </header>
      <BookingStepper current={2} />

      {shownSubtotal !== undefined && shownSubtotal !== booking.subtotal && (
        <p role="status" className="flex gap-2 panel rounded-2xl px-4 py-3 text-sm text-cream">
          <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          Tạm tính máy chủ tính là {vnd(booking.subtotal)}, khác với {vnd(shownSubtotal)} hiển thị
          lúc chọn (giá combo hoặc giá vé vừa thay đổi). Đơn dùng giá của máy chủ.
        </p>
      )}

      {expired ? (
        <ExpiredScreen booking={booking} takeFocus={phaseChanged} cancelled={cancelled} />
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
        <StatusLine booking={booking} takeFocus={phaseChanged} />
      )}

      {booking.status === BookingStatus.CONFIRMED && <TicketPdfButton bookingId={booking.id} />}
      {booking.status === BookingStatus.CONFIRMED && <TicketQrList bookingId={booking.id} />}
      <BookingFeedback booking={booking} />

      <section aria-label="Chi tiết đơn" className="relative space-y-5 panel rounded-2xl p-5">
        <div>
          <h2 className="text-lg font-medium text-cream">{booking.movie.title}</h2>
          <p className="text-sm text-muted-foreground">
            {cinemaTime(booking.showtime.startsAt)},{' '}
            {longDayLabel(cinemaDate(booking.showtime.startsAt))} · {booking.cinema.name},{' '}
            {booking.room.name}
          </p>
          <p className="text-xs text-muted-foreground">{booking.cinema.address}</p>
        </div>
        <div className="ticket-perforation pt-5">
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
          <div className="space-y-3 border-t border-line/10 pt-4">
            <PaymentOptions
              bookingId={booking.id}
              onStale={() => void refetch()}
              serverOffsetMs={serverOffsetMs ?? 0}
            />
            <p className="text-xs text-muted-foreground">
              VNPay và MoMo: bạn sẽ được chuyển sang cổng thanh toán đã chọn. Chuyển khoản: quét mã
              VietQR, đơn được xác nhận khi ngân hàng báo nhận tiền. Nếu bạn rời trang mà không hủy,
              ghế vẫn được giữ đến khi hết hạn.
            </p>
            <CancelBookingButton
              booking={booking}
              onCancelled={() => {
                setCancelled(true);
                void refetch();
              }}
            />
          </div>
        )}
      </section>
    </div>
  );
}
