import { CalendarDays, ChevronLeft, Clock, ShieldCheck } from 'lucide-react';
import { type Movie, trailerEmbedUrl } from '@ticketify/shared';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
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
import { usePageTitle } from '@/lib/page-title';

function Fact({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    // A <dl> may only hold <div>s of <dt>/<dd> (axe definition-list): the icon goes inside the
    // <dt>, placed in the left gutter.
    <div className="relative rounded-xl border border-white/8 bg-surface py-3 pr-4 pl-11">
      <dt className="text-xs text-muted-foreground">
        <span className="absolute top-3.5 left-4 text-muted-foreground">{icon}</span>
        {label}
      </dt>
      <dd className="mt-0.5 font-medium text-cream tabular-nums">{children}</dd>
    </div>
  );
}

/**
 * The movie's backdrop across the top of the page, faded into the background so the text over
 * it keeps its contrast (the image is at 35%, under a navy layer of at least 60%).
 */
function Backdrop({ url }: { url: string }) {
  return (
    <div aria-hidden className="absolute inset-x-0 top-0 -z-10 h-[32rem] overflow-hidden">
      <img src={url} alt="" className="size-full object-cover opacity-35" />
      <div className="absolute inset-0 bg-gradient-to-b from-background/50 via-background/80 to-background" />
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div role="status" aria-label="Đang tải phim" className="grid gap-8 md:grid-cols-[280px_1fr]">
      <div className="aspect-[2/3] animate-pulse rounded-xl bg-white/5" />
      <div className="space-y-4">
        <div className="h-10 w-2/3 animate-pulse rounded bg-white/10" />
        <div className="h-5 w-1/3 animate-pulse rounded bg-white/5" />
        <div className="grid gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-xl bg-white/5" />
          ))}
        </div>
      </div>
    </div>
  );
}

/** Director, cast, language and end date (UC-A03); renders nothing when none is known. */
function MovieCredits({ movie }: { movie: Movie }) {
  const rows: [string, string][] = [];
  if (movie.director) rows.push(['Đạo diễn', movie.director]);
  if (movie.cast.length > 0) rows.push(['Diễn viên', movie.cast.join(', ')]);
  if (movie.language) rows.push(['Ngôn ngữ', movie.language]);
  if (movie.subtitle) rows.push(['Phụ đề', movie.subtitle]);
  if (movie.endDate) rows.push(['Chiếu đến', formatReleaseDate(movie.endDate)]);
  if (rows.length === 0) return null;
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-cream">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Embedded YouTube/Vimeo player; a link we cannot embed is shown as a plain link. */
function MovieTrailer({ title, url }: { title: string; url: string | null }) {
  if (!url) return null;
  const embed = trailerEmbedUrl(url);
  return (
    <section aria-labelledby="trailer" className="mt-16 max-w-3xl space-y-3">
      <h2 id="trailer" className="text-2xl font-medium text-cream">
        Trailer
      </h2>
      {embed ? (
        <div className="aspect-video overflow-hidden rounded-xl border border-white/8 bg-black">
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

export function MovieDetailPage() {
  const { slug = '' } = useParams();
  const { data: movie, isPending, error, refetch } = useMovie(slug);
  usePageTitle(
    movie?.title ?? (errorCodeOf(error) === 'MOVIE_NOT_FOUND' ? 'Không tìm thấy phim' : undefined),
  );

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
        <div className="grid gap-8 md:grid-cols-[280px_1fr]">
          <MoviePoster
            title={movie.title}
            posterUrl={movie.posterUrl}
            className="rounded-xl ring-1 ring-white/8"
          />
          <div className="space-y-6">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <AgeBadge rating={movie.ageRating} />
                <span className="text-sm text-cream/80">{STATUS_LABELS[movie.status]}</span>
              </div>
              <div className="space-y-1">
                <h1 className="text-4xl leading-[1.08] font-semibold tracking-[-0.02em] text-cream sm:text-5xl">
                  {movie.title}
                </h1>
                {movie.originalTitle && (
                  <p className="text-lg text-cream/70">{movie.originalTitle}</p>
                )}
              </div>
              {movie.genres.length > 0 && (
                <ul className="flex flex-wrap gap-2" aria-label="Thể loại">
                  {movie.genres.map((genre) => (
                    <li key={genre.id}>
                      <Link
                        to={`/movies?genre=${genre.slug}`}
                        className="flex h-8 items-center rounded-lg border border-white/10 px-3 text-sm text-cream transition-colors hover:bg-white/8"
                      >
                        {genre.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <dl className="grid gap-3 sm:grid-cols-3">
              <Fact
                icon={<Clock className="size-[18px]" strokeWidth={1.5} aria-hidden />}
                label="Thời lượng"
              >
                {formatDuration(movie.duration)}
              </Fact>
              <Fact
                icon={<CalendarDays className="size-[18px]" strokeWidth={1.5} aria-hidden />}
                label="Khởi chiếu"
              >
                {formatReleaseDate(movie.releaseDate)}
              </Fact>
              <Fact
                icon={<ShieldCheck className="size-[18px]" strokeWidth={1.5} aria-hidden />}
                label="Độ tuổi"
              >
                {AGE_RATING_LABELS[movie.ageRating]}
              </Fact>
            </dl>
            <MovieCredits movie={movie} />
          </div>
        </div>

        {movie.synopsis && (
          <section aria-labelledby="noi-dung" className="mt-16 max-w-3xl space-y-3">
            <h2 id="noi-dung" className="text-2xl font-medium text-cream">
              Nội dung
            </h2>
            <p className="leading-relaxed whitespace-pre-line text-muted-foreground">
              {movie.synopsis}
            </p>
          </section>
        )}

        <MovieTrailer title={movie.title} url={movie.trailerUrl} />

        <section aria-labelledby="lich-chieu" className="mt-16 space-y-4">
          <h2 id="lich-chieu" className="text-2xl font-medium text-cream">
            Lịch chiếu
          </h2>
          <MovieSchedule movieId={movie.id} />
        </section>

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
