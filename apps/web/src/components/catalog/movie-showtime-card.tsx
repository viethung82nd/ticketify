import type { Movie, ShowtimeListItem } from '@ticketify/shared';
import { ChevronDown, Clock, Globe, MessageSquareText, Tag, UserRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { AGE_RATING_LABELS, formatDuration } from '@/features/catalog/movie-labels';
import { useMovieShowtimeDates, useMovieShowtimes } from '@/features/showtimes/showtimes-api';
import { groupByRoom } from '@/features/showtimes/group-by-room';
import { cinemaTime, longDayLabel } from '@/lib/cinema-time';
import { MoviePoster } from './movie-poster';

/** Days shown on the card; the rest are one click away on the movie page. */
const CARD_DAYS = 2;

function InfoLine({ icon: Icon, children }: { icon: typeof Clock; children: ReactNode }) {
  return (
    <li className="flex gap-2">
      <Icon className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
      <span>{children}</span>
    </li>
  );
}

/** One room's times as chips; each opens its seat map, a sold-out one is struck through. */
export function TimeChips({
  room,
  date,
  showtimes,
}: {
  room: string;
  date: string;
  showtimes: ShowtimeListItem[];
}) {
  return (
    <ul className="flex flex-wrap gap-2">
      {showtimes.map((showtime) => {
        const time = cinemaTime(showtime.startsAt);
        const soldOut = showtime.availableSeats === 0;
        const special = showtime.isSpecial ? ', suất đặc biệt' : '';
        return (
          <li key={showtime.id}>
            {soldOut ? (
              <span className="flex h-10 min-w-18 items-center justify-center rounded-full border border-line/8 px-4 text-sm text-muted-foreground tabular-nums line-through">
                {time}
                <span className="sr-only">{special}, hết chỗ</span>
              </span>
            ) : (
              <Link
                to={`/showtimes/${showtime.id}/book`}
                aria-label={`${time}, ${room}, ${longDayLabel(date)}${special}, còn ${showtime.availableSeats} ghế`}
                className="flex h-10 min-w-18 items-center justify-center rounded-full border border-line/20 px-4 text-sm font-semibold text-cream tabular-nums transition-colors outline-none hover:border-brand hover:bg-brand hover:text-brand-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {time}
                {showtime.isSpecial && (
                  <span aria-hidden className="ml-1.5 text-xs font-normal">
                    · Đặc biệt
                  </span>
                )}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Title with the age rating, then genres, length, language, subtitles and the rating spelled out. */
export function MovieFacts({ movie }: { movie: Movie }) {
  return (
    <div className="min-w-0 space-y-3">
      <h3 className="font-serif text-xl leading-tight font-semibold text-cream sm:text-2xl">
        <Link
          to={`/movies/${movie.slug}`}
          className="rounded-sm outline-none hover:text-brand focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {movie.title}
        </Link>{' '}
        <span className="text-brand">({movie.ageRating})</span>
      </h3>
      <ul className="space-y-1.5 text-sm text-cream">
        {movie.genres.length > 0 && (
          <InfoLine icon={Tag}>{movie.genres.map((g) => g.name).join(', ')}</InfoLine>
        )}
        <InfoLine icon={Clock}>{formatDuration(movie.duration)}</InfoLine>
        {movie.language && <InfoLine icon={Globe}>{movie.language}</InfoLine>}
        {movie.subtitle && <InfoLine icon={MessageSquareText}>{movie.subtitle}</InfoLine>}
        <InfoLine icon={UserRound}>{AGE_RATING_LABELS[movie.ageRating]}</InfoLine>
      </ul>
    </div>
  );
}

/** Poster linking to the movie page (a duplicate of the title link, so hidden from AT). */
export function PosterLink({ movie, className }: { movie: Movie; className?: string }) {
  return (
    <Link
      to={`/movies/${movie.slug}`}
      tabIndex={-1}
      aria-hidden
      className={`block self-start overflow-hidden rounded-2xl ${className ?? ''}`}
    >
      <MoviePoster
        title={movie.title}
        posterUrl={movie.posterUrl}
        className="rounded-none transition-transform duration-300 ease-(--ease-out) hover:scale-[1.03]"
      />
    </Link>
  );
}

/** The day's showtimes grouped by room, in a block that folds. */
function DayShowtimes({ movie, date }: { movie: Movie; date: string }) {
  const { data, isPending } = useMovieShowtimes(movie.id, date);

  return (
    <details open className="group/day rounded-2xl border border-line/12 bg-surface">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-2xl px-4 py-3 text-sm font-semibold text-cream outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        {longDayLabel(date)}
        <ChevronDown
          className="size-4 text-muted-foreground transition-transform group-open/day:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="space-y-3 px-4 pb-4">
        {isPending && <div className="h-10 animate-pulse rounded-full bg-line/5" />}
        {groupByRoom(data ?? []).map(([room, showtimes]) => (
          <div key={room} className="space-y-2">
            <p className="text-xs font-semibold tracking-[0.12em] text-muted-foreground uppercase">
              {room}
            </p>
            <TimeChips room={room} date={date} showtimes={showtimes} />
          </div>
        ))}
      </div>
    </details>
  );
}

/**
 * A now-showing movie with its schedule: the poster on the left; the title, details and the next
 * days' showtimes (by room) on the right, ending with a link to the full schedule.
 */
export function MovieShowtimeCard({ movie }: { movie: Movie }) {
  const dates = useMovieShowtimeDates(movie.id);
  const days = dates.data?.dates.slice(0, CARD_DAYS) ?? [];

  return (
    <article className="grid grid-cols-[6.5rem_minmax(0,1fr)] content-start gap-x-4 gap-y-4 overflow-hidden rounded-3xl border-t-4 border-brand-vivid bg-surface p-4 shadow-card sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-x-5 sm:p-5">
      <PosterLink movie={movie} className="sm:row-span-3" />
      <MovieFacts movie={movie} />

      <div className="col-span-2 space-y-3 sm:col-span-1">
        {dates.isPending && <div className="h-28 animate-pulse rounded-2xl bg-line/5" />}
        {dates.isSuccess && days.length === 0 && (
          <p className="rounded-2xl border border-dashed border-line/15 px-4 py-6 text-center text-sm text-muted-foreground">
            Chưa có suất chiếu sắp tới.
          </p>
        )}
        {days.map((date) => (
          <DayShowtimes key={date} movie={movie} date={date} />
        ))}
      </div>

      <Link
        to={`/movies/${movie.slug}`}
        className="col-span-2 w-fit self-end rounded-sm sm:col-span-1 text-sm font-semibold text-brand underline underline-offset-4 outline-none hover:text-cream focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        Xem thêm lịch chiếu<span className="sr-only"> {movie.title}</span>
      </Link>
    </article>
  );
}
