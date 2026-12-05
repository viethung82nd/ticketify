import { type AdminShowtime, type ShowtimeSeat, StaffErrorCode } from '@ticketify/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SeatLegend, SeatMap } from '@/features/seats/seat-map';
import { useSeatMap } from '@/features/seats/use-seat-map';
import {
  incidentKeys,
  openIncidents,
  resolveIncident,
  useRoomIncidents,
} from '@/features/staff/incidents-api';
import { apiErrorOf } from '@/lib/api-error';
import { cinemaTime } from '@/lib/cinema-time';

const ignore = () => {};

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
 * showtime or the whole room. Open incidents of the room are listed with a button to reopen.
 */
export function SeatIncidentPanel({ showtime }: { showtime: AdminShowtime }) {
  const queryClient = useQueryClient();
  const { query } = useSeatMap(showtime.id, ignore);
  const incidents = useRoomIncidents(showtime.room.id);
  const [selected, setSelected] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [wholeRoom, setWholeRoom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: incidentKeys.room(showtime.room.id) });
    void query.refetch();
  };
  const toggle = (seat: ShowtimeSeat) =>
    setSelected((current) =>
      current.includes(seat.id) ? current.filter((id) => id !== seat.id) : [...current, seat.id],
    );

  const block = async () => {
    setBusy(true);
    setError(null);
    try {
      await openIncidents({
        roomId: showtime.room.id,
        seatIds: selected,
        ...(wholeRoom ? {} : { showtimeId: showtime.id }),
        reason: reason.trim(),
      });
      setSelected([]);
      setReason('');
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

      <div className="space-y-3 rounded-xl border border-line/8 bg-surface p-4">
        <Input
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={500}
          placeholder="Lý do, ví dụ: tay vịn gãy"
          aria-label="Lý do khóa ghế"
          className="h-11"
        />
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
          disabled={busy || selected.length === 0 || reason.trim() === ''}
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
