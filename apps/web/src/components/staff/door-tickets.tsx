import { DOOR_SEARCH_LIMIT, type ShowtimeTicket } from '@ticketify/shared';
import { Search, ShieldCheck, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SEAT_TYPE_NAMES } from '@/features/seats/seat-selection';
import { useDoorTicketSearch } from '@/features/staff/staff-api';
import { cinemaTime } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

export interface DoorGroup {
  bookingCode: string;
  /** Tickets of the booking not in yet. */
  tickets: ShowtimeTicket[];
  /** Offered after one ticket of the booking was scanned, rather than for a typed booking code. */
  afterScan: boolean;
}

/**
 * A booking with several seats: every seat ticked, so one press lets the whole group in, or
 * untick the ones not here yet and let in whoever arrived first.
 */
export function GroupCheckIn({
  group,
  busy,
  onConfirm,
  onDismiss,
}: {
  group: DoorGroup;
  busy: boolean;
  onConfirm: (codes: string[]) => void;
  onDismiss: () => void;
}) {
  const [picked, setPicked] = useState(() => new Set(group.tickets.map((ticket) => ticket.code)));
  const flip = (code: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (!next.delete(code)) next.add(code);
      return next;
    });

  return (
    <section
      aria-label={`Đơn ${group.bookingCode}`}
      className="space-y-3 rounded-2xl border border-brand/40 bg-surface p-4"
    >
      <p className="flex items-center gap-2 font-medium text-cream">
        <Users className="size-5 text-brand" aria-hidden />
        {group.afterScan
          ? `Cùng đơn ${group.bookingCode} còn ${group.tickets.length} ghế chưa vào`
          : `Đơn ${group.bookingCode}: ${group.tickets.length} ghế chưa vào`}
      </p>
      <ul className="flex flex-wrap gap-2">
        {group.tickets.map((ticket) => (
          <li key={ticket.code}>
            <label
              className={cn(
                'flex h-12 cursor-pointer items-center gap-2 rounded-xl border px-3',
                picked.has(ticket.code) ? 'border-brand bg-brand/10' : 'border-line/10',
              )}
            >
              <input
                type="checkbox"
                checked={picked.has(ticket.code)}
                onChange={() => flip(ticket.code)}
                className="size-4 accent-[var(--brand)]"
              />
              <span className="text-lg font-semibold text-cream">{ticket.seatLabel}</span>
              <span className="text-xs text-muted-foreground">
                {SEAT_TYPE_NAMES[ticket.seatType]}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button
          className="h-11 flex-1 rounded-xl"
          disabled={busy || picked.size === 0}
          onClick={() => onConfirm(group.tickets.map((t) => t.code).filter((c) => picked.has(c)))}
        >
          Cho vào {picked.size} khách
        </Button>
        <Button variant="ghost" className="h-11 rounded-xl" onClick={onDismiss}>
          Bỏ qua
        </Button>
      </div>
    </section>
  );
}

/** Typing settles this long before the search goes out. */
const SEARCH_DELAY_MS = 250;

/**
 * Finding a customer whose QR is gone: by phone, booking code or seat, searched by the API, which
 * sends back only the matches with the name and phone masked. Every match reminds the staff to
 * check the name and the phone's last digits first.
 */
export function DoorTicketSearch({
  showtimeId,
  busy,
  locked,
  onCheckIn,
}: {
  showtimeId: string;
  busy: boolean;
  /** The showtime is not open: the search still finds the ticket, but nobody goes in. */
  locked: boolean;
  onCheckIn: (code: string) => void;
}) {
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const search = useDoorTicketSearch(showtimeId, query);
  const rows = search.data ?? [];

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-[18px] -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          placeholder="Khách mất QR: tìm SĐT, mã đơn hoặc số ghế"
          aria-label="Tìm vé theo số điện thoại, mã đơn hoặc số ghế"
          className="h-11 pl-10 text-base"
        />
      </div>

      {typed.trim() !== '' && (
        <div aria-live="polite">
          {typed.trim().length < 2 ? (
            <p className="py-2 text-base text-muted-foreground">Gõ ít nhất 2 ký tự</p>
          ) : search.isError ? (
            <p className="py-2 text-base text-destructive">
              Không tìm được: chỉ dùng chữ, số, khoảng trắng
            </p>
          ) : !search.data || query !== typed.trim() ? (
            <p className="py-2 text-base text-muted-foreground">Đang tìm…</p>
          ) : rows.length === 0 ? (
            <p className="py-2 text-base text-muted-foreground">
              Không có vé nào khớp trong suất này
            </p>
          ) : (
            <>
              <p className="mb-2 flex items-center gap-2 text-sm font-medium text-amber-300">
                <ShieldCheck className="size-4 shrink-0" aria-hidden />
                Hỏi tên khách và 3 số cuối điện thoại, khớp mới cho vào
              </p>
              <ul className="divide-y divide-line/8">
                {rows.map((ticket) => (
                  <li key={ticket.code} className="flex min-h-14 items-center gap-3 py-2">
                    <span className="w-14 text-xl font-semibold text-cream tabular-nums">
                      {ticket.seatLabel}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-base text-cream">
                        {ticket.customerName ?? 'Khách mua tại quầy'}
                        {ticket.customerPhone && (
                          <span className="text-muted-foreground"> · {ticket.customerPhone}</span>
                        )}
                      </p>
                      <p className="font-mono text-sm text-muted-foreground">
                        {SEAT_TYPE_NAMES[ticket.seatType]} · Đơn {ticket.bookingCode}
                      </p>
                    </div>
                    {ticket.status === 'CHECKED_IN' ? (
                      <span className="text-base text-success">
                        Đã vào {ticket.checkedInAt ? cinemaTime(ticket.checkedInAt) : ''}
                      </span>
                    ) : (
                      <Button
                        variant="outline"
                        className="h-11 rounded-xl"
                        disabled={busy || locked}
                        onClick={() => onCheckIn(ticket.code)}
                        aria-label={`Cho ghế ${ticket.seatLabel} vào`}
                      >
                        Cho vào
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {rows.length === DOOR_SEARCH_LIMIT && (
                <p className="pt-2 text-sm text-muted-foreground">
                  Chỉ hiện {DOOR_SEARCH_LIMIT} vé đầu, gõ thêm để thu hẹp
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
