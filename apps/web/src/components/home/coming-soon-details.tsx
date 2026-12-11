import type { Movie } from '@ticketify/shared';
import { ArrowRight, CalendarClock, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { Link } from 'react-router';
import { MoviePoster } from '@/components/catalog/movie-poster';
import {
  AGE_RATING_LABELS,
  formatDuration,
  formatReleaseDate,
} from '@/features/catalog/movie-labels';
import { useMovieShowtimeDates } from '@/features/showtimes/showtimes-api';
import { longDayLabel } from '@/lib/cinema-time';

/**
 * Whether the film can be booked yet. A coming film usually has no showtime, but it may already
 * have some (early screenings, or a status not yet moved on): then say so, not "no schedule".
 */
function ScheduleNotice({ movie }: { movie: Movie }) {
  const dates = useMovieShowtimeDates(movie.id);
  if (dates.isPending) {
    return (
      <div
        role="status"
        aria-label="Đang kiểm tra lịch chiếu"
        className="h-[4.5rem] animate-pulse rounded-2xl bg-line/5"
      />
    );
  }
  // Unknown is not "none": on an error, claim nothing.
  if (dates.isError) return null;
  const first = dates.data.dates[0];
  return (
    <div role="status" className="flex gap-3 rounded-2xl bg-peach/35 p-4 text-sm text-cream">
      <CalendarClock className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden />
      {first ? (
        <div className="space-y-0.5">
          <p className="font-semibold">Đã có lịch chiếu từ {longDayLabel(first)}</p>
          <p>Mở trang phim để chọn suất và đặt vé.</p>
        </div>
      ) : (
        <div className="space-y-0.5">
          <p className="font-semibold">Phim chưa có lịch chiếu</p>
          <p>
            Dự kiến khởi chiếu {formatReleaseDate(movie.releaseDate)}. Lịch chiếu sẽ có trên trang
            phim khi rạp mở bán vé.
          </p>
        </div>
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: string }) {
  return (
    <div className="rounded-2xl bg-sunken/60 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium text-cream tabular-nums">{children}</dd>
    </div>
  );
}

/**
 * "Xem thêm" on a coming film: a dialog with the film in brief and whether it has a schedule yet,
 * without leaving the home page. The full page is one link away.
 */
export function ComingSoonDetails({ movie, className }: { movie: Movie; className?: string }) {
  return (
    <Dialog.Root>
      <Dialog.Trigger className={className}>
        Xem thêm<span className="sr-only"> về {movie.title}</span>
        <ArrowRight className="size-4" aria-hidden />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-(--overlay) backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          // No synopsis, no description: tell Radix so (it warns otherwise).
          {...(movie.synopsis ? {} : { 'aria-describedby': undefined })}
          className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100svh-2rem)] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 space-y-5 overflow-y-auto rounded-[2rem] bg-surface-raised p-5 shadow-2xl outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 sm:p-7"
        >
          <div className="grid gap-5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-6">
            <MoviePoster
              title={movie.title}
              posterUrl={movie.posterUrl}
              className="w-32 rounded-2xl shadow-card sm:w-full"
            />
            <div className="min-w-0 space-y-4">
              <div className="space-y-1 pr-10">
                <Dialog.Title className="text-2xl leading-tight font-semibold tracking-[-0.01em] text-cream">
                  {movie.title}
                </Dialog.Title>
                {movie.originalTitle && (
                  <p className="text-muted-foreground">{movie.originalTitle}</p>
                )}
              </div>
              {movie.genres.length > 0 && (
                <ul aria-label="Thể loại" className="flex flex-wrap gap-1.5">
                  {movie.genres.map((genre) => (
                    <li
                      key={genre.id}
                      className="rounded-full bg-sky/40 px-3 py-1 text-xs font-medium text-cream"
                    >
                      {genre.name}
                    </li>
                  ))}
                </ul>
              )}
              <dl className="grid gap-2 sm:grid-cols-3">
                <Fact label="Khởi chiếu">{formatReleaseDate(movie.releaseDate)}</Fact>
                <Fact label="Thời lượng">{formatDuration(movie.duration)}</Fact>
                <Fact label="Độ tuổi">{AGE_RATING_LABELS[movie.ageRating]}</Fact>
              </dl>
              {movie.synopsis && (
                <Dialog.Description className="line-clamp-5 text-sm leading-relaxed text-muted-foreground">
                  {movie.synopsis}
                </Dialog.Description>
              )}
            </div>
          </div>

          <ScheduleNotice movie={movie} />

          <div className="flex flex-wrap justify-end gap-2">
            <Dialog.Close className="h-11 rounded-full px-5 text-sm font-medium text-cream transition-colors outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50">
              Đóng
            </Dialog.Close>
            <Link
              to={`/movies/${movie.slug}`}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-brand px-6 text-sm font-semibold text-brand-foreground transition-colors outline-none hover:bg-brand/90 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Trang phim
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>

          <Dialog.Close
            aria-label="Đóng"
            className="absolute top-4 right-4 flex size-10 items-center justify-center rounded-full text-cream transition-colors outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <X className="size-5" aria-hidden />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
