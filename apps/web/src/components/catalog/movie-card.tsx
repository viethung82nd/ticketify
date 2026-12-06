import { type AgeRating, type Movie, MovieStatus, type TrendingMovie } from '@ticketify/shared';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import {
  formatDuration,
  formatReleaseDate,
  releaseYear,
  STATUS_LABELS,
} from '@/features/catalog/movie-labels';
import { cn } from '@/lib/utils';
import { MoviePoster } from './movie-poster';

/** Small rating chip (P, K, T13…): light text on dark glass, readable over any poster. */
export function AgeBadge({ rating, className }: { rating: AgeRating; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded-[5px] bg-black/70 px-1.5 text-xs font-medium text-[#f3f1e8] tabular-nums ring-1 ring-white/20',
        className,
      )}
      title={`Phân loại ${rating}`}
    >
      {rating}
    </span>
  );
}

/** Status pill for a poster corner: "Đang chiếu", or the release day of a coming movie. */
function StatusBadge({ movie, className }: { movie: Movie; className?: string }) {
  const label =
    movie.status === MovieStatus.COMING_SOON
      ? `Từ ${formatReleaseDate(movie.releaseDate).slice(0, 5)}`
      : STATUS_LABELS[movie.status];
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded-[5px] bg-black/70 px-1.5 text-xs font-medium text-[#f3f1e8] tabular-nums ring-1 ring-white/20',
        className,
      )}
    >
      {label}
    </span>
  );
}

/**
 * A white card with a red top edge: the poster (age rating and status in its corners, an
 * optional big italic number) over the title and one line of detail.
 */
function PosterCard({
  movie,
  rank,
  children,
}: {
  movie: Movie;
  rank?: number;
  children: ReactNode;
}) {
  return (
    <Link
      to={`/movies/${movie.slug}`}
      className="group block h-full overflow-hidden rounded-2xl border-t-4 border-brand-vivid bg-surface shadow-card transition-[box-shadow,transform] duration-200 ease-(--ease-out) outline-none hover:-translate-y-0.5 hover:shadow-lg focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="relative">
        <MoviePoster title={movie.title} posterUrl={movie.posterUrl} className="rounded-none" />
        <AgeBadge rating={movie.ageRating} className="absolute top-2.5 left-2.5" />
        {rank === undefined ? (
          <StatusBadge movie={movie} className="absolute top-2.5 right-2.5" />
        ) : (
          <span
            aria-hidden
            className="absolute top-1 right-3 font-serif text-4xl font-semibold text-white italic tabular-nums [text-shadow:0_2px_12px_rgb(0_0_0/0.55)]"
          >
            {String(rank).padStart(2, '0')}
          </span>
        )}
      </div>
      <div className="space-y-1 px-4 pt-3 pb-4">{children}</div>
    </Link>
  );
}

const titleClass =
  'line-clamp-1 text-base font-semibold text-cream transition-colors group-hover:text-brand';

/** Year · running time · first genre. */
const movieMeta = (movie: Movie) =>
  [releaseYear(movie.releaseDate), formatDuration(movie.duration), movie.genres[0]?.name]
    .filter(Boolean)
    .join(' · ');

/** Card for grids and carousels: poster, title, then year, running time and first genre. */
export function MovieCard({ movie }: { movie: Movie }) {
  return (
    <PosterCard movie={movie}>
      <h3 className={titleClass}>{movie.title}</h3>
      <p className="line-clamp-1 text-sm text-muted-foreground">{movieMeta(movie)}</p>
    </PosterCard>
  );
}

/**
 * Card of the top list: the rank as a big italic number on the poster, then the title and the
 * tickets sold (or year and length for a movie that only fills the list).
 */
export function RankedMovieCard({ item }: { item: TrendingMovie }) {
  const { movie, rank, ticketsSold } = item;
  return (
    <PosterCard movie={movie} rank={rank}>
      <h3 className={titleClass}>
        <span className="sr-only">Hạng {rank}: </span>
        {movie.title}
      </h3>
      <p className="line-clamp-1 text-sm text-muted-foreground">
        {ticketsSold > 0 ? `${ticketsSold.toLocaleString('vi-VN')} vé đã bán` : movieMeta(movie)}
      </p>
    </PosterCard>
  );
}

export function MovieCardSkeleton() {
  return (
    <div aria-hidden className="overflow-hidden rounded-2xl bg-surface shadow-card">
      <div className="aspect-[2/3] animate-pulse bg-line/5" />
      <div className="space-y-2 px-4 pt-3 pb-4">
        <div className="h-4 w-3/4 animate-pulse rounded bg-line/10" />
        <div className="h-3 w-1/2 animate-pulse rounded bg-line/5" />
      </div>
    </div>
  );
}
