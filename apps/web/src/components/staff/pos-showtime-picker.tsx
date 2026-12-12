import type { AdminShowtime } from '@ticketify/shared';
import { useState } from 'react';
import { useDutyRoom } from '@/features/staff/duty-room';
import { useStaffShowtimes } from '@/features/staff/staff-api';
import { cinemaTime, dayChipLabel, nextDays } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

/** Days the counter sells ahead: today and the next two. */
const DAYS = 3;

interface Props {
  today: string;
  date: string;
  onDate: (date: string) => void;
  selectedId: string | null;
  onSelect: (showtime: AdminShowtime) => void;
  /** The door still needs a showtime that has started; the counter does not sell it. */
  allowStarted?: boolean;
}

/** Seats still on sale: neither sold nor held (an expired hold counts until it is swept). */
const freeOf = (showtime: AdminShowtime) =>
  showtime.seatCount - showtime.soldCount - showtime.heldCount;

/**
 * Day chips and the day's showtimes in the staff's rooms, grouped by film, one button per start
 * time with the seats left. Past starts are shown but cannot be picked.
 */
export function PosShowtimePicker({
  today,
  date,
  onDate,
  selectedId,
  onSelect,
  allowStarted = false,
}: Props) {
  const { data, isPending, isError } = useStaffShowtimes(date);
  const dutyRoomId = useDutyRoom((state) => state.roomId);
  // A room picked in the topbar narrows the list, unless it is no longer among the staff's rooms.
  const shown = data?.some((showtime) => showtime.room.id === dutyRoomId)
    ? data.filter((showtime) => showtime.room.id === dutyRoomId)
    : data;
  // When the list was opened: a start that passes meanwhile is refused by the hold anyway.
  const [now] = useState(Date.now);
  const byMovie = new Map<string, AdminShowtime[]>();
  for (const showtime of shown ?? []) {
    byMovie.set(showtime.movie.title, [...(byMovie.get(showtime.movie.title) ?? []), showtime]);
  }

  return (
    <div className="space-y-4">
      <div role="group" aria-label="Ngày chiếu" className="flex gap-2">
        {nextDays(today, DAYS).map((day) => {
          const { weekday, day: label } = dayChipLabel(day);
          return (
            <button
              key={day}
              type="button"
              aria-pressed={day === date}
              onClick={() => onDate(day)}
              className={cn(
                'flex h-12 min-w-20 flex-col items-center justify-center rounded-xl border px-3 text-sm',
                day === date
                  ? 'border-brand bg-brand text-brand-foreground'
                  : 'border-line/10 text-cream hover:bg-line/5',
              )}
            >
              <span className="font-medium">{day === today ? 'Hôm nay' : weekday}</span>
              <span className="text-xs opacity-80">{label}</span>
            </button>
          );
        })}
      </div>

      {isPending && (
        <div
          role="status"
          aria-label="Đang tải suất chiếu"
          className="h-40 animate-pulse rounded-xl bg-line/5"
        />
      )}
      {isError && <p className="text-sm text-destructive">Không tải được suất chiếu.</p>}
      {shown?.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Không có suất chiếu nào trong các phòng bạn trực.
        </p>
      )}

      <ul className="space-y-3">
        {[...byMovie].map(([title, showtimes]) => (
          <li key={title} className="rounded-xl border border-line/8 bg-surface p-3">
            <h3 className="mb-2 font-medium text-cream">{title}</h3>
            <div className="flex flex-wrap gap-2">
              {showtimes.map((showtime) => {
                const started = !allowStarted && Date.parse(showtime.startsAt) <= now;
                const free = freeOf(showtime);
                const selected = showtime.id === selectedId;
                return (
                  <button
                    key={showtime.id}
                    type="button"
                    disabled={started}
                    aria-pressed={selected}
                    onClick={() => onSelect(showtime)}
                    className={cn(
                      'flex h-14 min-w-24 flex-col items-start justify-center rounded-lg border px-3 text-left disabled:opacity-40',
                      selected
                        ? 'border-brand bg-brand text-brand-foreground'
                        : 'border-line/10 hover:bg-line/5',
                    )}
                  >
                    <span className="text-base font-semibold tabular-nums">
                      {cinemaTime(showtime.startsAt)}
                    </span>
                    <span className={cn('text-xs', selected ? '' : 'text-muted-foreground')}>
                      {showtime.room.name} · {free === 0 ? 'Hết ghế' : `còn ${free}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
