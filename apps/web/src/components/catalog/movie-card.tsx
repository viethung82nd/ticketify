import { type AgeRating, type Movie, MovieStatus, type TrendingMovie } from '@ticketify/shared';
import { Link } from 'react-router';
import {
  formatDuration,
  formatReleaseDate,
  releaseYear,
  STATUS_LABELS,
} from '@/features/catalog/movie-labels';
import { cn } from '@/lib/utils';
import { MoviePoster } from './movie-poster';

/** Small rating chip (P, K, T13…): quiet text on dark glass, readable over any poster. */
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

/** The poster in a rounded frame, with the age rating and status in its corners. */
function BadgedPoster({ movie }: { movie: Movie }) {
  return (
    <div className="relative overflow-hidden rounded-xl ring-1 ring-white/8 transition-shadow group-hover:ring-white/30 group-focus-visible:ring-2 group-focus-visible:ring-ring">
      <MoviePoster title={movie.title} posterUrl={movie.posterUrl} className="rounded-none" />
      <AgeBadge rating={movie.ageRating} className="absolute top-2 left-2" />
      <StatusBadge movie={movie} className="absolute top-2 right-2" />
    </div>
  );
}

const cardLinkClass = 'group block h-full rounded-xl outline-none';

const titleClass =
  'line-clamp-1 text-[15px] font-medium text-cream transition-colors group-hover:text-brand';

/** Year · running time · first genre. */
const movieMeta = (movie: Movie) =>
  [releaseYear(movie.releaseDate), formatDuration(movie.duration), movie.genres[0]?.name]
    .filter(Boolean)
    .join(' · ');

/**
 * Poster card for grids and carousels: the poster carries the age rating and the status in its
 * corners, with the title, year, running time and first genre underneath.
 */
export function MovieCard({ movie }: { movie: Movie }) {
  return (
    <Link to={`/movies/${movie.slug}`} className={cardLinkClass}>
      <BadgedPoster movie={movie} />
      <div className="space-y-1 px-0.5 pt-3">
        <h3 className={titleClass}>{movie.title}</h3>
        <p className="line-clamp-1 text-xs text-muted-foreground">{movieMeta(movie)}</p>
      </div>
    </Link>
  );
}

/**
 * Card of the top list: the same poster, then a large "01" beside the title and the tickets
 * sold (or year and length for a movie that only fills the list).
 */
export function RankedMovieCard({ item }: { item: TrendingMovie }) {
  const { movie, rank, ticketsSold } = item;
  return (
    <Link to={`/movies/${movie.slug}`} className={cardLinkClass}>
      <BadgedPoster movie={movie} />
      <div className="flex items-center gap-3 px-0.5 pt-3">
        <span
          aria-hidden
          className={cn(
            'w-12 shrink-0 text-4xl leading-none font-medium tracking-[-0.02em] tabular-nums',
            rank === 1 ? 'text-brand' : 'text-cream/45',
          )}
        >
          {String(rank).padStart(2, '0')}
        </span>
        <div className="min-w-0 space-y-1">
          <h3 className={titleClass}>
            <span className="sr-only">Hạng {rank}: </span>
            {movie.title}
          </h3>
          <p className="line-clamp-1 text-xs text-muted-foreground">
            {ticketsSold > 0
              ? `${ticketsSold.toLocaleString('vi-VN')} vé đã bán`
              : movieMeta(movie)}
          </p>
        </div>
      </div>
    </Link>
  );
}

export function MovieCardSkeleton() {
  return (
    <div aria-hidden>
      <div className="aspect-[2/3] animate-pulse rounded-xl bg-white/5" />
      <div className="space-y-2 px-0.5 pt-3">
        <div className="h-4 w-3/4 animate-pulse rounded bg-white/10" />
        <div className="h-3 w-1/2 animate-pulse rounded bg-white/5" />
      </div>
    </div>
  );
}
