import { type AgeRating, type Movie, MovieStatus } from '@ticketify/shared';
import { Link } from 'react-router';
import {
  formatDuration,
  formatReleaseDate,
  releaseYear,
  STATUS_LABELS,
} from '@/features/catalog/movie-labels';
import { cn } from '@/lib/utils';
import { MoviePoster } from './movie-poster';

/** Small yellow-on-black rating chip (P, K, T13…). */
export function AgeBadge({ rating, className }: { rating: AgeRating; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded-md bg-black/75 px-1.5 text-xs font-bold text-brand ring-1 ring-brand/40',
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
        'inline-flex h-6 items-center rounded-lg bg-sky-700 px-2 text-xs font-bold text-white shadow-md',
        className,
      )}
    >
      {label}
    </span>
  );
}

/**
 * Poster card for grids and carousels: the poster carries the age rating and the status in its
 * corners, with the title, year, running time and first genre underneath.
 */
export function MovieCard({ movie }: { movie: Movie }) {
  const meta = [
    releaseYear(movie.releaseDate),
    formatDuration(movie.duration),
    movie.genres[0]?.name,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Link
      to={`/movies/${movie.slug}`}
      className="group block h-full rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="relative overflow-hidden rounded-2xl ring-1 ring-white/10 transition-shadow group-hover:ring-2 group-hover:ring-brand/60">
        <MoviePoster
          title={movie.title}
          posterUrl={movie.posterUrl}
          className="rounded-none transition-transform duration-300 group-hover:scale-[1.04]"
        />
        <AgeBadge
          rating={movie.ageRating}
          className="absolute top-2 left-2 h-6 rounded-lg bg-brand px-2 text-brand-foreground shadow-md ring-0"
        />
        <StatusBadge movie={movie} className="absolute top-2 right-2" />
      </div>
      <div className="space-y-1 px-0.5 pt-3">
        <h3 className="line-clamp-1 font-semibold text-cream transition-colors group-hover:text-brand">
          {movie.title}
        </h3>
        <p className="line-clamp-1 text-xs text-muted-foreground">{meta}</p>
      </div>
    </Link>
  );
}

export function MovieCardSkeleton() {
  return (
    <div aria-hidden>
      <div className="aspect-[2/3] animate-pulse rounded-2xl bg-white/5" />
      <div className="space-y-2 px-0.5 pt-3">
        <div className="h-4 w-3/4 animate-pulse rounded bg-white/10" />
        <div className="h-3 w-1/2 animate-pulse rounded bg-white/5" />
      </div>
    </div>
  );
}
