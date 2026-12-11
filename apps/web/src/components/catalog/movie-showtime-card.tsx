import type { Movie, ShowtimeListItem } from '@ticketify/shared';
import { Clock, Globe, MessageSquareText, Tag, UserRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { AGE_RATING_LABELS, formatDuration } from '@/features/catalog/movie-labels';
import { cinemaTime, longDayLabel } from '@/lib/cinema-time';
import { MoviePoster } from './movie-poster';

function InfoLine({ icon: Icon, children }: { icon: typeof Clock; children: ReactNode }) {
  return (
    <li className="flex gap-2">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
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
              <span className="flex h-10 min-w-18 items-center justify-center rounded-lg border border-line/8 px-4 text-sm text-muted-foreground tabular-nums line-through">
                {time}
                <span className="sr-only">{special}, hết chỗ</span>
              </span>
            ) : (
              <Link
                to={`/showtimes/${showtime.id}/book`}
                aria-label={`${time}, ${room}, ${longDayLabel(date)}${special}, còn ${showtime.availableSeats} ghế`}
                className="flex h-10 min-w-18 items-center justify-center rounded-lg border border-line/15 bg-surface-raised px-4 text-sm font-medium text-cream tabular-nums transition-colors outline-none hover:border-brand hover:bg-brand hover:text-brand-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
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

/**
 * Title with the age rating, then three short lines: genres; length, language and subtitles side
 * by side; the rating spelled out.
 */
export function MovieFacts({ movie }: { movie: Movie }) {
  const facts = [
    { icon: Clock, text: formatDuration(movie.duration) },
    { icon: Globe, text: movie.language },
    { icon: MessageSquareText, text: movie.subtitle },
  ].filter((fact) => fact.text);
  return (
    <div className="min-w-0 space-y-2">
      <h3 className="text-lg leading-snug font-semibold text-cream sm:text-xl">
        <Link
          to={`/movies/${movie.slug}`}
          className="rounded-sm outline-none hover:text-brand focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {movie.title}
        </Link>{' '}
        <span className="text-muted-foreground">({movie.ageRating})</span>
      </h3>
      <ul className="space-y-1.5 text-sm text-cream">
        {movie.genres.length > 0 && (
          <InfoLine icon={Tag}>{movie.genres.map((g) => g.name).join(', ')}</InfoLine>
        )}
        <li className="flex flex-wrap gap-x-4 gap-y-1.5">
          {facts.map(({ icon: Icon, text }) => (
            <span key={text} className="flex gap-2">
              <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              {text}
            </span>
          ))}
        </li>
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
      <MoviePoster title={movie.title} posterUrl={movie.posterUrl} className="rounded-none" />
    </Link>
  );
}
