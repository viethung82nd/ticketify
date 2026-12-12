import { goodSeatTier, ShowtimeAudio, type StaffShowtime } from '@ticketify/shared';
import { useState } from 'react';
import { formatDuration } from '@/features/catalog/movie-labels';
import { ROOM_FORMAT_LABELS } from '@/features/rooms/room-format';
import { useStaffScope, useStaffShowtimes } from '@/features/staff/staff-api';
import { cinemaTime, dayChipLabel, nextDays } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

/** Days the counter sells ahead: today and the next two. */
const DAYS = 3;

const AUDIO_LABELS: Record<ShowtimeAudio, string> = {
  [ShowtimeAudio.SUBTITLED]: 'Phụ đề',
  [ShowtimeAudio.DUBBED]: 'Lồng tiếng',
  [ShowtimeAudio.ORIGINAL]: 'Nguyên bản',
};

interface Props {
  today: string;
  date: string;
  onDate: (date: string) => void;
  onSelect: (showtime: StaffShowtime) => void;
}

/** Upcoming first by start; the same film at the same time in two rooms: more good seats first. */
const byStart = (a: StaffShowtime, b: StaffShowtime) =>
  a.startsAt.localeCompare(b.startsAt) ||
  a.movie.title.localeCompare(b.movie.title, 'vi') ||
  b.goodSeatsLeft - a.goodSeatsLeft;

/** When the film itself ends (`endsAt` also counts the cleaning). */
const filmEnd = (showtime: StaffShowtime) =>
  cinemaTime(
    new Date(Date.parse(showtime.startsAt) + showtime.movie.duration * 60_000).toISOString(),
  );

function ShowtimeRow({
  showtime,
  best,
  running,
  onSelect,
}: {
  showtime: StaffShowtime;
  /** Another room plays the same film at the same time and this one has more good seats. */
  best: boolean;
  running?: boolean;
  onSelect?: (showtime: StaffShowtime) => void;
}) {
  const free = showtime.seatsLeft;
  const few = goodSeatTier(showtime.goodSeatsLeft, showtime.goodSeatCount) === 'FEW';
  return (
    <button
      type="button"
      disabled={!onSelect || free <= 0}
      onClick={() => onSelect?.(showtime)}
      className={cn(
        'grid min-h-16 w-full grid-cols-[5rem_1fr_auto] items-center gap-4 rounded-xl border px-4 py-3 text-left',
        'border-line/10 bg-surface hover:bg-line/5 disabled:cursor-not-allowed disabled:opacity-50',
      )}
    >
      <span className="text-2xl font-semibold text-cream tabular-nums">
        {cinemaTime(showtime.startsAt)}
      </span>
      <span className="min-w-0 space-y-0.5">
        <span className="block truncate text-lg font-semibold text-cream">
          {showtime.movie.title}
        </span>
        <span className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span className="font-semibold text-cream">{showtime.room.name}</span>
          <span aria-hidden>·</span>
          <span>{formatDuration(showtime.movie.duration)}</span>
          <span className="rounded border border-line/20 px-1 text-xs font-medium text-cream">
            {showtime.movie.ageRating}
          </span>
          <span>
            {ROOM_FORMAT_LABELS[showtime.room.format]} {AUDIO_LABELS[showtime.audio]}
          </span>
          <span aria-hidden>·</span>
          <span>kết thúc {filmEnd(showtime)}</span>
          {!running && free > 0 && best && (
            <span className="rounded-md bg-brand/15 px-1.5 text-xs font-medium text-brand">
              Nhiều ghế đẹp
            </span>
          )}
          {!running && free > 0 && few && (
            <span className="text-xs text-amber-300">Còn ít ghế giữa</span>
          )}
        </span>
      </span>
      <span className="text-right tabular-nums">
        {running ? (
          <span className="text-sm text-muted-foreground">Đang chiếu — không bán</span>
        ) : free <= 0 ? (
          <span className="text-sm text-muted-foreground">Hết ghế</span>
        ) : (
          <span className="text-lg font-medium text-cream">còn {free}</span>
        )}
      </span>
    </button>
  );
}

const chip = (active: boolean) =>
  cn(
    'h-11 rounded-lg px-3 text-sm',
    active ? 'bg-brand font-medium text-brand-foreground' : 'text-cream hover:bg-line/5',
  );

/** Rooms only narrow the list: a quieter "selected" than the day, so the two never read as one row. */
const roomChip = (active: boolean) =>
  cn(
    'h-11 rounded-lg px-3 text-sm',
    active ? 'bg-surface font-medium text-brand shadow-card' : 'text-cream hover:bg-line/5',
  );

/**
 * The day's showtimes in every room of the staff's cinema, one row each (film, time, room, seats
 * left), by start time. Rooms only narrow the list; the customer chooses the room, the system never
 * does. Upcoming first; running ones cannot be sold; past ones fold into one line.
 */
export function PosShowtimePicker({ today, date, onDate, onSelect }: Props) {
  const { data, isPending, isError } = useStaffShowtimes(date);
  const scope = useStaffScope();
  const [roomId, setRoomId] = useState<string | null>(null);
  // When the list was opened: a start that passes meanwhile is refused by the hold anyway.
  const [now] = useState(Date.now);
  const rooms = scope.data?.rooms ?? [];
  const shown = (data ?? []).filter((s) => roomId === null || s.room.id === roomId).sort(byStart);
  const upcoming = shown.filter((s) => Date.parse(s.startsAt) > now);
  const running = shown.filter((s) => Date.parse(s.startsAt) <= now && Date.parse(s.endsAt) > now);
  const past = shown.filter((s) => Date.parse(s.endsAt) <= now);
  // Same film, same start: sorted most good seats first, so the first of a slot is the one to offer.
  const slot = (s: StaffShowtime) => `${s.movie.id}@${s.startsAt}`;
  const slots = new Map<string, StaffShowtime[]>();
  for (const s of upcoming) slots.set(slot(s), [...(slots.get(slot(s)) ?? []), s]);
  const isBest = (s: StaffShowtime) => {
    const [first, second] = slots.get(slot(s)) ?? [];
    return first === s && second !== undefined && s.goodSeatsLeft > second.goodSeatsLeft;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">Ngày</span>
          <div
            role="group"
            aria-label="Ngày chiếu"
            className="flex gap-1 rounded-xl border border-line/10 bg-sunken p-1"
          >
            {nextDays(today, DAYS).map((day) => {
              const { weekday, day: label } = dayChipLabel(day);
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={day === date}
                  onClick={() => onDate(day)}
                  className={cn(chip(day === date), 'flex min-w-20 flex-col justify-center')}
                >
                  <span className="font-medium">{day === today ? 'Hôm nay' : weekday}</span>
                  <span className="text-xs opacity-80">{label}</span>
                </button>
              );
            })}
          </div>
        </div>
        {rooms.length > 1 && (
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Phòng</span>
            <div
              role="group"
              aria-label="Lọc theo phòng"
              className="flex flex-wrap gap-1 rounded-xl border border-line/10 bg-sunken p-1"
            >
              <button
                type="button"
                aria-pressed={roomId === null}
                onClick={() => setRoomId(null)}
                className={roomChip(roomId === null)}
              >
                Tất cả
              </button>
              {rooms.map((room) => (
                <button
                  key={room.id}
                  type="button"
                  aria-pressed={roomId === room.id}
                  onClick={() => setRoomId(room.id)}
                  className={roomChip(roomId === room.id)}
                >
                  {room.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {isPending && (
        <div
          role="status"
          aria-label="Đang tải suất chiếu"
          className="h-40 animate-pulse rounded-xl bg-line/5"
        />
      )}
      {isError && <p className="text-sm text-destructive">Không tải được suất chiếu.</p>}
      {data && upcoming.length === 0 && (
        <p className="text-sm text-muted-foreground">Không còn suất nào để bán trong ngày này.</p>
      )}

      <ul className="space-y-2" aria-label="Suất còn bán">
        {upcoming.map((showtime) => (
          <li key={showtime.id}>
            <ShowtimeRow showtime={showtime} best={isBest(showtime)} onSelect={onSelect} />
          </li>
        ))}
      </ul>

      {running.length > 0 && (
        <ul className="space-y-2" aria-label="Đang chiếu">
          {running.map((showtime) => (
            <li key={showtime.id}>
              <ShowtimeRow showtime={showtime} best={false} running />
            </li>
          ))}
        </ul>
      )}

      {past.length > 0 && (
        <details className="text-sm text-muted-foreground">
          <summary className="flex min-h-11 cursor-pointer items-center">
            {past.length} suất đã chiếu xong
          </summary>
          <p className="pt-1">
            {past
              .map((s) => `${cinemaTime(s.startsAt)} ${s.movie.title} (${s.room.name})`)
              .join(' · ')}
          </p>
        </details>
      )}
    </div>
  );
}
