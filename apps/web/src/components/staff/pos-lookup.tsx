import {
  BookingStatus,
  ReprintErrorCode,
  type StaffLookupHit,
  type TicketPrint,
} from '@ticketify/shared';
import { Printer, Search } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { reprintTickets } from '@/features/cinema-ops/ops-api';
import { opsErrorMessage } from '@/features/cinema-ops/ops-ui';
import { lookupBookings, ticketPrint } from '@/features/staff/pos-api';
import { errorCodeOf } from '@/features/catalog/catalog-errors';
import { usePrintJob } from '@/features/staff/use-print';
import { cinemaDate, cinemaTime } from '@/lib/cinema-time';
import { TicketPrintSheet } from './print-sheet';
import { RefundRequestForm, ReprintApproval } from './pos-till';

const STATUS: Record<BookingStatus, string> = {
  [BookingStatus.PENDING]: 'Chờ thanh toán',
  [BookingStatus.CONFIRMED]: 'Đã thanh toán',
  [BookingStatus.NEEDS_REVIEW]: 'Cần xử lý',
  [BookingStatus.EXPIRED]: 'Hết hạn',
  [BookingStatus.REFUNDED]: 'Đã hoàn',
  [BookingStatus.EXCHANGED]: 'Đã đổi',
};

/** A button that fetches a booking's paper tickets and opens the print dialog (UC-S03). */
export function PrintTicketsButton({
  bookingId,
  label = 'In vé',
}: {
  bookingId: string;
  label?: string;
}) {
  const [printing, print] = usePrintJob<TicketPrint>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsApproval, setNeedsApproval] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        className="h-11 rounded-xl"
        disabled={busy}
        onClick={() =>
          void (async () => {
            setBusy(true);
            setError(null);
            try {
              print(await ticketPrint(bookingId));
            } catch (e) {
              // UC-M06: a second print goes through a manager's approval.
              if (errorCodeOf(e) === ReprintErrorCode.REPRINT_NEEDS_APPROVAL)
                setNeedsApproval(true);
              else setError(opsErrorMessage(e));
            } finally {
              setBusy(false);
            }
          })()
        }
      >
        <Printer className="size-4" aria-hidden />
        {busy ? 'Đang chuẩn bị…' : label}
      </Button>
      {error && (
        <span role="alert" className="text-sm text-destructive">
          Không in được: {error}
        </span>
      )}
      {needsApproval && (
        <ReprintApproval
          onApprove={async (body) => {
            print(await reprintTickets(bookingId, body));
            setNeedsApproval(false);
          }}
        />
      )}
      {printing && <TicketPrintSheet data={printing} />}
    </>
  );
}

/** Find a booking by its code or the customer's phone, and print its tickets again (UC-S03). */
export function PosLookup() {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<StaffLookupHit[] | null>(null);
  const [error, setError] = useState(false);

  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    if (q.trim().length < 3) return;
    setError(false);
    try {
      setResults(await lookupBookings(q.trim()));
    } catch {
      setError(true);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <form onSubmit={(event) => void search(event)} className="flex gap-2">
        <Input
          value={q}
          onChange={(event) => setQ(event.target.value)}
          placeholder="Mã đơn hoặc số điện thoại"
          aria-label="Mã đơn hoặc số điện thoại"
          autoFocus
          autoComplete="off"
          className="h-12 text-lg"
        />
        <Button type="submit" className="h-12 rounded-xl px-6">
          <Search className="size-4" aria-hidden />
          Tìm
        </Button>
      </form>
      {error && <p className="text-sm text-destructive">Không tra cứu được.</p>}
      {results?.length === 0 && (
        <p className="text-sm text-muted-foreground">Không có đơn nào ở rạp bạn làm việc.</p>
      )}
      <ul className="space-y-2">
        {results?.map((booking) => (
          <li
            key={booking.id}
            className="flex flex-wrap items-center gap-3 rounded-xl border border-line/8 bg-surface p-3"
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium text-cream">
                <span className="font-mono">{booking.code}</span> · {booking.movie.title}
              </p>
              <p className="text-sm text-muted-foreground">
                {cinemaTime(booking.showtime.startsAt)}{' '}
                {cinemaDate(booking.showtime.startsAt).split('-').reverse().join('/')} ·{' '}
                {booking.room.name} · {booking.seats.map((seat) => seat.label).join(', ')} ·{' '}
                {STATUS[booking.status]}
                {booking.customerPhone && ` · SĐT ${booking.customerPhone}`}
              </p>
            </div>
            {booking.status === BookingStatus.CONFIRMED && (
              <>
                <PrintTicketsButton bookingId={booking.id} />
                <RefundRequestForm bookingCode={booking.code} />
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
