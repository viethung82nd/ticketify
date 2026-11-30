import type { Movie } from '@ticketify/shared';
import type { ReactNode } from 'react';
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from '@/components/ui/carousel';
import { MovieCard, MovieCardSkeleton } from './movie-card';
import { EmptyState, ErrorState } from './query-states';

/** Cards per view: 2 on phones up to 6 on wide screens. */
const ITEM = 'basis-1/2 sm:basis-1/3 md:basis-1/4 lg:basis-1/5 xl:basis-1/6';

/** Round arrow over the poster row, hidden on touch-size screens and when it cannot move. */
const ARROW =
  'inset-y-auto top-[38%] my-0 hidden size-10 -translate-y-1/2 border-white/15 bg-sunken/90 text-cream shadow-lg backdrop-blur hover:bg-brand hover:text-brand-foreground disabled:opacity-0 sm:inline-flex';

/**
 * A row of movie cards that scrolls a screenful at a time (swipe, arrows, or ←/→ when focused),
 * with the same loading, error and empty states as `MovieGrid`.
 */
export function MovieCarousel({
  label,
  movies,
  isPending,
  error,
  onRetry,
  empty,
}: {
  /** Names the carousel region for screen readers. */
  label: string;
  movies: Movie[] | undefined;
  isPending: boolean;
  error: unknown;
  onRetry: () => void;
  empty: ReactNode;
}) {
  if (isPending) {
    return (
      <div
        className="flex gap-4 overflow-hidden"
        role="status"
        aria-label="Đang tải danh sách phim"
      >
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className={`min-w-0 shrink-0 ${ITEM}`}>
            <MovieCardSkeleton />
          </div>
        ))}
      </div>
    );
  }
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (!movies || movies.length === 0) {
    return <EmptyState title="Không có phim nào">{empty}</EmptyState>;
  }

  return (
    <Carousel
      aria-label={label}
      opts={{ align: 'start', slidesToScroll: 'auto', containScroll: 'trimSnaps' }}
    >
      <CarouselContent>
        {movies.map((movie, index) => (
          <CarouselItem
            key={movie.id}
            aria-label={`${index + 1} / ${movies.length}`}
            className={ITEM}
          >
            <MovieCard movie={movie} />
          </CarouselItem>
        ))}
      </CarouselContent>
      <CarouselPrevious className={`left-2 ${ARROW}`} />
      <CarouselNext className={`right-2 ${ARROW}`} />
    </Carousel>
  );
}
