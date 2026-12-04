import type { Movie } from '@ticketify/shared';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { AgeBadge } from '@/components/catalog/movie-card';
import { MoviePoster } from '@/components/catalog/movie-poster';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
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

/** Tall enough to be the first screen, short enough that the next row peeks in. */
const HERO_HEIGHT = 'h-[min(72svh,640px)] min-h-[480px]';

const ARROW =
  'flex size-10 items-center justify-center rounded-lg border border-white/12 bg-black/40 text-cream transition-colors hover:bg-black/70 disabled:pointer-events-none disabled:opacity-35';

/** `7` → `07`. */
const twoDigits = (n: number) => String(n).padStart(2, '0');

/**
 * One film as the whole first screen: its backdrop edge to edge, darkened on the left and at the
 * bottom so the title sits on calm dark space. Without a backdrop the poster stands on the right.
 */
function HeroSlide({ movie, first }: { movie: Movie; first: boolean }) {
  const meta = [releaseYear(movie.releaseDate), formatDuration(movie.duration)];
  if (movie.genres.length > 0) meta.push(movie.genres.map((g) => g.name).join(', '));
  return (
    <article className={`relative isolate flex items-end overflow-hidden bg-sunken ${HERO_HEIGHT}`}>
      {movie.backdropUrl && (
        <>
          <img
            src={movie.backdropUrl}
            alt=""
            loading={first ? 'eager' : 'lazy'}
            className="absolute inset-0 -z-20 size-full object-cover"
          />
          <div
            aria-hidden
            className="absolute inset-0 -z-10 bg-gradient-to-r from-background via-background/75 to-background/0 max-md:via-background/60"
          />
          <div
            aria-hidden
            className="absolute inset-x-0 bottom-0 -z-10 h-2/3 bg-gradient-to-t from-background to-background/0"
          />
        </>
      )}
      <div className="mx-auto flex w-full max-w-7xl items-end justify-between gap-12 px-4 pb-24 sm:px-6 sm:pb-20">
        <div className="max-w-xl space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm text-cream/80">
            <AgeBadge rating={movie.ageRating} />
            <span>{STATUS_LABELS[movie.status]}</span>
            <span aria-hidden className="text-cream/40">
              ·
            </span>
            <span className="tabular-nums">{meta.join(' · ')}</span>
          </div>
          <div className="space-y-2">
            <h3 className="text-4xl leading-[1.05] font-semibold tracking-[-0.02em] text-cream sm:text-6xl sm:tracking-[-0.03em]">
              {movie.title}
            </h3>
            {movie.originalTitle && <p className="text-lg text-cream/70">{movie.originalTitle}</p>}
          </div>
          {movie.synopsis && (
            <p className="line-clamp-2 max-w-lg text-base leading-relaxed text-cream/75">
              {movie.synopsis}
            </p>
          )}
          <div className="pt-2">
            <Link
              to={`/movies/${movie.slug}`}
              aria-label={`Đặt vé ${movie.title}`}
              className="inline-flex h-11 items-center rounded-lg bg-brand px-5 text-sm font-medium text-brand-foreground transition-[background-color,transform] outline-none hover:bg-brand/90 focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.98]"
            >
              Đặt vé
            </Link>
          </div>
        </div>
        {!movie.backdropUrl && (
          <MoviePoster
            title={movie.title}
            posterUrl={movie.posterUrl}
            className="hidden w-56 shrink-0 rounded-xl ring-1 ring-white/10 md:block"
          />
        )}
      </div>
    </article>
  );
}

/** "01 / 10" and the two arrows, over the bottom right of the hero. */
function Toolbar({ api }: { api: CarouselApi }) {
  const { current, total, canPrev, canNext } = useCarouselPosition(api);
  if (total < 2) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0">
      <div className="mx-auto flex max-w-7xl items-center justify-end gap-2 px-4 pb-8 sm:px-6">
        <p className="mr-2 text-sm text-cream/70 tabular-nums">
          <span className="sr-only">Đang xem </span>
          <span className="text-cream">{twoDigits(current)}</span> / {twoDigits(total)}
        </p>
        <button
          type="button"
          className={`pointer-events-auto max-sm:hidden ${ARROW}`}
          disabled={!canPrev}
          onClick={() => api?.scrollPrev(prefersReducedMotion())}
        >
          <ChevronLeft className="size-4" aria-hidden />
          <span className="sr-only">Phim mới trước</span>
        </button>
        <button
          type="button"
          className={`pointer-events-auto max-sm:hidden ${ARROW}`}
          disabled={!canNext}
          onClick={() => api?.scrollNext(prefersReducedMotion())}
        >
          <ChevronRight className="size-4" aria-hidden />
          <span className="sr-only">Phim mới tiếp theo</span>
        </button>
      </div>
    </div>
  );
}

/** "Phim mới nhất" as the first screen of the home page: one new release per view. */
export function LatestSlider() {
  const { data, isPending, error, refetch } = useMovies(LATEST_QUERY);
  const [api, setApi] = useState<CarouselApi>();
  const movies = data?.items;

  let body;
  if (isPending) {
    body = (
      <div
        role="status"
        aria-label="Đang tải phim mới"
        className={`animate-pulse bg-surface ${HERO_HEIGHT}`}
      />
    );
  } else if (error) {
    body = (
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <ErrorState error={error} onRetry={() => void refetch()} />
      </div>
    );
  } else if (!movies || movies.length === 0) {
    body = (
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <EmptyState title="Chưa có phim mới" />
      </div>
    );
  } else {
    body = (
      <>
        <Carousel aria-label="Phim mới nhất" setApi={setApi} opts={{ align: 'start' }}>
          <CarouselContent className="ml-0">
            {movies.map((movie, index) => (
              <CarouselItem
                key={movie.id}
                aria-label={`${index + 1} / ${movies.length}`}
                className="basis-full pl-0"
              >
                <HeroSlide movie={movie} first={index === 0} />
              </CarouselItem>
            ))}
          </CarouselContent>
        </Carousel>
        <Toolbar api={api} />
      </>
    );
  }

  return (
    <section aria-labelledby="phim-moi" className="relative scroll-mt-24">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10">
        <h2
          id="phim-moi"
          className="mx-auto max-w-7xl px-4 pt-6 text-sm font-medium text-cream/70 sm:px-6"
        >
          Phim mới nhất
        </h2>
      </div>
      {body}
    </section>
  );
}
