import { type Movie, MovieStatus, type ShowtimeListItem } from '@ticketify/shared';
import { useQueries } from '@tanstack/react-query';
import { CalendarDays, MapPin, Phone } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { MovieFacts, PosterLink } from '@/components/catalog/movie-showtime-card';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { errorCodeOf } from '@/features/catalog/catalog-errors';
import { formatReleaseDate } from '@/features/catalog/movie-labels';
import { useMovies } from '@/features/catalog/use-catalog';
import { useCinema } from '@/features/cinemas/cinemas-api';
import {
  listMovieShowtimes,
  showtimeKeys,
  useMovieShowtimeDates,
} from '@/features/showtimes/showtimes-api';
import { cinemaTime, longDayLabel } from '@/lib/cinema-time';
import { usePageTitle } from '@/lib/page-title';
import { CinemaFeedbackList } from '@/features/cinema-ops/customer-feedback';
import { cn } from '@/lib/utils';

const TABS = [
  { id: 'now', label: 'Phim đang chiếu' },
  { id: 'soon', label: 'Phim sắp chiếu' },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** Days of showtimes shown on a card; the movie page has the rest. */
const DAYS_PER_CARD = 2;

/** A time of the day; it opens the seat map on the movie page. A sold-out one is struck through. */
function TimeChip({
  movie,
  showtime,
  date,
}: {
  movie: Movie;
  showtime: ShowtimeListItem;
  date: string;
}) {
  const time = cinemaTime(showtime.startsAt);
  const chip =
    'flex h-9 min-w-16 items-center justify-center rounded-lg border px-3 text-sm tabular-nums';
  if (showtime.availableSeats === 0) {
    return (
      <span className={cn(chip, 'border-line/8 text-muted-foreground line-through')}>
        {time}
        <span className="sr-only">, hết chỗ</span>
      </span>
    );
  }
  const search = new URLSearchParams({ date, showtime: showtime.id }).toString();
  return (
    <Link
      to={`/movies/${movie.slug}?${search}`}
      aria-label={`${time}, ${longDayLabel(date)}, ${showtime.room.name}, còn ${showtime.availableSeats} ghế, chọn ghế`}
      className={cn(
        chip,
        'border-line/15 bg-surface-raised font-medium text-cream transition-colors outline-none hover:border-brand hover:text-brand focus-visible:ring-3 focus-visible:ring-ring/50',
      )}
    >
      {time}
    </Link>
  );
}

/** The next days with showtimes of the movie at this cinema, one box a day. */
function MovieDays({ movie, cinemaId }: { movie: Movie; cinemaId: string }) {
  const dates = useMovieShowtimeDates(movie.id, cinemaId);
  const days = (dates.data?.dates ?? []).slice(0, DAYS_PER_CARD);
  // shortcut: one request per movie and day (the API lists showtimes per movie); add a
  // GET /cinemas/:id/showtimes if the page gets slow with many films.
  const lists = useQueries({
    queries: days.map((date) => ({
      queryKey: showtimeKeys.movieDay(movie.id, date, cinemaId),
      queryFn: () => listMovieShowtimes(movie.id, date, cinemaId),
    })),
  });

  if (dates.isPending || lists.some((list) => list.isPending)) {
    return <div aria-hidden className="h-24 animate-pulse rounded-xl bg-line/5" />;
  }
  // Unknown is not "none": on an error, claim nothing and leave the link to the movie page.
  if (dates.isError || lists.some((list) => list.isError)) return null;
  if (days.length === 0) {
    return (
      <p className="flex items-center gap-2 rounded-xl border border-dashed border-line/15 px-4 py-3 text-sm text-muted-foreground">
        <CalendarDays className="size-4 shrink-0" aria-hidden />
        {movie.status === MovieStatus.COMING_SOON
          ? `Khởi chiếu ${formatReleaseDate(movie.releaseDate)}`
          : 'Chưa có suất chiếu tại rạp này'}
      </p>
    );
  }
  return (
    <ul className="space-y-3">
      {days.map((date, i) => (
        <li key={date} className="rounded-xl border border-line/10 bg-surface p-3">
          <p className="text-sm font-medium text-cream">{longDayLabel(date)}</p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {(lists[i]?.data ?? []).map((showtime) => (
              <li key={showtime.id}>
                <TimeChip movie={movie} showtime={showtime} date={date} />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/** A film of the cinema: the poster beside its details and its next days of showtimes. */
function CinemaMovieCard({ movie, cinemaId }: { movie: Movie; cinemaId: string }) {
  return (
    <article className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 sm:grid-cols-2 sm:gap-6">
      <PosterLink movie={movie} />
      <div className="min-w-0 space-y-4">
        <MovieFacts movie={movie} />
        <MovieDays movie={movie} cinemaId={cinemaId} />
        <Link
          to={`/movies/${movie.slug}`}
          className="inline-block rounded-sm text-sm font-medium text-brand underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Xem thêm lịch chiếu<span className="sr-only"> {movie.title}</span>
        </Link>
      </div>
    </article>
  );
}

/** Two columns of film cards, with the usual loading, error and empty states. */
function CinemaMovies({
  movies,
  cinemaId,
  empty,
}: {
  movies: ReturnType<typeof useMovies>;
  cinemaId: string;
  empty: string;
}) {
  if (movies.isPending) {
    return (
      <div role="status" aria-label="Đang tải phim" className="grid gap-10 lg:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="h-96 animate-pulse rounded-2xl bg-line/5" />
        ))}
      </div>
    );
  }
  if (movies.error) {
    return <ErrorState error={movies.error} onRetry={() => void movies.refetch()} />;
  }
  if (movies.data.items.length === 0) return <EmptyState title={empty} />;
  return (
    <div className="grid gap-x-8 gap-y-12 lg:grid-cols-2">
      {movies.data.items.map((movie) => (
        <CinemaMovieCard key={movie.id} movie={movie} cinemaId={cinemaId} />
      ))}
    </div>
  );
}

/** One cinema: its name and address on a night banner, then its films now showing or coming. */
export function CinemaDetailPage() {
  const { id = '' } = useParams();
  const [tab, setTab] = useState<TabId>('now');
  const cinema = useCinema(id);
  usePageTitle(cinema.data?.name ?? 'Rạp');
  const nowShowing = useMovies({ cinemaId: id, status: MovieStatus.NOW_SHOWING, pageSize: 50 });
  const comingSoon = useMovies({ status: MovieStatus.COMING_SOON, pageSize: 50 });

  if (cinema.isPending) {
    return (
      <div
        role="status"
        aria-label="Đang tải rạp"
        className="mx-auto h-40 max-w-7xl animate-pulse rounded-2xl bg-line/5"
      />
    );
  }
  if (errorCodeOf(cinema.error) === 'CINEMA_NOT_FOUND') {
    return (
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <EmptyState title="Không tìm thấy rạp">
          <Link to="/" className="text-brand underline">
            Về trang chủ
          </Link>
        </EmptyState>
      </div>
    );
  }
  if (cinema.error)
    return <ErrorState error={cinema.error} onRetry={() => void cinema.refetch()} />;

  const c = cinema.data;
  const current = TABS.find((t) => t.id === tab) ?? TABS[0];
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <header className="theme-ink overflow-hidden rounded-3xl bg-background">
        <div className="space-y-3 px-6 py-8 sm:px-10 sm:py-10">
          <h1 className="text-3xl font-semibold tracking-[-0.02em] text-cream sm:text-4xl">
            {c.name}
          </h1>
          <p className="flex gap-2 text-muted-foreground">
            <MapPin className="mt-1 size-4 shrink-0" aria-hidden />
            {c.address}
          </p>
          {c.phone && (
            <p className="flex gap-2 text-muted-foreground tabular-nums">
              <Phone className="mt-1 size-4 shrink-0" aria-hidden />
              {c.phone}
            </p>
          )}
        </div>
        <div role="tablist" aria-label="Phim của rạp" className="flex border-t border-line/10">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              id={`tab-${t.id}`}
              type="button"
              aria-selected={tab === t.id}
              aria-controls="cinema-panel"
              onClick={() => setTab(t.id)}
              className={cn(
                'h-14 flex-1 border-b-2 px-4 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset sm:text-base',
                tab === t.id
                  ? 'border-brand text-cream'
                  : 'border-transparent text-muted-foreground hover:text-cream',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      <section role="tabpanel" id="cinema-panel" aria-labelledby={`tab-${tab}`} className="pt-12">
        <h2 className="mb-10 text-center text-3xl font-semibold tracking-[-0.02em] text-cream sm:text-4xl">
          {current.label}
        </h2>
        {tab === 'now' ? (
          <CinemaMovies
            movies={nowShowing}
            cinemaId={id}
            empty="Rạp chưa có suất chiếu nào đang mở bán"
          />
        ) : (
          <CinemaMovies movies={comingSoon} cinemaId={id} empty="Chưa có phim sắp chiếu" />
        )}
      </section>
      <CinemaFeedbackList cinemaId={id} />
    </div>
  );
}
