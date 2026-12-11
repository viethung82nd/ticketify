import {
  ChevronLeft,
  Clock,
  Globe,
  type LucideIcon,
  MessageSquareText,
  Tag,
  UserRound,
} from 'lucide-react';
import { type Movie, trailerEmbedUrl } from '@ticketify/shared';
import { type ReactNode, useEffect, useRef } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { AgeBadge } from '@/components/catalog/movie-card';
import { MoviePoster } from '@/components/catalog/movie-poster';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { MovieSchedule } from '@/components/schedule/movie-schedule';
import { Button } from '@/components/ui/button';
import { errorCodeOf } from '@/features/catalog/catalog-errors';
import {
  AGE_RATING_LABELS,
  formatDuration,
  formatReleaseDate,
  STATUS_LABELS,
} from '@/features/catalog/movie-labels';
import { useMovie } from '@/features/catalog/use-catalog';
import { MovieReviewsSection } from '@/features/reviews/movie-reviews';
import { longDayLabel } from '@/lib/cinema-time';
import { scrollBehavior } from '@/lib/motion';
import { usePageTitle } from '@/lib/page-title';
import { BookingPanel } from '@/pages/booking-page';

/** One line of the facts beside the poster: an icon, then the value. */
function InfoLine({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <Icon className="mt-1 size-5 shrink-0 text-brand" strokeWidth={1.75} aria-hidden />
      <span>{children}</span>
    </li>
  );
}

/**
 * The movie's backdrop across the top of the page, faint and fading out downwards (a mask, so it
 * melts into the sky behind the page whatever its colour there); the ink text over it stays legible.
 */
function Backdrop({ url }: { url: string }) {
  return (
    <div aria-hidden className="absolute inset-x-0 top-0 -z-10 h-[32rem] overflow-hidden">
      <img
        src={url}
        alt=""
        className="size-full object-cover opacity-15 [mask-image:linear-gradient(to_bottom,black,transparent)]"
      />
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div
      role="status"
      aria-label="Đang tải phim"
      className="grid gap-8 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-12"
    >
      <div className="aspect-[2/3] animate-pulse rounded-3xl bg-line/5" />
      <div className="space-y-4">
        <div className="h-12 w-2/3 animate-pulse rounded bg-line/10" />
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-6 w-1/2 animate-pulse rounded bg-line/5" />
        ))}
      </div>
    </div>
  );
}

/** "Mô tả": director, cast, release and end dates, as "Label: value" lines. */
function MovieDescription({ movie }: { movie: Movie }) {
  const rows: [string, string][] = [];
  if (movie.director) rows.push(['Đạo diễn', movie.director]);
  if (movie.cast.length > 0) rows.push(['Diễn viên', movie.cast.join(', ')]);
  rows.push(['Khởi chiếu', longDayLabel(movie.releaseDate)]);
  if (movie.endDate) rows.push(['Chiếu đến', formatReleaseDate(movie.endDate)]);
  return (
    <section aria-labelledby="mo-ta" className="space-y-3">
      <h2 id="mo-ta" className="text-2xl font-semibold tracking-[-0.01em] text-cream">
        Mô tả
      </h2>
      <dl className="space-y-1.5 leading-relaxed text-cream">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="inline font-semibold">{label}: </dt>
            <dd className="inline">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Embedded YouTube/Vimeo player; a link we cannot embed is shown as a plain link. */
function MovieTrailer({ title, url }: { title: string; url: string | null }) {
  if (!url) return null;
  const embed = trailerEmbedUrl(url);
  return (
    <section aria-labelledby="trailer" className="mt-16 max-w-3xl space-y-3">
      <h2 id="trailer" className="text-2xl font-semibold tracking-[-0.01em] text-cream">
        Trailer
      </h2>
      {embed ? (
        <div className="aspect-video overflow-hidden rounded-xl border border-line/8 bg-black">
          <iframe
            src={embed}
            title={`Trailer ${title}`}
            className="size-full"
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            allow="encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        </div>
      ) : (
        <a href={url} target="_blank" rel="noreferrer noopener" className="text-brand underline">
          Xem trailer
        </a>
      )}
    </section>
  );
}

/**
 * The movie page, which is also where tickets are booked: the film (poster, facts, description,
 * synopsis), its trailer, "Lịch chiếu" by day and cinema, and — once a time is picked
 * (`?showtime=`) — the seat map, food and drinks and the order bar right under the schedule.
 */
export function MovieDetailPage() {
  const { slug = '' } = useParams();
  const [params] = useSearchParams();
  const showtimeId = params.get('showtime');
  const bookingRef = useRef<HTMLElement>(null);
  const { data: movie, isPending, error, refetch } = useMovie(slug);
  usePageTitle(
    movie?.title ?? (errorCodeOf(error) === 'MOVIE_NOT_FOUND' ? 'Không tìm thấy phim' : undefined),
  );
  const loadedId = movie?.id;

  // A time was picked (or the page opened on one, back from signing in): go to its seat map.
  useEffect(() => {
    if (!showtimeId || !loadedId) return;
    bookingRef.current?.focus({ preventScroll: true });
    bookingRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  }, [showtimeId, loadedId]);

  let body: ReactNode;
  if (isPending) {
    body = <DetailSkeleton />;
  } else if (errorCodeOf(error) === 'MOVIE_NOT_FOUND') {
    body = (
      <EmptyState title="Không tìm thấy phim">
        <p>Phim này không tồn tại hoặc đã bị gỡ.</p>
        <Button asChild variant="outline" className="mt-4">
          <Link to="/movies">Xem danh sách phim</Link>
        </Button>
      </EmptyState>
    );
  } else if (error || !movie) {
    body = <ErrorState error={error} onRetry={() => void refetch()} />;
  } else {
    body = (
      <>
        <div className="grid gap-8 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-12">
          <div className="relative self-start">
            <MoviePoster
              title={movie.title}
              posterUrl={movie.posterUrl}
              className="rounded-3xl shadow-card ring-4 ring-white/70"
            />
            <AgeBadge
              rating={movie.ageRating}
              className="absolute top-4 left-4 h-7 px-2.5 text-sm"
            />
          </div>
          <div className="space-y-8">
            <div className="space-y-5">
              <div className="space-y-2">
                <p className="text-sm font-medium text-muted-foreground">
                  {STATUS_LABELS[movie.status]}
                </p>
                <h1 className="text-4xl leading-[1.08] font-semibold tracking-[-0.02em] text-cream sm:text-5xl">
                  {movie.title} <span className="text-muted-foreground">({movie.ageRating})</span>
                </h1>
                {movie.originalTitle && (
                  <p className="text-lg text-muted-foreground">{movie.originalTitle}</p>
                )}
              </div>
              <ul className="space-y-3 text-lg text-cream">
                {movie.genres.length > 0 && (
                  <InfoLine icon={Tag}>
                    <span className="sr-only">Thể loại: </span>
                    {movie.genres.map((genre, index) => (
                      <span key={genre.id}>
                        {index > 0 && ', '}
                        <Link
                          to={`/movies?genre=${genre.slug}`}
                          className="rounded-sm underline-offset-4 outline-none hover:text-brand hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          {genre.name}
                        </Link>
                      </span>
                    ))}
                  </InfoLine>
                )}
                <InfoLine icon={Clock}>
                  <span className="sr-only">Thời lượng: </span>
                  {formatDuration(movie.duration)}
                </InfoLine>
                {movie.language && (
                  <InfoLine icon={Globe}>
                    <span className="sr-only">Ngôn ngữ: </span>
                    {movie.language}
                  </InfoLine>
                )}
                {movie.subtitle && (
                  <InfoLine icon={MessageSquareText}>
                    <span className="sr-only">Phụ đề: </span>
                    {movie.subtitle}
                  </InfoLine>
                )}
                <InfoLine icon={UserRound}>
                  <mark className="rounded-md bg-peach/70 px-1.5 text-cream">
                    {AGE_RATING_LABELS[movie.ageRating]}
                  </mark>
                </InfoLine>
              </ul>
            </div>
            <MovieDescription movie={movie} />
            {movie.synopsis && (
              <section aria-labelledby="noi-dung" className="space-y-3">
                <h2 id="noi-dung" className="text-2xl font-semibold tracking-[-0.01em] text-cream">
                  Nội dung phim
                </h2>
                <p className="leading-relaxed whitespace-pre-line text-muted-foreground">
                  {movie.synopsis}
                </p>
              </section>
            )}
          </div>
        </div>

        <MovieTrailer title={movie.title} url={movie.trailerUrl} />

        <section aria-labelledby="lich-chieu" className="mt-20 space-y-8">
          <h2
            id="lich-chieu"
            className="text-center text-3xl font-semibold tracking-[-0.02em] text-cream sm:text-4xl"
          >
            Lịch chiếu
          </h2>
          <MovieSchedule movieId={movie.id} />
        </section>

        {showtimeId && (
          <section
            ref={bookingRef}
            id="dat-ve"
            tabIndex={-1}
            data-focus-target
            aria-label="Chọn ghế và đặt vé"
            className="mt-20 scroll-mt-24 outline-none"
          >
            <BookingPanel key={showtimeId} showtimeId={showtimeId} />
          </section>
        )}

        <MovieReviewsSection slug={movie.slug} />
      </>
    );
  }

  return (
    <section className="relative isolate">
      {movie?.backdropUrl && <Backdrop url={movie.backdropUrl} />}
      <div className="mx-auto max-w-7xl px-4 pt-8 sm:px-6">
        <Link
          to="/movies"
          className="mb-6 inline-flex items-center gap-1 rounded-lg text-sm text-muted-foreground hover:text-cream"
        >
          <ChevronLeft className="size-4" aria-hidden />
          Tất cả phim
        </Link>
        {body}
      </div>
    </section>
  );
}
