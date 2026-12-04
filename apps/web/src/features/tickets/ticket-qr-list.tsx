import { type MyTicket, QrUnavailableReason } from '@ticketify/shared';
import { QrCode } from 'lucide-react';
import { useMyTickets } from './tickets-api';
import { cinemaTime } from '@/lib/cinema-time';

const REASON_LABELS: Record<QrUnavailableReason, string> = {
  [QrUnavailableReason.NOT_CONFIRMED]: 'Đơn chưa được xác nhận',
  [QrUnavailableReason.CHECKED_IN]: 'Đã soát vé',
  [QrUnavailableReason.VOID]: 'Vé đã bị hủy',
  [QrUnavailableReason.SHOWTIME_ENDED]: 'Suất chiếu đã kết thúc',
};

function TicketCard({ ticket }: { ticket: MyTicket }) {
  const reason = ticket.qrUnavailableReason;
  return (
    <li className="relative flex flex-col items-center gap-4 rounded-xl border border-white/8 bg-surface p-5 text-center">
      <p className="text-base font-medium text-cream">Ghế {ticket.seatLabel}</p>
      {/* Signature: each ticket is a stub, torn along a dashed line above its QR code. */}
      <div aria-hidden className="ticket-perforation w-full" />
      {ticket.qrImage ? (
        <img
          src={ticket.qrImage}
          alt={`Mã QR vé ghế ${ticket.seatLabel}`}
          width={180}
          height={180}
          className="rounded-lg bg-white p-1"
        />
      ) : (
        <div
          role="status"
          className="flex size-[180px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 text-sm text-muted-foreground"
        >
          <QrCode className="size-8 opacity-40" strokeWidth={1.5} aria-hidden />
          {reason ? REASON_LABELS[reason] : 'Không có mã QR'}
          {reason === QrUnavailableReason.CHECKED_IN && ticket.checkedInAt && (
            <span className="text-xs">lúc {cinemaTime(ticket.checkedInAt)}</span>
          )}
        </div>
      )}
      <p className="font-mono text-xs text-muted-foreground">{ticket.code}</p>
    </li>
  );
}

/**
 * The QR of every ticket of a confirmed booking (UC-C03), shown on the page so the customer
 * needs no PDF at the door. A scan elsewhere arrives over realtime and replaces the QR with
 * "Đã soát vé" at once.
 */
export function TicketQrList({ bookingId }: { bookingId: string }) {
  const { data, isPending, isError } = useMyTickets(bookingId);
  if (isPending) {
    return (
      <div
        role="status"
        aria-label="Đang tải vé"
        className="h-56 animate-pulse rounded-xl bg-white/5"
      />
    );
  }
  if (isError) {
    return (
      <p className="text-sm text-destructive">Không tải được mã QR. Bạn vẫn có thể tải vé PDF.</p>
    );
  }
  return (
    <section aria-label="Mã QR vào rạp" className="space-y-3">
      <h2 className="text-lg font-medium text-cream">Mã QR vào rạp</h2>
      <p className="text-sm text-muted-foreground">
        Đưa mã cho nhân viên soát vé. Mỗi mã dùng được một lần.
      </p>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {data.tickets.map((ticket) => (
          <TicketCard key={ticket.code} ticket={ticket} />
        ))}
      </ul>
    </section>
  );
}
