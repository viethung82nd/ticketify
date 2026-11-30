import type { Movie } from '@ticketify/shared';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { AgeBadge } from '@/components/catalog/movie-card';
import { MoviePoster } from '@/components/catalog/movie-poster';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { SectionPanel } from '@/components/layout/section-panel';
import {
  Carousel,
  type CarouselApi,
  CarouselContent,
  CarouselItem,
} from '@/components/ui/carousel';
import { formatDuration, releaseYear, STATUS_LABELS } from '@/features/catalog/movie-labels';
import { useMovies } from '@/features/catalog/use-catalog';
import { prefersReducedMotion } from '@/lib/motion';
import { useCarouselPosition } from './use-carousel-position';

/** The newest releases, coming or showing (the public list hides ENDED). */
const LATEST_QUERY = { pageSize: 10 };

const ITEM = 'basis-full lg:basis-1/2';

const ARROW =
  'flex size-9 items-center justify-center rounded-full border border-white/15 bg-sunken/80 text-cream transition-colors hover:bg-brand hover:text-brand-foreground disabled:pointer-events-none disabled:opacity-40';

/** `7` → `07`. */
const twoDigits = (n: number) => String(n).padStart(2, '0');

/** Behind the slide: the movie's backdrop, else its poster blurred, else the plain panel. */
function SlideBackground({ movie }: { movie: Movie }) {
  if (movie.backdropUrl) {
    return (
      <img
        src={movie.backdropUrl}
        alt=""
        loading="lazy"
        className="absolute inset-0 -z-20 size-full object-cover opacity-70"
      />
    );
  }
  if (movie.posterUrl) {
    return (
      <img
        src={movie.posterUrl}
        alt=""
        loading="lazy"
        className="absolute inset-0 -z-20 size-full scale-125 object-cover opacity-60 blur-2xl"
      />
    );
  }
  return null;
}

/**
 * Wide card: the backdrop (or the blurred poster) fills the background, darkened towards the
 * bottom; a small sharp poster, the titles, badges and a booking link sit on top.
 */
function LatestSlide({ movie }: { movie: Movie }) {
  const meta = [releaseYear(movie.releaseDate), formatDuration(movie.duration)].join(' · ');
  return (
    <article className="relative isolate flex h-64 items-end overflow-hidden rounded-2xl border border-white/10 bg-surface-raised sm:h-72">
      <SlideBackground movie={movie} />
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-gradient-to-t from-sunken via-sunken/70 to-sunken/10"
      />
      <div className="flex w-full items-end gap-4 p-4 sm:p-5">
        <MoviePoster
          title={movie.title}
          posterUrl={movie.posterUrl}
          size="sm"
          className="w-24 shrink-0 shadow-2xl ring-1 ring-white/15 sm:w-28"
        />
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <h3 className="line-clamp-2 text-lg leading-snug font-bold text-cream sm:text-xl">
              <Link to={`/movies/${movie.slug}`} className="outline-none hover:text-brand">
                {movie.title}
              </Link>
            </h3>
            {movie.originalTitle && (
              <p className="truncate text-sm text-cream/80">{movie.originalTitle}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex h-6 items-center rounded-lg bg-white/10 px-2 text-xs font-semibold text-cream ring-1 ring-white/15">
              {STATUS_LABELS[movie.status]}
            </span>
            <AgeBadge rating={movie.ageRating} className="h-6 rounded-lg px-2" />
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {meta}
            {movie.genres.length > 0 && ` · ${movie.genres.map((g) => g.name).join(', ')}`}
          </p>
        </div>
        <Link
          to={`/movies/${movie.slug}`}
          aria-label={`Đặt vé ${movie.title}`}
          className="hidden shrink-0 items-center gap-1 self-end rounded-xl border border-brand/50 bg-sunken/70 px-3 py-2 text-xs font-semibold text-brand transition-colors hover:bg-brand hover:text-brand-foreground sm:flex"
        >
          Đặt vé <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </div>
    </article>
  );
}

/** "01 / 10" and the two arrows, in the panel header (outside the <Carousel> tree). */
function Toolbar({ api }: { api: CarouselApi }) {
  const { current, total, canPrev, canNext } = useCarouselPosition(api);
  if (total < 2) return null;
  return (
    <div className="flex items-center gap-2">
      <p className="mr-1 text-sm text-muted-foreground tabular-nums">
        <span className="sr-only">Đang xem </span>
        <span className="font-semibold text-brand">{twoDigits(current)}</span> / {twoDigits(total)}
      </p>
      <button
        type="button"
        className={ARROW}
        disabled={!canPrev}
        onClick={() => api?.scrollPrev(prefersReducedMotion())}
      >
        <ChevronLeft className="size-4" aria-hidden />
        <span className="sr-only">Phim mới trước</span>
      </button>
      <button
        type="button"
        className={ARROW}
        disabled={!canNext}
        onClick={() => api?.scrollNext(prefersReducedMotion())}
      >
        <ChevronRight className="size-4" aria-hidden />
        <span className="sr-only">Phim mới tiếp theo</span>
      </button>
    </div>
  );
}

export function LatestSlider() {
  const { data, isPending, error, refetch } = useMovies(LATEST_QUERY);
  const [api, setApi] = useState<CarouselApi>();
  const movies = data?.items;

  let body;
  if (isPending) {
    body = (
      <div className="flex gap-4 overflow-hidden" role="status" aria-label="Đang tải phim mới">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className={`min-w-0 shrink-0 ${ITEM}`}>
            <div className="h-64 animate-pulse rounded-2xl bg-white/5 sm:h-72" />
          </div>
        ))}
      </div>
    );
  } else if (error) {
    body = <ErrorState error={error} onRetry={() => void refetch()} />;
  } else if (!movies || movies.length === 0) {
    body = <EmptyState title="Chưa có phim mới" />;
  } else {
    body = (
      <Carousel aria-label="Phim mới nhất" setApi={setApi} opts={{ align: 'start' }}>
        <CarouselContent>
          {movies.map((movie, index) => (
            <CarouselItem
              key={movie.id}
              aria-label={`${index + 1} / ${movies.length}`}
              className={ITEM}
            >
              <LatestSlide movie={movie} />
            </CarouselItem>
          ))}
        </CarouselContent>
      </Carousel>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 pt-10">
      <SectionPanel id="phim-moi" title="Phim mới nhất" accent="sky" action={<Toolbar api={api} />}>
        {body}
      </SectionPanel>
    </div>
  );
}
