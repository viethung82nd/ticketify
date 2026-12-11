import { type AgeRating, type Movie, MovieStatus } from '@ticketify/shared';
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
 * A frosted card: the poster inset with rounded corners (age rating and status in its corners)
 * over the title and one line of detail.
 */
function PosterCard({ movie, children }: { movie: Movie; children: ReactNode }) {
  return (
    <Link
      to={`/movies/${movie.slug}`}
      className="panel group block h-full rounded-3xl p-2 transition-shadow duration-200 ease-(--ease-out) outline-none hover:shadow-lg focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="relative overflow-hidden rounded-2xl">
        <MoviePoster title={movie.title} posterUrl={movie.posterUrl} className="rounded-none" />
        <AgeBadge rating={movie.ageRating} className="absolute top-2.5 left-2.5" />
        <StatusBadge movie={movie} className="absolute top-2.5 right-2.5" />
      </div>
      <div className="space-y-1 px-2.5 pt-3 pb-2">{children}</div>
    </Link>
  );
}

const titleClass =
  'line-clamp-1 text-base font-medium text-cream transition-colors group-hover:text-brand';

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

export function MovieCardSkeleton() {
  return (
    <div aria-hidden className="panel rounded-3xl p-2">
      <div className="aspect-[2/3] animate-pulse rounded-2xl bg-line/5" />
      <div className="space-y-2 px-2.5 pt-3 pb-2">
        <div className="h-4 w-3/4 animate-pulse rounded bg-line/10" />
        <div className="h-3 w-1/2 animate-pulse rounded bg-line/5" />
      </div>
    </div>
  );
}
