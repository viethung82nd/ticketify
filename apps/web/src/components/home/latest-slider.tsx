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
const HERO_HEIGHT = 'min-h-[560px] lg:h-[min(76svh,680px)]';

const ARROW =
  'flex size-11 items-center justify-center rounded-full bg-surface text-cream shadow-card transition-[background-color,transform] hover:bg-background active:scale-95 disabled:pointer-events-none disabled:opacity-40';

/** `7` → `07`. */
const twoDigits = (n: number) => String(n).padStart(2, '0');

/** The last word of the title, set apart: it gets the italic and the hand-drawn red underline. */
function splitTitle(title: string) {
  const at = title.trimEnd().lastIndexOf(' ');
  return at < 0
    ? { head: '', tail: title }
    : { head: title.slice(0, at + 1), tail: title.slice(at + 1) };
}

/** A loose brush stroke under the italic word. */
function Underline() {
  return (
    <svg
      viewBox="0 0 300 14"
      preserveAspectRatio="none"
      aria-hidden
      className="absolute -bottom-2 left-0 h-3 w-full text-brand-vivid"
    >
      <path
        d="M3 9c60-6 150-8 294-3"
        fill="none"
        stroke="currentColor"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * One film as the first screen, in a rounded frame: a sage panel on the left with the title in
 * serif, and the backdrop on the right melting into the sage. Without a backdrop the poster
 * stands on the right instead.
 */
function HeroSlide({ movie, first }: { movie: Movie; first: boolean }) {
  const meta = [releaseYear(movie.releaseDate), formatDuration(movie.duration)];
  if (movie.genres.length > 0) meta.push(movie.genres.map((g) => g.name).join(', '));
  const { head, tail } = splitTitle(movie.title);
  return (
    <article
      className={`relative isolate grid overflow-hidden rounded-[2rem] bg-sage lg:grid-cols-[1.15fr_1fr] ${HERO_HEIGHT}`}
    >
      <div className="relative order-2 flex flex-col justify-center gap-6 px-6 py-10 sm:px-12 lg:order-1 lg:py-12 lg:pl-14">
        <p className="flex items-center gap-4 text-xs font-semibold tracking-[0.25em] text-cream/85 uppercase">
          <span aria-hidden className="h-px w-8 bg-cream/70" />
          {STATUS_LABELS[movie.status]} · {releaseYear(movie.releaseDate)}
        </p>
        <div className="space-y-3">
          <h3 className="font-serif text-5xl leading-[1.02] font-semibold tracking-[-0.02em] text-cream sm:text-7xl">
            {head}
            <span className="relative inline-block font-medium italic">
              {tail}
              <Underline />
            </span>
          </h3>
          {movie.originalTitle && <p className="text-lg text-cream/90">{movie.originalTitle}</p>}
        </div>
        {movie.synopsis && (
          <p className="line-clamp-2 max-w-lg text-lg leading-relaxed text-cream/90">
            {movie.synopsis}
          </p>
        )}
        <div className="flex flex-wrap gap-3 pt-1">
          <Link
            to={`/movies/${movie.slug}`}
            aria-label={`Đặt vé ${movie.title}`}
            className="inline-flex h-13 items-center rounded-full bg-brand px-7 text-base font-semibold text-brand-foreground transition-[background-color,transform] outline-none hover:bg-brand/90 focus-visible:ring-3 focus-visible:ring-cream/40 active:scale-[0.98]"
          >
            Đặt vé
          </Link>
          <Link
            to={`/movies?status=${movie.status}`}
            className="inline-flex h-13 items-center rounded-full border-2 border-cream/60 px-7 text-base font-semibold text-cream transition-colors outline-none hover:border-cream hover:bg-cream/5 focus-visible:ring-3 focus-visible:ring-cream/40"
          >
            Xem phim {STATUS_LABELS[movie.status].toLowerCase()}
          </Link>
        </div>
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-3 text-sm font-medium text-cream tabular-nums">
          <li>
            <AgeBadge rating={movie.ageRating} />
          </li>
          {meta.map((item) => (
            <li key={item} className="flex items-center gap-4">
              <span aria-hidden className="size-1 rounded-full bg-brand-vivid" />
              {item}
            </li>
          ))}
        </ul>
      </div>

      <div className="relative order-1 h-56 sm:h-72 lg:order-2 lg:h-auto">
        {movie.backdropUrl ? (
          <>
            <img
              src={movie.backdropUrl}
              alt=""
              loading={first ? 'eager' : 'lazy'}
              className="absolute inset-0 size-full object-cover"
            />
            {/* The photo melts into the sage: leftwards on wide screens, downwards when stacked. */}
            <div
              aria-hidden
              className="absolute inset-0 bg-gradient-to-t from-sage via-sage/20 to-sage/0 lg:bg-gradient-to-r lg:from-sage lg:via-sage/10 lg:to-sage/0"
            />
          </>
        ) : (
          <div className="flex h-full items-center justify-center p-8">
            <MoviePoster
              title={movie.title}
              posterUrl={movie.posterUrl}
              className="w-36 rotate-2 rounded-2xl shadow-2xl ring-8 ring-surface sm:w-48 lg:w-60"
            />
          </div>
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
      <div className="flex items-center justify-end gap-2 px-6 pb-6 sm:px-8">
        <p className="mr-2 rounded-full bg-surface/90 px-3 py-1.5 text-sm text-cream/70 tabular-nums">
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
        className={`animate-pulse rounded-[2rem] bg-sage/40 ${HERO_HEIGHT}`}
      />
    );
  } else if (error) {
    body = (
      <div className="py-16">
        <ErrorState error={error} onRetry={() => void refetch()} />
      </div>
    );
  } else if (!movies || movies.length === 0) {
    body = (
      <div className="py-16">
        <EmptyState title="Chưa có phim mới" />
      </div>
    );
  } else {
    body = (
      <>
        <Carousel aria-label="Phim mới nhất" setApi={setApi} opts={{ align: 'start' }}>
          <CarouselContent className="ml-0 rounded-[2rem]">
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
    <section
      aria-labelledby="phim-moi"
      className="mx-auto max-w-7xl scroll-mt-24 px-4 pt-2 sm:px-6"
    >
      <h2 id="phim-moi" className="sr-only">
        Phim mới nhất
      </h2>
      <div className="relative">{body}</div>
    </section>
  );
}
