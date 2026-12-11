import {
  CATALOG_LIMITS,
  type Movie,
  MovieStatus,
  type PublicCinema,
  type ShowtimeListItem,
} from '@ticketify/shared';
import { useQueries } from '@tanstack/react-query';
import { CalendarDays, Clapperboard, type LucideIcon, MapPin } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { MovieFacts, PosterLink, TimeChips } from '@/components/catalog/movie-showtime-card';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { Select } from '@/components/ui/select';
import { useMovies } from '@/features/catalog/use-catalog';
import { groupByRoom } from '@/features/showtimes/group-by-room';
import { useCinemas } from '@/features/cinemas/cinemas-api';
import { useFavoriteCinemaId } from '@/features/cinemas/favorite-cinema';
import { listMovieShowtimes, showtimeKeys } from '@/features/showtimes/showtimes-api';
import { cinemaToday, dayChipLabel, longDayLabel, nextDays } from '@/lib/cinema-time';
import { usePageTitle } from '@/lib/page-title';

/** Days offered in the date filter, from today. */
const DAYS = 7;

/** One filter of the bar, a box of its own: "1. Ngày" and its icon over a native select. */
function Filter({
  id,
  step,
  label,
  icon: Icon,
  value,
  onChange,
  options,
}: {
  id: string;
  step: number;
  label: string;
  icon: LucideIcon;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="panel space-y-3 rounded-2xl p-4">
      <label
        htmlFor={id}
        className="flex items-center justify-between gap-2 text-lg font-medium text-cream"
      >
        {step}. {label}
        <Icon className="size-5 text-muted-foreground" aria-hidden />
      </label>
      <Select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 border-line/15 bg-surface-raised text-base font-medium md:text-base"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** Items in the order given, grouped by `key` in the order each key first shows up. */
function groupBy<T>(items: T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return [...groups];
}

/**
 * One movie of the day: poster and facts on the left; on the right a row per cinema, its name and
 * address beside the day's times, under a small label per room.
 */
function MovieDay({
  movie,
  date,
  showtimes,
  cinemas,
}: {
  movie: Movie;
  date: string;
  showtimes: ShowtimeListItem[];
  cinemas: Map<string, PublicCinema>;
}) {
  return (
    <article className="grid gap-6 py-8 lg:grid-cols-[334px_minmax(0,1fr)] lg:gap-10">
      {/* Wide screens: a 334×728 card, the poster 310×458 over the facts (11 px + 1 px border); phones: a small poster beside them. */}
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-4 self-start sm:grid-cols-[7.5rem_minmax(0,1fr)] lg:panel lg:min-h-[728px] lg:grid-cols-1 lg:content-start lg:gap-5 lg:rounded-3xl lg:p-[11px]">
        <PosterLink movie={movie} className="lg:rounded-md lg:[&>div]:aspect-[310/458]" />
        <div className="lg:px-2 lg:pb-3">
          <MovieFacts movie={movie} />
        </div>
      </div>
      <ul aria-label={`Suất chiếu ${movie.title}`} className="divide-y divide-line/10">
        {groupBy(showtimes, (s) => s.cinema.id).map(([cinemaId, list]) => (
          <li
            key={cinemaId}
            className="grid gap-4 py-6 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
          >
            <div className="min-w-0 space-y-1">
              <h4 className="text-xl font-semibold text-cream">{list[0]?.cinema.name}</h4>
              {cinemas.get(cinemaId) && (
                <p className="text-sm text-muted-foreground">{cinemas.get(cinemaId)?.address}</p>
              )}
            </div>
            <div className="space-y-4">
              {groupByRoom(list).map(([room, times]) => (
                <div key={room} className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">{times[0]?.room.name}</p>
                  <TimeChips room={room} date={date} showtimes={times} />
                </div>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </article>
  );
}

/**
 * "Lịch chiếu": every now-showing movie's showtimes on one day, filtered by day, movie and cinema
 * (all in the URL, so a filtered view can be shared).
 */
export function ShowtimesPage() {
  usePageTitle('Lịch chiếu');
  const today = cinemaToday();
  const [params, setParams] = useSearchParams();
  const days = nextDays(today, DAYS);
  const date = days.includes(params.get('date') ?? '') ? params.get('date')! : today;
  const movieFilter = params.get('movie') ?? '';
  const cinemas = useCinemas();
  const favoriteCinemaId = useFavoriteCinemaId();
  // No cinema in the URL: the favourite one. `all`, or an unknown (or no longer ACTIVE) one: every
  // cinema.
  const cinemaParam = params.get('cinema');
  const cinemaFilter =
    cinemaParam === null
      ? favoriteCinemaId
      : cinemas.data?.some((c) => c.id === cinemaParam)
        ? cinemaParam
        : '';

  const setFilter = (key: string, value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        // An empty cinema is a choice ("all"), not "nothing picked": it must beat the favourite.
        if (value) next.set(key, value);
        else if (key === 'cinema') next.set(key, 'all');
        else next.delete(key);
        return next;
      },
      { replace: true },
    );

  const movies = useMovies({
    status: MovieStatus.NOW_SHOWING,
    pageSize: CATALOG_LIMITS.pageSizeMax,
  });
  const shown = (movies.data?.items ?? []).filter((m) => !movieFilter || m.slug === movieFilter);
  // shortcut: one request per movie (the API lists showtimes per movie); add a
  // GET /showtimes?date= across movies if the list of films grows large.
  const dayQueries = useQueries({
    queries: shown.map((movie) => ({
      queryKey: showtimeKeys.movieDay(movie.id, date, cinemaFilter),
      queryFn: () => listMovieShowtimes(movie.id, date, cinemaFilter),
    })),
  });

  const rows = shown
    .map((movie, i) => ({
      movie,
      showtimes: dayQueries[i]?.data ?? [],
    }))
    .filter((row) => row.showtimes.length > 0);

  const cinemaById = new Map((cinemas.data ?? []).map((c) => [c.id, c]));

  const pending = movies.isPending || dayQueries.some((q) => q.isPending);
  const error = movies.error ?? dayQueries.find((q) => q.error)?.error;

  let body;
  if (error) {
    body = (
      <ErrorState
        error={error}
        onRetry={() => {
          void movies.refetch();
          dayQueries.forEach((q) => void q.refetch());
        }}
      />
    );
  } else if (pending && rows.length === 0) {
    body = (
      <div role="status" aria-label="Đang tải lịch chiếu" className="space-y-6 pt-10">
        {[0, 1].map((i) => (
          <div key={i} className="h-72 animate-pulse rounded-3xl bg-line/5" />
        ))}
      </div>
    );
  } else if (rows.length === 0) {
    body = (
      <div className="pt-10">
        <EmptyState title={`Không có suất chiếu vào ${longDayLabel(date)}`} />
      </div>
    );
  } else {
    body = (
      <div className="divide-y divide-line/10">
        {rows.map(({ movie, showtimes }) => (
          <MovieDay
            key={movie.id}
            movie={movie}
            date={date}
            showtimes={showtimes}
            cinemas={cinemaById}
          />
        ))}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-10 sm:px-6">
      <header className="space-y-2">
        <span aria-hidden className="mb-4 block h-1 w-10 rounded-full bg-peach" />
        <h1 className="text-3xl leading-[1.1] font-semibold tracking-[-0.02em] text-cream sm:text-4xl">
          Lịch chiếu
        </h1>
        <p className="text-base text-muted-foreground">
          Chọn ngày, phim và rạp; bấm vào giờ chiếu để chọn ghế
        </p>
      </header>

      <form
        role="search"
        aria-label="Lọc lịch chiếu"
        onSubmit={(e) => e.preventDefault()}
        className="grid gap-4 sm:grid-cols-3 lg:grid-cols-[1fr_2fr_1fr]"
      >
        <Filter
          id="loc-ngay"
          step={1}
          label="Ngày"
          icon={CalendarDays}
          value={date}
          onChange={(value) => setFilter('date', value === today ? '' : value)}
          options={days.map((day) => ({
            value: day,
            // No year: the seven days fit in the box, and the list never crosses more than a week.
            label:
              day === today ? `Hôm nay, ${dayChipLabel(day).day}` : longDayLabel(day).slice(0, -5),
          }))}
        />
        <Filter
          id="loc-phim"
          step={2}
          label="Phim"
          icon={Clapperboard}
          value={movieFilter}
          onChange={(value) => setFilter('movie', value)}
          options={[
            { value: '', label: 'Tất cả phim' },
            ...(movies.data?.items ?? []).map((m) => ({ value: m.slug, label: m.title })),
          ]}
        />
        <Filter
          id="loc-rap"
          step={3}
          label="Rạp"
          icon={MapPin}
          value={cinemaFilter}
          onChange={(value) => setFilter('cinema', value)}
          options={[
            { value: '', label: 'Tất cả rạp' },
            ...(cinemas.data ?? []).map((c) => ({ value: c.id, label: c.name })),
          ]}
        />
      </form>

      <section aria-label={`Suất chiếu ${longDayLabel(date)}`} className="border-t border-line/10">
        {body}
      </section>
    </div>
  );
}
