import type { PublicCinema, ShowtimeListItem } from '@ticketify/shared';
import { ChevronDown, Clock, MapPin, MonitorPlay } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorState } from '@/components/catalog/query-states';
import { DateChips } from '@/components/schedule/date-chips';
import { Button } from '@/components/ui/button';
import { useCinemas } from '@/features/cinemas/cinemas-api';
import { useFavoriteCinemaId } from '@/features/cinemas/favorite-cinema';
import { useMovieShowtimeDates, useMovieShowtimes } from '@/features/showtimes/showtimes-api';
import { cinemaTime, cinemaToday, longDayLabel, nextDays } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

/** Days offered as chips, from today. Days further out are reached via "nearest day". */
const CHIP_DAYS = 7;

/** The scheduled day closest to `selected`, preferring a later one on a tie. */
function nearestDate(dates: string[], selected: string): string | undefined {
  const later = dates.find((date) => date > selected);
  const earlier = [...dates].reverse().find((date) => date < selected);
  if (!earlier) return later;
  if (!later) return earlier;
  const distance = (date: string) =>
    Math.abs(new Date(`${date}T00:00:00Z`).getTime() - new Date(`${selected}T00:00:00Z`).getTime());
  return distance(later) <= distance(earlier) ? later : earlier;
}

/** A `?date=` worth sending to the API; anything else falls back to today. */
const isIsoDate = (value: string | null): value is string =>
  value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value);

/**
 * One time as a pill. It opens the seat map under the schedule, on this page (`?showtime=`);
 * the one open is filled indigo, a sold-out one is struck through.
 */
function TimeChip({
  showtime,
  date,
  active,
}: {
  showtime: ShowtimeListItem;
  date: string;
  active: boolean;
}) {
  const time = cinemaTime(showtime.startsAt);
  const special = showtime.isSpecial ? 'suất đặc biệt, ' : '';
  const chip =
    'flex h-11 min-w-20 items-center justify-center rounded-full border px-4 text-sm tabular-nums transition-colors';
  if (showtime.availableSeats === 0) {
    return (
      <span className={cn(chip, 'border-line/8 text-muted-foreground line-through')}>
        {time}
        <span className="sr-only">, {special}hết chỗ</span>
      </span>
    );
  }
  return (
    <Link
      to={{ search: `?${new URLSearchParams({ date, showtime: showtime.id }).toString()}` }}
      replace
      preventScrollReset
      aria-current={active ? 'true' : undefined}
      aria-label={`${time}, ${showtime.cinema.name}, ${showtime.room.name}, ${special}còn ${showtime.availableSeats} ghế, chọn ghế`}
      className={cn(
        chip,
        'font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
        active
          ? 'border-brand bg-brand text-brand-foreground'
          : 'border-line/15 bg-surface-raised text-cream hover:border-brand hover:text-brand',
      )}
    >
      {time}
      {showtime.isSpecial && (
        <span aria-hidden className="ml-1.5 text-xs font-normal">
          · Đặc biệt
        </span>
      )}
    </Link>
  );
}

/**
 * A cinema of the list: its name and address, then the day's times in one row (by start), in a
 * block that folds. The room is not shown; the time's accessible name still says it, so two
 * equal times in different rooms stay apart for a screen reader.
 */
function CinemaShowtimes({
  cinema,
  showtimes,
  date,
  openShowtimeId,
}: {
  cinema: PublicCinema;
  showtimes: ShowtimeListItem[];
  date: string;
  openShowtimeId: string | null;
}) {
  return (
    <li className="panel rounded-3xl">
      <details open className="group/cinema">
        <summary className="flex cursor-pointer list-none items-start justify-between gap-4 rounded-3xl px-5 pt-5 pb-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:px-6 [&::-webkit-details-marker]:hidden">
          <div className="min-w-0">
            <h4 className="text-xl font-semibold text-brand">{cinema.name}</h4>
            <p className="mt-1 text-sm text-muted-foreground">{cinema.address}</p>
          </div>
          <ChevronDown
            className="mt-1 size-5 shrink-0 text-muted-foreground transition-transform group-open/cinema:rotate-180"
            aria-hidden
          />
        </summary>
        <div className="space-y-4 px-5 pb-5 sm:px-6">
          {showtimes.length === 0 ? (
            <p className="flex items-center gap-2 rounded-2xl border border-dashed border-line/15 px-4 py-3 text-sm text-muted-foreground">
              <MonitorPlay className="size-4 shrink-0" aria-hidden />
              Hiện chưa có lịch chiếu
            </p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {showtimes.map((showtime) => (
                <li key={showtime.id} data-showtime={showtime.id}>
                  <TimeChip
                    showtime={showtime}
                    date={date}
                    active={showtime.id === openShowtimeId}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </li>
  );
}

/**
 * "Lịch chiếu" on the movie page: day chips, then "Danh sách rạp" — every cinema of a city (the
 * favourite cinema's city at first, its cinema on top), each with that day's times by room. The
 * day and the chosen showtime live in the URL (`?date=&showtime=`), so the page can be shared
 * and the sign-in detour comes back to the same seat map.
 */
export function MovieSchedule({ movieId }: { movieId: string }) {
  const today = cinemaToday();
  const [params, setParams] = useSearchParams();
  const asked = params.get('date');
  const selected = isIsoDate(asked) ? asked : today;
  const openShowtimeId = params.get('showtime');
  const favoriteCinemaId = useFavoriteCinemaId();
  const [pickedCity, setPickedCity] = useState<string | null>(null);
  const cinemas = useCinemas();
  const showtimes = useMovieShowtimes(movieId, selected, '');
  const dates = useMovieShowtimeDates(movieId, '');

  const scheduled = new Set(dates.data?.dates ?? []);
  const chips = nextDays(today, CHIP_DAYS);
  if (!chips.includes(selected)) chips.push(selected);

  const selectDate = (date: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set('date', date);
        // Another day: the open seat map belongs to a showtime of the old one.
        next.delete('showtime');
        return next;
      },
      { replace: true, preventScrollReset: true },
    );

  const allCinemas = cinemas.data ?? [];
  const cities = [...new Set(allCinemas.map((cinema) => cinema.city))];
  const showing = new Set((showtimes.data ?? []).map((showtime) => showtime.cinema.id));
  const city =
    pickedCity ??
    allCinemas.find((cinema) => cinema.id === favoriteCinemaId)?.city ??
    allCinemas.find((cinema) => showing.has(cinema.id))?.city ??
    cities[0] ??
    '';
  const cityCinemas = allCinemas
    .filter((cinema) => cinema.city === city)
    .sort((a, b) => Number(b.id === favoriteCinemaId) - Number(a.id === favoriteCinemaId));

  /**
   * One short line for a screen reader when the day's list arrives, instead of a live region
   * around the whole list (which reads every card). Errors have their own alert.
   */
  const summary = showtimes.isSuccess
    ? showtimes.data.length === 0
      ? `Không có suất chiếu vào ${longDayLabel(selected)}.`
      : `${showtimes.data.length} suất chiếu ${longDayLabel(selected)}.`
    : '';

  let body;
  if (showtimes.isPending || cinemas.isPending) {
    body = (
      <div role="status" aria-label="Đang tải lịch chiếu" className="space-y-4">
        {[0, 1].map((i) => (
          <div key={i} className="h-40 animate-pulse rounded-3xl bg-line/5" />
        ))}
      </div>
    );
  } else if (showtimes.error) {
    body = <ErrorState error={showtimes.error} onRetry={() => void showtimes.refetch()} />;
  } else if (cinemas.error) {
    body = <ErrorState error={cinemas.error} onRetry={() => void cinemas.refetch()} />;
  } else {
    const nearest =
      showtimes.data.length === 0 ? nearestDate(dates.data?.dates ?? [], selected) : undefined;
    body = (
      <div className="space-y-4">
        {showtimes.data.length === 0 && (
          <div className="panel rounded-3xl px-6 py-5 text-center">
            <p className="font-medium text-cream">
              Không có suất chiếu vào {longDayLabel(selected)}.
            </p>
            {nearest ? (
              <p className="mt-1 text-sm text-muted-foreground">
                Ngày gần nhất có suất chiếu:{' '}
                <Button
                  variant="link"
                  className="h-auto p-0 text-sm font-semibold text-brand"
                  onClick={() => selectDate(nearest)}
                >
                  {longDayLabel(nearest)}
                </Button>
              </p>
            ) : (
              dates.isSuccess && (
                <p className="mt-1 text-sm text-muted-foreground">Phim chưa có lịch chiếu nào.</p>
              )
            )}
          </div>
        )}
        <ul aria-label={`Rạp ở ${city}, ${longDayLabel(selected)}`} className="space-y-4">
          {cityCinemas.map((cinema) => (
            <CinemaShowtimes
              key={cinema.id}
              cinema={cinema}
              date={selected}
              openShowtimeId={openShowtimeId}
              showtimes={showtimes.data.filter((showtime) => showtime.cinema.id === cinema.id)}
            />
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <DateChips
        label="Chọn ngày chiếu"
        dates={chips}
        selected={selected}
        today={today}
        withShowtimes={dates.isSuccess ? scheduled : undefined}
        onSelect={selectDate}
        large
        className="mx-auto w-fit max-w-full"
      />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h3 className="text-2xl font-semibold tracking-[-0.01em] text-cream sm:text-3xl">
          Danh sách rạp
        </h3>
        {cities.length > 0 && (
          <label className="flex h-11 items-center gap-2 rounded-full border border-brand/40 bg-surface-raised pr-2 pl-4 text-sm font-semibold text-brand focus-within:ring-3 focus-within:ring-ring/40">
            <MapPin className="size-4 shrink-0" aria-hidden />
            <span className="sr-only">Chọn thành phố</span>
            <select
              value={city}
              onChange={(event) => setPickedCity(event.target.value)}
              className="h-full cursor-pointer bg-transparent pr-1 outline-none"
            >
              {cities.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div aria-busy={showtimes.isFetching}>{body}</div>
      <p role="status" className="sr-only">
        {summary}
      </p>
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Clock className="size-3.5" aria-hidden />
        Giờ chiếu theo giờ Việt Nam (GMT+7). Chọn một giờ chiếu để chọn ghế ngay bên dưới; đăng nhập
        khi giữ ghế.
      </p>
    </div>
  );
}
