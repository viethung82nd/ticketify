import {
  type AdminShowtime,
  PublicSeatStatus,
  type ShowtimeSeat,
  type ShowtimeTicket,
  StaffErrorCode,
} from '@ticketify/shared';
import { ArrowLeftRight, TriangleAlert } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast-store';
import { SeatLegend, SeatMap } from '@/features/seats/seat-map';
import { isSelectable } from '@/features/seats/seat-selection';
import { useSeatMap } from '@/features/seats/use-seat-map';
import {
  incidentKeys,
  openIncidents,
  resolveIncident,
  useRoomIncidents,
} from '@/features/staff/incidents-api';
import { apiErrorOf } from '@/lib/api-error';
import { cinemaTime } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

const ignore = () => {};

/** Quick reasons; "Khác" asks for the words. */
const REASONS = ['Bẩn / Ướt', 'Hỏng ghế', 'Khác'] as const;
type Reason = (typeof REASONS)[number];

/**
 * A seat someone has paid for cannot be blocked over them: the door tells the counter, which
 * moves the customer (the exchange flow). shortcut: copies the details for the counter instead
 * of a live staff-to-staff message; build one if the counter wants pushes.
 */
function BookedSeat({
  seat,
  ticket,
  showtime,
}: {
  seat: ShowtimeSeat;
  ticket: ShowtimeTicket | undefined;
  showtime: AdminShowtime;
}) {
  const held = seat.status === PublicSeatStatus.HELD;
  const report = async () => {
    const lines = [
      `Đổi ghế ${seat.label} (ghế hỏng)`,
      `${showtime.movie.title} · ${cinemaTime(showtime.startsAt)} · ${showtime.room.name}`,
      ticket ? `Đơn ${ticket.bookingCode}` : '',
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      toast({
        tone: 'success',
        title: 'Đã chép thông tin đổi ghế',
        description: 'Gửi cho quầy để đổi ghế cho khách.',
      });
    } catch {
      toast({ tone: 'warning', title: 'Không chép được', description: lines.join(' · ') });
    }
  };
  return (
    <div className="space-y-3 rounded-xl border border-amber-300/60 bg-amber-300/10 p-4">
      <p className="flex items-center gap-2 font-medium text-cream">
        <TriangleAlert className="size-5 text-amber-300" aria-hidden />
        Ghế {seat.label} {held ? 'đang được giữ cho một đơn chưa thanh toán' : 'đã có khách'}: không
        khóa đè được.
      </p>
      {ticket && (
        <p className="text-sm text-muted-foreground">
          Đơn <span className="font-mono text-cream">{ticket.bookingCode}</span> ·{' '}
          {ticket.status === 'CHECKED_IN' ? 'đã vào phòng' : 'chưa vào'}
        </p>
      )}
      {!held && (
        <Button variant="outline" className="h-11 w-full rounded-xl" onClick={() => void report()}>
          <ArrowLeftRight className="size-4" aria-hidden />
          Báo quầy đổi ghế
        </Button>
      )}
    </div>
  );
}

function errorText(error: unknown): string {
  const api = apiErrorOf(error);
  if (api?.code === StaffErrorCode.SEAT_NOT_BLOCKABLE) {
    const labels = (api.details as { seatLabels?: string[] } | undefined)?.seatLabels ?? [];
    return `Ghế ${labels.join(', ')} đang có khách giữ hoặc đã bán: chưa khóa ghế nào.`;
  }
  return 'Không khóa được ghế. Vui lòng thử lại.';
}

/**
 * Broken seats (UC-S06): pick free seats on the live map, give a reason, block them for this
 * showtime or the whole room. A seat with a customer is not blocked but reported to the counter.
 * Open incidents of the room are listed with a button to reopen.
 */
export function SeatIncidentPanel({
  showtime,
  tickets,
}: {
  showtime: AdminShowtime;
  tickets: ShowtimeTicket[];
}) {
  const queryClient = useQueryClient();
  const { query } = useSeatMap(showtime.id, ignore);
  const incidents = useRoomIncidents(showtime.room.id);
  const [selected, setSelected] = useState<string[]>([]);
  const [reason, setReason] = useState<Reason>(REASONS[0]);
  const [other, setOther] = useState('');
  const [booked, setBooked] = useState<ShowtimeSeat | null>(null);
  const text = reason === 'Khác' ? other.trim() : reason;
  const [wholeRoom, setWholeRoom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: incidentKeys.room(showtime.room.id) });
    void query.refetch();
  };
  const toggle = (seat: ShowtimeSeat) => {
    const taken = seat.status === PublicSeatStatus.SOLD || seat.status === PublicSeatStatus.HELD;
    setBooked(taken ? seat : null);
    // Under maintenance already, or taken: nothing to select.
    if (!isSelectable(seat) && !selected.includes(seat.id)) return;
    setSelected((current) =>
      current.includes(seat.id) ? current.filter((id) => id !== seat.id) : [...current, seat.id],
    );
  };

  const block = async () => {
    setBusy(true);
    setError(null);
    try {
      await openIncidents({
        roomId: showtime.room.id,
        seatIds: selected,
        ...(wholeRoom ? {} : { showtimeId: showtime.id }),
        reason: text,
      });
      setSelected([]);
      setOther('');
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const reopen = async (id: string) => {
    await resolveIncident(id).catch(() => setError('Không mở lại được ghế.'));
    refresh();
  };

  const map = query.data;
  return (
    <div className="space-y-4">
      {map ? (
        <div
          data-admin-theme="dark"
          className="space-y-3 rounded-xl border border-white/8 bg-surface p-4 text-foreground"
        >
          <SeatMap
            rows={map.showtime.room.rows}
            cols={map.showtime.room.cols}
            seats={map.seats}
            selected={selected}
            onToggle={toggle}
            label={`Chọn ghế hỏng, ${showtime.room.name}`}
          />
          <SeatLegend />
        </div>
      ) : (
        <div
          role="status"
          aria-label="Đang tải sơ đồ ghế"
          className="h-64 animate-pulse rounded-xl bg-line/5"
        />
      )}

      {booked && (
        <BookedSeat
          key={booked.id}
          seat={booked}
          ticket={tickets.find((ticket) => ticket.seatLabel === booked.label)}
          showtime={showtime}
        />
      )}

      <div className="space-y-3 rounded-xl border border-line/8 bg-surface p-4">
        <div role="radiogroup" aria-label="Lý do khóa ghế" className="flex flex-wrap gap-2">
          {REASONS.map((one) => (
            <button
              key={one}
              type="button"
              role="radio"
              aria-checked={reason === one}
              onClick={() => setReason(one)}
              className={cn(
                'h-10 rounded-xl border px-4 text-sm font-medium',
                reason === one
                  ? 'border-brand bg-brand text-brand-foreground'
                  : 'border-line/10 text-cream hover:bg-line/5',
              )}
            >
              {one}
            </button>
          ))}
        </div>
        {reason === 'Khác' && (
          <Input
            value={other}
            onChange={(event) => setOther(event.target.value)}
            maxLength={500}
            placeholder="Lý do, ví dụ: tay vịn gãy"
            aria-label="Lý do khác"
            className="h-11"
            autoFocus
          />
        )}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={wholeRoom}
            onChange={(event) => setWholeRoom(event.target.checked)}
            className="size-4 accent-[var(--brand)]"
          />
          Khóa cho cả phòng (mọi suất chưa kết thúc và suất tạo sau), không chỉ suất này
        </label>
        <Button
          variant="destructive"
          className="h-11 w-full rounded-xl"
          disabled={busy || selected.length === 0 || text === ''}
          onClick={() => void block()}
        >
          Khóa {selected.length > 0 ? `${selected.length} ghế` : 'ghế'}
        </Button>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      <section aria-label="Ghế đang khóa" className="space-y-2">
        <h3 className="text-sm font-medium text-cream">Ghế đang khóa ở {showtime.room.name}</h3>
        {incidents.data?.length === 0 && (
          <p className="text-sm text-muted-foreground">Không có ghế nào đang khóa.</p>
        )}
        <ul className="space-y-2">
          {incidents.data?.map((incident) => (
            <li
              key={incident.id}
              className="flex items-center gap-3 rounded-xl border border-line/8 bg-surface p-3 text-sm"
            >
              <span className="text-lg font-semibold text-cream">{incident.seatLabel}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-cream">{incident.reason}</p>
                <p className="text-muted-foreground">
                  {incident.showtimeStartsAt
                    ? `Suất ${cinemaTime(incident.showtimeStartsAt)} · ${incident.movieTitle}`
                    : 'Cả phòng'}{' '}
                  · {incident.openedByName}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => void reopen(incident.id)}>
                Mở lại
              </Button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
