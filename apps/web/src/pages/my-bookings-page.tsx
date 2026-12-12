import { type Booking, BookingStatus, BookingTab, formatVnd } from '@ticketify/shared';
import { Download, Ticket } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { useMyBookings } from '@/features/bookings/bookings-api';
import { useTicketPdf } from '@/features/tickets/tickets-api';
import { cinemaDate, cinemaTime } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';
import { usePageTitle } from '@/lib/page-title';

const vnd = (amount: number) => `${formatVnd(amount)} ₫`;

const STATUS: Record<BookingStatus, { label: string; className: string }> = {
  [BookingStatus.PENDING]: {
    label: 'Chờ thanh toán',
    className: 'border-brand/50 bg-brand/10 text-brand',
  },
  [BookingStatus.CONFIRMED]: {
    label: 'Đã xác nhận',
    className: 'border-[#4cc38a]/40 bg-[#4cc38a]/10 text-[#86dcb0]',
  },
  [BookingStatus.NEEDS_REVIEW]: {
    label: 'Đang được xử lý',
    className: 'border-amber-400/50 bg-amber-400/10 text-amber-300',
  },
  [BookingStatus.EXPIRED]: {
    label: 'Đã hết hạn',
    className: 'border-line/15 bg-line/5 text-muted-foreground',
  },
  [BookingStatus.REFUNDED]: {
    label: 'Đã hoàn tiền',
    className: 'border-line/15 bg-line/5 text-muted-foreground',
  },
  [BookingStatus.EXCHANGED]: {
    label: 'Đã đổi',
    className: 'border-line/15 bg-line/5 text-muted-foreground',
  },
};

/** The download button of one booking; only a confirmed booking has a PDF to hand out. */
function DownloadTickets({ booking }: { booking: Booking }) {
  const pdf = useTicketPdf();
  const notReady = pdf.error !== null && pdf.isError;

  return (
    <div className="flex flex-col items-end">
      <Button variant="outline" disabled={pdf.isPending} onClick={() => pdf.mutate(booking.id)}>
        <Download className="size-4" aria-hidden />
        {pdf.isPending ? 'Đang lấy vé…' : 'Tải vé PDF'}
      </Button>
      {/* Always in the page, empty until needed: a live region added with its text is often
          not read out. */}
      <p
        role="status"
        className={cn('max-w-56 text-right text-xs text-muted-foreground', notReady && 'mt-1')}
      >
        {notReady ? 'Vé đang được chuẩn bị, vui lòng thử lại sau một lát.' : null}
      </p>
    </div>
  );
}

function BookingRow({ booking }: { booking: Booking }) {
  const status = STATUS[booking.status];
  const seats = booking.seats.map((seat) => seat.label).join(', ');

  return (
    <li className="panel rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={`/bookings/${booking.id}`}
              className="text-lg font-semibold text-cream hover:text-brand"
            >
              {booking.movie.title}
            </Link>
            <span
              className={`rounded-md border px-2.5 py-0.5 text-xs font-medium ${status.className}`}
            >
              {status.label}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {cinemaTime(booking.showtime.startsAt)} · {cinemaDate(booking.showtime.startsAt)} ·{' '}
            {booking.cinema.name}, {booking.room.name}
          </p>
          <p className="text-sm text-muted-foreground">
            Ghế {seats} · {vnd(booking.total)} · mã đơn{' '}
            <span className="font-mono text-cream">{booking.code}</span>
          </p>
        </div>
        {booking.status === BookingStatus.CONFIRMED && <DownloadTickets booking={booking} />}
      </div>
    </li>
  );
}

/**
 * `/me/bookings` (ROADMAP 4.8): the user's own booking history, newest first, with the ticket PDF
 * one click away for every confirmed one.
 *
 * The download asks the API for a fresh presigned link each time and opens it, so nothing
 * long-lived is kept in the page and the file comes straight from storage.
 */
const TABS: { value: BookingTab; label: string }[] = [
  { value: BookingTab.UPCOMING, label: 'Sắp tới' },
  { value: BookingTab.HISTORY, label: 'Lịch sử' },
];

export function MyBookingsPage() {
  usePageTitle('Vé của tôi');
  const [params] = useSearchParams();
  const tab = params.get('tab') === BookingTab.HISTORY ? BookingTab.HISTORY : BookingTab.UPCOMING;
  const { data, isPending, error, refetch } = useMyBookings({ tab });

  return (
    <section className="mx-auto max-w-3xl space-y-6 px-4 py-10 sm:px-6">
      <header className="flex items-center gap-3">
        <Ticket className="size-6 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        <div className="flex-1">
          <h1 className="text-3xl leading-tight font-semibold tracking-[-0.02em] text-cream sm:text-4xl">
            Vé của tôi
          </h1>
          <p className="text-sm text-muted-foreground">
            “Sắp tới”: suất chưa chiếu xong và đơn đang chờ thanh toán. Mở một đơn đã xác nhận để
            xem mã QR vào rạp, hoặc tải vé PDF.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link to="/me/profile">Tài khoản và điểm</Link>
        </Button>
      </header>

      {/* Two views of the list, each its own URL: plain links marked with aria-current, not an
          ARIA tablist (which would also need arrow keys and a tabpanel). */}
      <nav aria-label="Nhóm đơn" className="flex gap-2">
        {TABS.map((item) => (
          <Button key={item.value} asChild variant={tab === item.value ? 'default' : 'outline'}>
            <Link
              to={
                item.value === BookingTab.UPCOMING
                  ? '/me/bookings'
                  : `/me/bookings?tab=${item.value}`
              }
              aria-current={tab === item.value ? 'page' : undefined}
            >
              {item.label}
            </Link>
          </Button>
        ))}
      </nav>

      {isPending && (
        <div
          role="status"
          aria-label="Đang tải danh sách đơn"
          className="h-64 animate-pulse rounded-xl bg-line/5"
        />
      )}
      {!isPending && !data && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && data.items.length === 0 && (
        <EmptyState
          title={tab === BookingTab.UPCOMING ? 'Bạn chưa có suất nào sắp tới' : 'Chưa có đơn cũ'}
        >
          <p>Chọn một suất chiếu và đặt vé, đơn của bạn sẽ xuất hiện ở đây.</p>
          <Button asChild className="mt-3">
            <Link to="/movies">Xem phim đang chiếu</Link>
          </Button>
        </EmptyState>
      )}
      {data && data.items.length > 0 && (
        <ul className="space-y-3">
          {data.items.map((booking) => (
            <BookingRow key={booking.id} booking={booking} />
          ))}
        </ul>
      )}
      {data && data.total > data.items.length && (
        <p className="text-sm text-muted-foreground">
          Hiển thị {data.items.length} trong {data.total} đơn.
        </p>
      )}
    </section>
  );
}
