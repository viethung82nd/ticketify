import { CATALOG_LIMITS, type Movie, MovieStatus, type ShowtimeListItem } from '@ticketify/shared';
import { useQueries } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { MovieFacts, PosterLink, TimeChips } from '@/components/catalog/movie-showtime-card';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { Select } from '@/components/ui/select';
import { useMovies } from '@/features/catalog/use-catalog';
import { groupByRoom } from '@/features/showtimes/group-by-room';
import { useCinemas } from '@/features/cinemas/cinemas-api';
import { useFavoriteCinemaId } from '@/features/cinemas/favorite-cinema';
import { roomLabel } from '@/features/showtimes/group-by-room';
import { listMovieShowtimes, showtimeKeys } from '@/features/showtimes/showtimes-api';
import { cinemaToday, longDayLabel, nextDays } from '@/lib/cinema-time';
import { usePageTitle } from '@/lib/page-title';

/** Days offered in the date filter, from today. */
const DAYS = 7;

/** One filter of the bar: a small red label over a native select. */
function Filter({
  id,
  step,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  step: number;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="space-y-2">
      <label
        htmlFor={id}
        className="block text-xs font-semibold tracking-[0.18em] text-brand uppercase"
      >
        {step}. {label}
      </label>
      <Select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-12 rounded-xl border-line/15 bg-background text-base font-medium md:text-base"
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

/** One movie of the day: poster and facts on the left, a row per room with its times. */
function MovieDay({
  movie,
  date,
  showtimes,
}: {
  movie: Movie;
  date: string;
  showtimes: ShowtimeListItem[];
}) {
  return (
    <article className="grid gap-6 rounded-3xl border-t-4 border-brand-vivid bg-surface p-5 shadow-card md:grid-cols-[15rem_minmax(0,1fr)] md:p-6">
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-4 md:grid-cols-1">
        <PosterLink movie={movie} />
        <MovieFacts movie={movie} />
      </div>
      <ul aria-label={`Suất chiếu ${movie.title}`} className="divide-y divide-line/10">
        {groupByRoom(showtimes).map(([room, list]) => (
          <li
            key={room}
            className="grid gap-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[9rem_minmax(0,1fr)]"
          >
            <p className="pt-2 font-serif text-lg font-semibold text-cream">{room}</p>
            <TimeChips room={room} date={date} showtimes={list} />
          </li>
        ))}
      </ul>
    </article>
  );
}

/**
 * "Lịch chiếu": every now-showing movie's showtimes on one day, filtered by day, movie, cinema
 * and room (all in the URL, so a filtered view can be shared).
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
  const roomFilter = params.get('room') ?? '';

  const setFilter = (key: string, value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        // An empty cinema is a choice ("all"), not "nothing picked": it must beat the favourite.
        if (value) next.set(key, value);
        else if (key === 'cinema') next.set(key, 'all');
        else next.delete(key);
        // A room may not show on another day or for another movie.
        if (key !== 'room') next.delete('room');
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
      showtimes: (dayQueries[i]?.data ?? []).filter(
        (s) => !roomFilter || roomLabel(s) === roomFilter,
      ),
    }))
    .filter((row) => row.showtimes.length > 0);
  const rooms = [...new Set(dayQueries.flatMap((q) => (q.data ?? []).map(roomLabel)))].sort(
    (a, b) => a.localeCompare(b, 'vi', { numeric: true }),
  );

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
      <div role="status" aria-label="Đang tải lịch chiếu" className="space-y-6">
        {[0, 1].map((i) => (
          <div key={i} className="h-72 animate-pulse rounded-3xl bg-line/5" />
        ))}
      </div>
    );
  } else if (rows.length === 0) {
    body = <EmptyState title={`Không có suất chiếu vào ${longDayLabel(date)}.`} />;
  } else {
    body = (
      <div className="space-y-6">
        {rows.map(({ movie, showtimes }) => (
          <MovieDay key={movie.id} movie={movie} date={date} showtimes={showtimes} />
        ))}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-10 sm:px-6">
      <header className="space-y-2">
        <span aria-hidden className="mb-4 block h-0.5 w-10 rounded-full bg-brand-vivid" />
        <h1 className="text-4xl leading-[1.05] font-semibold tracking-[-0.02em] text-cream sm:text-5xl">
          Lịch chiếu
        </h1>
        <p className="text-base text-muted-foreground">
          Chọn ngày, phim, rạp và phòng; bấm vào giờ chiếu để chọn ghế.
        </p>
      </header>

      <form
        role="search"
        aria-label="Lọc lịch chiếu"
        onSubmit={(e) => e.preventDefault()}
        className="grid gap-4 rounded-3xl bg-surface p-5 shadow-card sm:grid-cols-2 lg:grid-cols-4"
      >
        <Filter
          id="loc-ngay"
          step={1}
          label="Ngày"
          value={date}
          onChange={(value) => setFilter('date', value === today ? '' : value)}
          options={days.map((day) => ({
            value: day,
            label: day === today ? `Hôm nay, ${longDayLabel(day)}` : longDayLabel(day),
          }))}
        />
        <Filter
          id="loc-phim"
          step={2}
          label="Phim"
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
          value={cinemaFilter}
          onChange={(value) => setFilter('cinema', value)}
          options={[
            { value: '', label: 'Tất cả rạp' },
            ...(cinemas.data ?? []).map((c) => ({ value: c.id, label: c.name })),
          ]}
        />
        <Filter
          id="loc-phong"
          step={4}
          label="Phòng"
          value={roomFilter}
          onChange={(value) => setFilter('room', value)}
          options={[
            { value: '', label: 'Tất cả phòng' },
            ...rooms.map((room) => ({ value: room, label: room })),
          ]}
        />
      </form>

      <section aria-label={`Suất chiếu ${longDayLabel(date)}`}>{body}</section>
    </div>
  );
}
