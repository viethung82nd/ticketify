/* eslint-disable react-refresh/only-export-components -- the block helpers belong with the grid that draws them */
import { BULK_SCHEDULE_LIMITS, type OccupancyItem, ShowtimeAudio } from '@ticketify/shared';
import { AlertTriangle, Lock, Play } from 'lucide-react';
import { cinemaIso, cinemaTime } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

export const AUDIO_LABELS: Record<ShowtimeAudio, string> = {
  [ShowtimeAudio.SUBTITLED]: 'Phụ đề',
  [ShowtimeAudio.DUBBED]: 'Lồng tiếng',
  [ShowtimeAudio.ORIGINAL]: 'Nguyên bản',
};

/** One showtime on the grid: an existing one, or one of the bulk preview (`planned`). */
export interface Block {
  key: string;
  roomId: string;
  movieId: string;
  title: string;
  audio: ShowtimeAudio;
  /** Printed on the ticket: the ads start. */
  startsAt: string;
  filmStartsAt: string;
  filmEndsAt: string;
  /** Room ready again (after cleaning). */
  endsAt: string;
  sold?: number;
  seats?: number;
  /** Someone holds or bought a seat: its time and audio can no longer change (UC-M01 5b). */
  booked?: boolean;
  planned?: boolean;
  /** A planned one the server marked with an error (overlap, past, …). */
  error?: boolean;
  cancelled?: boolean;
}

const MINUTE = 60_000;
const iso = (at: number) => new Date(at).toISOString();
const ms = (at: string) => new Date(at).getTime();

export function blockOf(show: OccupancyItem): Block {
  const filmStart = ms(show.filmStartsAt);
  const end = ms(show.endsAt);
  return {
    key: show.id,
    roomId: show.room.id,
    movieId: show.movie.id,
    title: show.movie.title,
    audio: show.audio,
    startsAt: show.startsAt,
    filmStartsAt: show.filmStartsAt,
    // An old showtime's stored end has no ads in it: the film is cut at the end, never past it.
    filmEndsAt: iso(Math.min(filmStart + show.movie.duration * MINUTE, end)),
    endsAt: show.endsAt,
    sold: show.soldCount,
    seats: show.seatCount,
    booked: show.soldCount + show.heldCount > 0,
    cancelled: show.status === 'CANCELLED',
  };
}

/**
 * Showtimes in another room of the cinema starting less than `staggerMinutes` apart (warning only:
 * the counter and the door get two crowds at once).
 */
export function tooCloseOf(blocks: Block[]): Map<string, Block[]> {
  const live = blocks.filter((b) => !b.cancelled);
  const limit = BULK_SCHEDULE_LIMITS.staggerMinutes * MINUTE;
  const result = new Map<string, Block[]>();
  for (const a of live) {
    const near = live.filter(
      (b) => b.roomId !== a.roomId && Math.abs(ms(a.startsAt) - ms(b.startsAt)) < limit,
    );
    if (near.length) result.set(a.key, near);
  }
  return result;
}

export type Phase = 'past' | 'running' | null;
export const phaseOf = (b: Block, now: number): Phase =>
  b.planned ? null : ms(b.endsAt) <= now ? 'past' : ms(b.startsAt) <= now ? 'running' : null;

/** Three fill levels in three clearly different fills; the counts are always written too. */
type Fill = 'none' | 'selling' | 'full';
const fillOf = (b: Block): Fill => {
  const rate = b.seats ? (b.sold ?? 0) / b.seats : 0;
  return rate > 0.8 ? 'full' : rate > 0 ? 'selling' : 'none';
};
const FILL: Record<Fill, { bg: string; border: string; label: string }> = {
  none: { bg: 'bg-line/10', border: 'border-line/35', label: 'Chưa bán vé' },
  selling: { bg: 'bg-brand/25', border: 'border-brand/55', label: 'Đang bán' },
  full: { bg: 'bg-brand/50', border: 'border-brand', label: 'Gần đầy (trên 80%)' },
};
export const pctOf = (b: Block) => (b.seats ? Math.round(((b.sold ?? 0) / b.seats) * 100) : 0);
export const soldText = (b: Block) => `${b.sold ?? 0}/${b.seats ?? 0} vé`;

const HATCH = {
  backgroundImage:
    'repeating-linear-gradient(135deg, transparent 0 4px, color-mix(in srgb, var(--line) 22%, transparent) 4px 7px)',
};

/** Grid from 08:00 to 24:00, stretched to fit a showtime outside it. */
const DAY_START = 8 * 60;
const DAY_END = 24 * 60;
/** One line of block text (12 px, tight leading) and the block's padding. */
const LINE_PX = 15;
const PAD_PX = 8;

/** Minutes (from the cinema day's midnight) the grid spans. */
export function rangeOf(date: string, blocks: Block[]) {
  const midnight = ms(cinemaIso(date, '00:00') ?? '1970-01-01T00:00:00Z');
  const min = (at: string) => (ms(at) - midnight) / MINUTE;
  const live = blocks.filter((b) => !b.cancelled);
  const from = Math.min(DAY_START, ...live.map((b) => Math.floor(min(b.startsAt) / 60) * 60));
  const to = Math.max(DAY_END, ...live.map((b) => Math.ceil(min(b.endsAt) / 60) * 60));
  return { from, to, min, midnight };
}

interface Room {
  id: string;
  name: string;
  seats?: number;
}

interface ViewProps {
  rooms: Room[];
  blocks: Block[];
  close: Map<string, Block[]>;
  selected: string | null;
  /** Keys a hint points at: the others fade out. */
  highlight: Set<string> | null;
  now: number;
  onSelect: (block: Block) => void;
}

/** Sold / seats of a room over the day, in percent. */
function roomFill(blocks: Block[], roomId: string) {
  const own = blocks.filter((b) => b.roomId === roomId && !b.planned && !b.cancelled);
  const seats = own.reduce((n, b) => n + (b.seats ?? 0), 0);
  const sold = own.reduce((n, b) => n + (b.sold ?? 0), 0);
  return seats ? Math.round((sold / seats) * 100) : null;
}

const statusWords = (b: Block, phase: Phase, near: boolean) =>
  [
    b.booked && 'có khách đặt, không sửa giờ được',
    phase === 'running' && 'đang chiếu',
    phase === 'past' && 'đã chiếu xong',
    near && 'bắt đầu quá gần phòng khác',
    b.error && 'có lỗi',
  ]
    .filter(Boolean)
    .join(', ');

/** Rooms as columns, time running down; each showtime is ads, film and cleaning stacked. */
export function ScheduleGrid({
  date,
  pxPerMin,
  stickyTop = 0,
  rooms,
  blocks,
  close,
  selected,
  highlight,
  now,
  onSelect,
}: ViewProps & { date: string; pxPerMin: number; stickyTop?: number }) {
  const { from, to, min, midnight } = rangeOf(date, blocks);
  const hours = Array.from({ length: (to - from) / 60 + 1 }, (_, i) => from + i * 60);
  const columns = { gridTemplateColumns: `3rem repeat(${rooms.length}, minmax(0, 1fr))` };
  const live = blocks.filter((b) => !b.cancelled);
  const nowMin = (now - midnight) / MINUTE;

  return (
    <div className="rounded-2xl border border-line/10 bg-surface shadow-card">
      <div
        className="sticky z-[35] grid rounded-t-2xl border-b border-line/15 bg-surface"
        style={{ ...columns, top: stickyTop }}
      >
        <span />
        {rooms.map((room) => {
          const fill = roomFill(blocks, room.id);
          return (
            <div key={room.id} className="min-w-0 border-l border-line/10 px-2 py-2 text-center">
              <p className="truncate text-sm font-semibold text-cream" title={room.name}>
                {room.name}
              </p>
              <p className="truncate text-xs text-muted-foreground tabular-nums">
                {room.seats !== undefined && `${room.seats} ghế`}
                {fill !== null && ` · lấp đầy ${fill}%`}
              </p>
            </div>
          );
        })}
      </div>
      <div className="relative grid" style={{ ...columns, height: (to - from) * pxPerMin }}>
        <div className="relative">
          {hours.map((h) => (
            <span
              key={h}
              className="absolute right-2 text-xs text-muted-foreground tabular-nums"
              style={{
                top: (h - from) * pxPerMin,
                translate: h === from ? '0 2px' : h === to ? '0 -100%' : '0 -50%',
              }}
            >
              {String(Math.floor(h / 60) % 24).padStart(2, '0')}:00
            </span>
          ))}
        </div>
        {hours.map((h) => (
          <div
            key={h}
            aria-hidden
            className="pointer-events-none absolute right-0 left-12 border-t border-line/8"
            style={{ top: (h - from) * pxPerMin }}
          />
        ))}
        {nowMin > from && nowMin < to && (
          <div
            aria-hidden
            data-testid="now-line"
            className="pointer-events-none absolute right-0 left-10 z-20 border-t-2 border-destructive"
            style={{ top: (nowMin - from) * pxPerMin }}
          >
            <span className="absolute -top-[5px] -left-1 size-2 rounded-full bg-destructive" />
          </div>
        )}
        {rooms.map((room, col) => (
          <div key={room.id} className="relative border-l border-line/10">
            {live
              .filter((b) => b.roomId === room.id)
              .map((b) => {
                const start = min(b.startsAt);
                const height = (min(b.endsAt) - start) * pxPerMin;
                const near = close.get(b.key);
                const phase = phaseOf(b, now);
                const fill = FILL[fillOf(b)];
                const tipId = `tip-${b.key}`;
                const faded = phase === 'past' || (highlight && !highlight.has(b.key));
                // Text lines the block holds: time, then the title (two lines when there is room),
                // the counts, and the "booked" label. Whatever does not fit is left out, never cut.
                const lines = Math.floor((height - PAD_PX) / LINE_PX);
                const titleLines = lines >= 5 ? 2 : 1;
                const showCount = lines >= 3;
                const showBooked = b.booked && lines >= 2 + titleLines + 1;
                const status = statusWords(b, phase, Boolean(near));
                return (
                  <div
                    key={b.key}
                    className={cn(
                      'group absolute focus-within:z-30 hover:z-30',
                      // A planned one sits on the right so an overlapped existing one stays readable.
                      b.planned ? 'right-1 left-[35%] z-10' : 'inset-x-1',
                    )}
                    style={{ top: (start - from) * pxPerMin, height }}
                  >
                    <button
                      type="button"
                      onClick={() => onSelect(b)}
                      aria-describedby={tipId}
                      aria-label={`${b.planned ? 'Dự kiến: ' : ''}${b.title}, ${cinemaTime(b.startsAt)}–${cinemaTime(b.endsAt)}, ${room.name}${b.seats !== undefined ? `, ${soldText(b)}` : ''}${status ? `, ${status}` : ''}`}
                      aria-pressed={selected === b.key}
                      className={cn(
                        'relative flex size-full flex-col overflow-hidden rounded-md border text-left transition-shadow hover:shadow-md hover:ring-2 hover:ring-line/35 focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none',
                        b.planned ? 'border-dashed border-line/50 bg-surface' : fill.border,
                        b.booked && 'border-l-4 border-l-success',
                        b.error && 'border-destructive',
                        !b.error && near && 'border-2 border-amber-400',
                        selected === b.key && 'ring-2 ring-cream',
                        highlight?.has(b.key) && 'ring-3 ring-amber-400',
                      )}
                    >
                      {/* Background only: grey ads on top, the film, hatched cleaning at the end. */}
                      <span
                        aria-hidden
                        className={cn('shrink-0 bg-line/25', faded && 'opacity-35')}
                        style={{ height: (min(b.filmStartsAt) - start) * pxPerMin }}
                      />
                      <span
                        aria-hidden
                        className={cn(
                          'shrink-0',
                          b.planned ? 'bg-surface' : fill.bg,
                          faded && 'opacity-35',
                        )}
                        style={{ height: (min(b.filmEndsAt) - min(b.filmStartsAt)) * pxPerMin }}
                      />
                      <span
                        aria-hidden
                        className={cn(
                          'grow',
                          b.planned ? 'bg-surface' : fill.bg,
                          faded && 'opacity-35',
                        )}
                        style={HATCH}
                      />
                      <span className="absolute inset-0 flex flex-col px-1.5 py-1 text-xs leading-[15px] text-cream">
                        <span className="flex items-center gap-1 font-semibold tabular-nums">
                          <span className="truncate">
                            {cinemaTime(b.startsAt)}–{cinemaTime(b.endsAt)}
                          </span>
                          {b.booked && !showBooked && (
                            <Lock aria-hidden className="size-3 shrink-0" />
                          )}
                          {phase === 'running' && (
                            <Play aria-hidden className="size-3 shrink-0 fill-current" />
                          )}
                          {(near || b.error) && (
                            <AlertTriangle
                              aria-hidden
                              className={cn(
                                'size-3 shrink-0',
                                b.error ? 'text-destructive' : 'text-amber-600 dark:text-amber-300',
                              )}
                            />
                          )}
                        </span>
                        <span
                          className={cn(
                            'font-medium break-words',
                            titleLines === 2 ? 'line-clamp-2' : 'truncate',
                          )}
                        >
                          {b.title}
                        </span>
                        {showCount &&
                          (b.planned ? (
                            <span className="truncate">Dự kiến · {AUDIO_LABELS[b.audio]}</span>
                          ) : (
                            <span className="truncate tabular-nums">{soldText(b)}</span>
                          ))}
                        {showBooked && (
                          <span className="flex items-center gap-1 font-medium">
                            <Lock aria-hidden className="size-3 shrink-0" />
                            Có khách đặt
                          </span>
                        )}
                      </span>
                    </button>
                    <div
                      id={tipId}
                      role="tooltip"
                      className={cn(
                        'pointer-events-none absolute top-0 z-40 hidden w-56 rounded-lg border border-line/15 bg-surface-raised p-2.5 text-xs text-cream shadow-xl group-hover:block group-has-[:focus-visible]:block',
                        col < rooms.length / 2 ? 'left-full ml-2' : 'right-full mr-2',
                      )}
                    >
                      <p className="mb-1 font-semibold">{b.title}</p>
                      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 tabular-nums">
                        <dt>Quảng cáo (giờ in vé)</dt>
                        <dd>{cinemaTime(b.startsAt)}</dd>
                        <dt>Phim chính</dt>
                        <dd>{cinemaTime(b.filmStartsAt)}</dd>
                        <dt>Kết thúc phim</dt>
                        <dd>{cinemaTime(b.filmEndsAt)}</dd>
                        <dt>Phòng sẵn sàng</dt>
                        <dd>{cinemaTime(b.endsAt)}</dd>
                        {b.seats !== undefined && (
                          <>
                            <dt>Vé đã bán</dt>
                            <dd>{soldText(b)}</dd>
                          </>
                        )}
                      </dl>
                      {b.booked && <p className="mt-1">Có khách đặt: không sửa giờ được.</p>}
                    </div>
                  </div>
                );
              })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The key, for the "Chú thích" popover. */
export function Legend() {
  const swatch = 'inline-block h-4 w-6 shrink-0 rounded-sm border';
  const item = 'flex items-center gap-2';
  return (
    <ul aria-label="Chú thích" className="space-y-2">
      {(['none', 'selling', 'full'] as const).map((fill) => (
        <li key={fill} className={item}>
          <i className={cn(swatch, FILL[fill].bg, FILL[fill].border)} />
          {FILL[fill].label}
        </li>
      ))}
      <li className={item}>
        <i className={cn(swatch, 'border-line/35 bg-line/25')} />
        Quảng cáo, trailer (đầu khối)
      </li>
      <li className={item}>
        <i className={cn(swatch, 'border-line/35 bg-line/10')} style={HATCH} />
        Dọn phòng (cuối khối)
      </li>
      <li className={item}>
        <i className={cn(swatch, 'border-line/35 border-l-4 border-l-success bg-line/10')} />
        Có khách đặt: không sửa giờ được
      </li>
      <li className={item}>
        <i className={cn(swatch, 'border-2 border-amber-400 bg-line/10')} />
        Bắt đầu cách phòng khác dưới {BULK_SCHEDULE_LIMITS.staggerMinutes} phút
      </li>
      <li className={item}>
        <i className={cn(swatch, 'border-dashed border-line/50 bg-surface')} />
        Suất dự kiến (xem trước, chưa lưu)
      </li>
    </ul>
  );
}

/** The same day read as a list, one section per room, with the free time between showtimes. */
export function ScheduleList({
  rooms,
  blocks,
  close,
  selected,
  highlight,
  now,
  onSelect,
}: ViewProps) {
  return (
    <div className="space-y-3">
      {rooms.map((room) => {
        const own = blocks
          .filter((b) => b.roomId === room.id)
          .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
        const fill = roomFill(blocks, room.id);
        let lastEnd: string | null = null;
        return (
          <section
            key={room.id}
            className="rounded-2xl border border-line/10 bg-surface p-3 shadow-card"
          >
            <h3 className="mb-2 flex items-baseline justify-between gap-2 text-sm font-semibold text-cream">
              {room.name}
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {room.seats !== undefined && `${room.seats} ghế`}
                {fill !== null && ` · lấp đầy ${fill}%`}
              </span>
            </h3>
            {own.length === 0 && <p className="text-sm text-muted-foreground">Không có suất.</p>}
            <ul className="space-y-1">
              {own.flatMap((b) => {
                const near = close.get(b.key);
                const phase = phaseOf(b, now);
                const gap =
                  !b.cancelled && lastEnd ? Math.round((ms(b.startsAt) - ms(lastEnd)) / MINUTE) : 0;
                if (!b.cancelled) lastEnd = b.endsAt;
                const faded = phase === 'past' || (highlight && !highlight.has(b.key));
                const fillStyle = FILL[fillOf(b)];
                const row = (
                  <li key={b.key}>
                    <button
                      type="button"
                      onClick={() => onSelect(b)}
                      aria-pressed={selected === b.key}
                      disabled={b.cancelled}
                      className={cn(
                        'grid min-h-11 w-full grid-cols-[5.75rem_minmax(0,1fr)_auto] items-center gap-2 rounded-lg border px-2 py-2 text-left text-sm hover:ring-2 hover:ring-line/35 focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-70',
                        b.planned
                          ? 'border-dashed border-line/50 bg-surface'
                          : cn(fillStyle.bg, fillStyle.border),
                        b.booked && 'border-l-4 border-l-success',
                        !b.error && near && 'border-amber-400',
                        b.error && 'border-destructive',
                        selected === b.key && 'ring-2 ring-cream',
                        highlight?.has(b.key) && 'ring-3 ring-amber-400',
                        faded && 'opacity-80',
                      )}
                    >
                      <span className="text-cream tabular-nums">
                        {cinemaTime(b.startsAt)}–{cinemaTime(b.endsAt)}
                      </span>
                      <span className="min-w-0">
                        <span className="block font-medium break-words text-cream">{b.title}</span>
                        <span className="block text-xs text-cream">
                          {AUDIO_LABELS[b.audio]} · phim {cinemaTime(b.filmStartsAt)}
                          {b.planned && ' · dự kiến'}
                          {b.cancelled && ' · đã hủy'}
                          {phase === 'running' && ' · đang chiếu'}
                          {phase === 'past' && ' · đã chiếu'}
                          {b.booked && ' · có khách đặt'}
                          {near && ' · sát giờ phòng khác'}
                          {b.error && ' · có lỗi'}
                        </span>
                      </span>
                      {b.seats !== undefined ? (
                        <span className="text-right text-xs text-cream tabular-nums">
                          {b.sold}/{b.seats}
                        </span>
                      ) : (
                        <span />
                      )}
                    </button>
                  </li>
                );
                return gap > 0
                  ? [
                      <li key={`gap-${b.key}`} className="px-2 py-1 text-xs text-muted-foreground">
                        Trống {gap} phút
                      </li>,
                      row,
                    ]
                  : [row];
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
