import type { Movie } from '@ticketify/shared';
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  ShieldCheck,
  Tag,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { HeaderSearch } from '@/components/layout/header-search';
import {
  Carousel,
  type CarouselApi,
  CarouselContent,
  CarouselItem,
} from '@/components/ui/carousel';
import {
  formatDuration,
  formatReleaseDate,
  releaseYear,
  STATUS_LABELS,
} from '@/features/catalog/movie-labels';
import { useMovies } from '@/features/catalog/use-catalog';
import { prefersReducedMotion } from '@/lib/motion';
import { useCarouselPosition } from './use-carousel-position';

/** The newest releases, coming or showing (the public list hides ENDED). */
const LATEST_QUERY = { pageSize: 10 };

/** Fixed on wide screens, so the search card at the bottom left never runs into the title. */
const HERO_HEIGHT = 'min-h-[640px] lg:h-[720px]';

const ARROW =
  'flex size-10 items-center justify-center rounded-full text-cream transition-[background-color,transform] hover:bg-white/70 active:scale-95 disabled:pointer-events-none disabled:opacity-40';

/** `7` → `07`. */
const twoDigits = (n: number) => String(n).padStart(2, '0');

function Stat({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 px-2">
      <dt className="order-2 text-xs text-muted-foreground">{label}</dt>
      <dd className="order-1 flex flex-col items-center gap-1.5 text-sm font-medium tabular-nums">
        <span className="text-brand">{icon}</span>
        {children}
      </dd>
    </div>
  );
}

/** The glass card at the bottom right of a slide: the film in brief and the way to book it. */
function DetailCard({ movie }: { movie: Movie }) {
  return (
    <div className="glass w-full self-end rounded-[1.75rem] p-5 text-cream sm:w-[23rem]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-xl font-semibold">{movie.title}</p>
          {movie.genres.length > 0 && (
            <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
              <Tag className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{movie.genres.map((g) => g.name).join(', ')}</span>
            </p>
          )}
        </div>
        <Link
          to={`/movies?status=${movie.status}`}
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-raised shadow-card transition-transform outline-none hover:scale-105 focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ArrowUpRight className="size-4" aria-hidden />
          <span className="sr-only">Xem phim {STATUS_LABELS[movie.status].toLowerCase()}</span>
        </Link>
      </div>
      <dl className="mt-5 grid grid-cols-3 divide-x divide-line/10 rounded-2xl bg-white/55 py-3 text-center">
        <Stat icon={<Clock className="size-4" aria-hidden />} label="Thời lượng">
          {formatDuration(movie.duration)}
        </Stat>
        <Stat icon={<ShieldCheck className="size-4" aria-hidden />} label="Độ tuổi">
          {movie.ageRating}
        </Stat>
        <Stat icon={<CalendarDays className="size-4" aria-hidden />} label="Khởi chiếu">
          {formatReleaseDate(movie.releaseDate)}
        </Stat>
      </dl>
      <Link
        to={`/movies/${movie.slug}`}
        aria-label={`Đặt vé ${movie.title}`}
        className="mt-4 flex h-12 items-center justify-center gap-2 rounded-full bg-brand text-sm font-semibold text-brand-foreground transition-[background-color,transform] outline-none hover:bg-brand/90 focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.98]"
      >
        Đặt vé
        <ArrowRight className="size-4" aria-hidden />
      </Link>
    </div>
  );
}

/**
 * One film as the first screen: its backdrop edge to edge in a rounded frame, an indigo dusk over
 * the left so the white title reads on any photo, and the detail card floating at the bottom right.
 */
function HeroSlide({ movie, first }: { movie: Movie; first: boolean }) {
  const image = movie.backdropUrl ?? movie.posterUrl;
  return (
    <article
      className={`relative isolate flex overflow-hidden rounded-[2rem] bg-brand ${HERO_HEIGHT}`}
    >
      {image && (
        <img
          src={image}
          alt=""
          loading={first ? 'eager' : 'lazy'}
          className="absolute inset-0 -z-10 size-full object-cover"
        />
      )}
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-gradient-to-t from-[#232246]/75 via-[#232246]/30 to-[#232246]/10 lg:bg-gradient-to-r lg:from-[#232246]/80 lg:via-[#232246]/35 lg:to-transparent"
      />
      <div className="flex w-full flex-col justify-between gap-8 p-5 pt-20 sm:p-10 sm:pt-24 lg:pt-16 lg:pl-12">
        <div className="max-w-xl space-y-5 text-white">
          <p className="flex items-center gap-3 text-xs font-medium tracking-[0.2em] text-white/90 uppercase">
            {STATUS_LABELS[movie.status]} · {releaseYear(movie.releaseDate)}
            <span aria-hidden className="h-px w-12 bg-white/70" />
          </p>
          <div className="space-y-2">
            <h3 className="line-clamp-3 text-4xl leading-[1.08] font-semibold tracking-[-0.02em] sm:text-6xl">
              {movie.title}
            </h3>
            {movie.originalTitle && <p className="text-lg text-white/85">{movie.originalTitle}</p>}
          </div>
          {movie.synopsis && (
            <p className="line-clamp-3 max-w-md text-base leading-relaxed text-white/85 lg:line-clamp-2">
              {movie.synopsis}
            </p>
          )}
        </div>
        <DetailCard movie={movie} />
      </div>
    </article>
  );
}

/** "01 / 10" and the two arrows, in a glass pill at the top right of the hero. */
function Toolbar({ api }: { api: CarouselApi }) {
  const { current, total, canPrev, canNext } = useCarouselPosition(api);
  if (total < 2) return null;
  return (
    <div className="glass absolute top-5 right-5 flex items-center gap-1 rounded-full p-1 sm:top-8 sm:right-8">
      <p className="px-3 text-sm text-muted-foreground tabular-nums">
        <span className="sr-only">Đang xem </span>
        <span className="font-medium text-cream">{twoDigits(current)}</span> / {twoDigits(total)}
      </p>
      <button
        type="button"
        className={`max-sm:hidden ${ARROW}`}
        disabled={!canPrev}
        onClick={() => api?.scrollPrev(prefersReducedMotion())}
      >
        <ChevronLeft className="size-4" aria-hidden />
        <span className="sr-only">Phim mới trước</span>
      </button>
      <button
        type="button"
        className={`max-sm:hidden ${ARROW}`}
        disabled={!canNext}
        onClick={() => api?.scrollNext(prefersReducedMotion())}
      >
        <ChevronRight className="size-4" aria-hidden />
        <span className="sr-only">Phim mới tiếp theo</span>
      </button>
    </div>
  );
}

/**
 * The search card: over the bottom left of the hero on wide screens, under it on narrow ones.
 * The three posters are the next films of the slider.
 */
function SearchCard({ movies, total }: { movies: Movie[]; total: number }) {
  const thumbs = movies.slice(1, 4).filter((movie) => movie.posterUrl);
  return (
    <div className="glass relative mt-4 rounded-[1.75rem] p-5 text-cream lg:absolute lg:bottom-10 lg:left-12 lg:mt-0 lg:w-[23rem]">
      <p className="text-xl font-semibold">Tìm bộ phim bạn muốn xem</p>
      <HeaderSearch className="mt-4 h-12 bg-surface-raised shadow-card" />
      <div className="mt-4 flex items-center gap-3">
        {thumbs.length > 0 && (
          <div aria-hidden className="flex -space-x-2">
            {thumbs.map((movie) => (
              <img
                key={movie.id}
                src={movie.posterUrl ?? undefined}
                alt=""
                loading="lazy"
                className="size-11 rounded-xl object-cover ring-2 ring-white"
              />
            ))}
          </div>
        )}
        <p className="leading-tight">
          <span className="block text-lg font-semibold tabular-nums">{total}+</span>
          <span className="text-xs text-muted-foreground">phim đang và sắp chiếu</span>
        </p>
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
        className={`animate-pulse rounded-[2rem] bg-white/40 ${HERO_HEIGHT}`}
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
        <SearchCard movies={movies} total={data.total} />
      </>
    );
  }

  return (
    <section
      aria-labelledby="phim-moi"
      className="mx-auto max-w-7xl scroll-mt-24 px-3 pt-4 sm:px-6"
    >
      <h2 id="phim-moi" className="sr-only">
        Phim mới nhất
      </h2>
      <div className="relative">{body}</div>
    </section>
  );
}
