import { type Movie, MovieStatus } from '@ticketify/shared';
import { ArrowRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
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
  CarouselNext,
  CarouselPrevious,
} from '@/components/ui/carousel';
import { useMovies } from '@/features/catalog/use-catalog';
import { prefersReducedMotion } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { ComingSoonDetails } from './coming-soon-details';
import { useCarouselPosition } from './use-carousel-position';

/** Four posters a view on wide screens, three on tablets, two on phones. */
const ITEM = 'basis-1/2 sm:basis-1/3 lg:basis-1/4';

/** Round arrows beside the posters (not over them), at the height of the poster's middle. */
const ARROW =
  'inset-y-auto top-[36%] my-0 hidden size-11 -translate-y-1/2 border-0 bg-surface-raised text-cream shadow-card hover:bg-surface-raised hover:text-brand disabled:opacity-40 sm:inline-flex';

/** The indigo button under each poster ("Đặt vé", "Xem thêm"). */
const CARD_BUTTON =
  'mt-auto flex h-12 w-full items-center justify-center gap-2 rounded-full bg-brand text-sm font-semibold text-brand-foreground transition-[background-color,transform] outline-none hover:bg-brand/90 focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.98]';

/** A film in the showcase: the poster, the title with its age rating, then `action`. */
function ShowcaseCard({ movie, action }: { movie: Movie; action: ReactNode }) {
  const page = `/movies/${movie.slug}`;
  return (
    <article className="flex h-full flex-col">
      {/* A duplicate of the title link, so hidden from assistive tech. */}
      <Link
        to={page}
        tabIndex={-1}
        aria-hidden
        className="group relative block overflow-hidden rounded-3xl shadow-card ring-4 ring-white/70"
      >
        <MoviePoster
          title={movie.title}
          posterUrl={movie.posterUrl}
          className="rounded-none transition-transform duration-300 ease-(--ease-out) group-hover:scale-[1.03]"
        />
        <AgeBadge rating={movie.ageRating} className="absolute top-3 left-3" />
      </Link>
      <h3 className="my-4 line-clamp-2 text-center text-lg leading-snug font-semibold text-cream">
        <Link
          to={page}
          className="rounded-sm outline-none hover:text-brand focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {movie.title}
        </Link>{' '}
        <span className="text-muted-foreground">({movie.ageRating})</span>
      </h3>
      {action}
    </article>
  );
}

/** One dot per page of the carousel; the current page is a longer indigo bar. */
function PageDots({ api }: { api: CarouselApi }) {
  const { current, total } = useCarouselPosition(api);
  if (total < 2) return null;
  return (
    <div className="mt-8 flex justify-center gap-1">
      {Array.from({ length: total }, (_, index) => {
        const active = index + 1 === current;
        return (
          // A 24 px target around a 10 px dot (WCAG 2.5.8).
          <button
            key={index}
            type="button"
            aria-label={`Trang ${index + 1} / ${total}`}
            aria-current={active ? 'true' : undefined}
            onClick={() => api?.scrollTo(index, prefersReducedMotion())}
            className="group flex h-6 min-w-6 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <span
              aria-hidden
              className={cn(
                'block h-2.5 rounded-full transition-[width,background-color] duration-200 ease-(--ease-out)',
                active ? 'w-7 bg-brand' : 'w-2.5 bg-line/20 group-hover:bg-line/40',
              )}
            />
          </button>
        );
      })}
    </div>
  );
}

/**
 * One status as a poster carousel: the 12 newest films, a page of four at a time with dots under
 * it, then one "Xem tất cả" button to the full list. `action` is each card's button.
 */
function StatusShowcase({
  id,
  status,
  title,
  description,
  empty,
  action,
}: {
  id: string;
  status: MovieStatus;
  title: string;
  description: string;
  empty: string;
  action: (movie: Movie) => ReactNode;
}) {
  const { data, isPending, error, refetch } = useMovies({ status, pageSize: 12 });
  const [api, setApi] = useState<CarouselApi>();
  const movies = data?.items ?? [];
  const name = `phim ${title.toLowerCase()}`;

  let body;
  if (isPending) {
    body = (
      <div
        role="status"
        aria-label={`Đang tải ${name}`}
        className="flex gap-4 overflow-hidden sm:px-14"
      >
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className={`min-w-0 shrink-0 ${ITEM}`}>
            <div className="aspect-[2/3] animate-pulse rounded-3xl bg-line/5" />
            <div className="mx-auto mt-4 h-5 w-3/4 animate-pulse rounded bg-line/10" />
            <div className="mt-4 h-12 animate-pulse rounded-full bg-line/5" />
          </div>
        ))}
      </div>
    );
  } else if (error) {
    body = <ErrorState error={error} onRetry={() => void refetch()} />;
  } else if (movies.length === 0) {
    body = <EmptyState title={empty} />;
  } else {
    body = (
      <div className="sm:px-14">
        <Carousel
          aria-label={`Phim ${title.toLowerCase()}`}
          setApi={setApi}
          opts={{ align: 'start', slidesToScroll: 'auto', containScroll: 'trimSnaps' }}
        >
          <CarouselContent>
            {movies.map((movie, index) => (
              <CarouselItem
                key={movie.id}
                aria-label={`${index + 1} / ${movies.length}`}
                className={ITEM}
              >
                <ShowcaseCard movie={movie} action={action(movie)} />
              </CarouselItem>
            ))}
          </CarouselContent>
          <CarouselPrevious className={`-left-14 ${ARROW}`} />
          <CarouselNext className={`-right-14 ${ARROW}`} />
        </Carousel>
        <PageDots api={api} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 pt-16 sm:px-6">
      <SectionPanel id={id} title={title} description={description}>
        {body}
        <div className="mt-10 flex justify-center">
          <Link
            to={`/movies?status=${status}`}
            className="inline-flex h-12 items-center gap-2 rounded-full border-2 border-brand px-8 text-sm font-semibold text-brand transition-colors outline-none hover:bg-brand hover:text-brand-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Xem tất cả<span className="sr-only"> {name}</span>
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </SectionPanel>
    </div>
  );
}

/** Now showing: each poster books straight from the home page (via the film's schedule). */
export function NowShowing() {
  return (
    <StatusShowcase
      id="dang-chieu"
      status={MovieStatus.NOW_SHOWING}
      title="Đang chiếu"
      description="Chọn phim để xem lịch chiếu và đặt vé"
      empty="Hiện chưa có phim đang chiếu. Hãy quay lại sau nhé."
      action={(movie) => (
        <Link
          to={`/movies/${movie.slug}`}
          aria-label={`Đặt vé ${movie.title}`}
          className={CARD_BUTTON}
        >
          Đặt vé
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      )}
    />
  );
}

/** Coming soon: "Xem thêm" opens the film in brief, with whether it has a schedule yet. */
export function ComingSoon() {
  return (
    <StatusShowcase
      id="sap-chieu"
      status={MovieStatus.COMING_SOON}
      title="Sắp chiếu"
      description="Xem trước những phim sắp khởi chiếu"
      empty="Chưa có phim nào sắp chiếu."
      action={(movie) => <ComingSoonDetails movie={movie} className={CARD_BUTTON} />}
    />
  );
}
