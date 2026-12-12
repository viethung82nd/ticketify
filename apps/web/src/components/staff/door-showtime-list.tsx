import type { AdminShowtime } from '@ticketify/shared';
import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  DOOR_BADGE_CLASSES,
  DOOR_STATUS_LABELS,
  type DoorStatus,
  doorStatus,
  doorsOpenAt,
} from '@/features/staff/door-status';
import { cinemaTime } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

const GROUPS: { status: DoorStatus; label: string }[] = [
  { status: 'open', label: 'Đang mở cửa' },
  { status: 'playing', label: 'Đang chiếu' },
  { status: 'soon', label: 'Sắp tới' },
];

const timeOf = (ms: number) => cinemaTime(new Date(ms).toISOString());

interface Props {
  showtimes: AdminShowtime[];
  now: number;
  selectedId: string | null;
  onSelect: (showtime: AdminShowtime) => void;
  /** Several rooms are listed: each row names its room. */
  showRoom: boolean;
}

function Row({
  showtime,
  status,
  selected,
  showRoom,
  onSelect,
}: {
  showtime: AdminShowtime;
  status: DoorStatus;
  selected: boolean;
  showRoom: boolean;
  onSelect: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  // The showtime being watched stays in view, even after the list reorders around it.
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected, status]);
  return (
    <button
      ref={ref}
      type="button"
      aria-current={selected ? 'true' : undefined}
      onClick={onSelect}
      className={cn(
        'flex min-h-16 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
        selected
          ? 'border-brand bg-brand-soft ring-1 ring-brand'
          : 'border-line/10 bg-surface hover:bg-line/4',
      )}
    >
      <span className="w-18 shrink-0 text-2xl font-semibold text-cream tabular-nums">
        {cinemaTime(showtime.startsAt)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-medium text-cream">
          {showtime.movie.title}
        </span>
        <span className="block text-sm text-muted-foreground tabular-nums">
          {showRoom && `${showtime.room.name} · `}Mở soát {timeOf(doorsOpenAt(showtime))} · Đã bán{' '}
          {showtime.soldCount}/{showtime.seatCount}
        </span>
        <span
          className={cn(
            'mt-1 inline-block rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap',
            DOOR_BADGE_CLASSES[status],
          )}
        >
          {DOOR_STATUS_LABELS[status]}
        </span>
      </span>
    </button>
  );
}

/**
 * Today's showtimes of the room on duty, grouped by where they stand at the door. Past ones fold
 * into one line, unless the one being watched is among them.
 */
export function DoorShowtimeList({ showtimes, now, selectedId, onSelect, showRoom }: Props) {
  const [pastOpen, setPastOpen] = useState(false);
  const sorted = [...showtimes].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const withStatus = sorted.map((showtime) => ({ showtime, status: doorStatus(showtime, now) }));
  const past = withStatus.filter((one) => one.status === 'ended');
  const pastShown = pastOpen || past.some((one) => one.showtime.id === selectedId);

  const rows = (list: typeof withStatus) => (
    <ul className="space-y-2">
      {list.map(({ showtime, status }) => (
        <li key={showtime.id}>
          <Row
            showtime={showtime}
            status={status}
            selected={showtime.id === selectedId}
            showRoom={showRoom}
            onSelect={() => onSelect(showtime)}
          />
        </li>
      ))}
    </ul>
  );

  return (
    <div className="space-y-5">
      {GROUPS.map(({ status, label }) => {
        const list = withStatus.filter((one) => one.status === status);
        if (list.length === 0) return null;
        return (
          <section key={status} aria-label={label} className="space-y-2">
            <h3 className="text-sm font-medium text-muted-foreground">
              {label} <span className="tabular-nums">· {list.length}</span>
            </h3>
            {rows(list)}
          </section>
        );
      })}
      {past.length > 0 && (
        <section aria-label="Đã qua" className="space-y-2">
          <button
            type="button"
            aria-expanded={pastShown}
            onClick={() => setPastOpen(!pastShown)}
            className="flex h-11 w-full items-center justify-between rounded-xl px-3 text-sm font-medium text-muted-foreground transition-colors outline-none hover:bg-line/4 focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <span>
              Đã qua <span className="tabular-nums">· {past.length} suất</span>
            </span>
            <ChevronDown
              className={cn('size-[18px] transition-transform', pastShown && 'rotate-180')}
              aria-hidden
            />
          </button>
          {pastShown && rows(past)}
        </section>
      )}
    </div>
  );
}
