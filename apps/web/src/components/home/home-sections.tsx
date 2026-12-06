import { MovieStatus } from '@ticketify/shared';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router';
import { MovieCarousel } from '@/components/catalog/movie-carousel';
import { MovieShowtimeCard } from '@/components/catalog/movie-showtime-card';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { SectionPanel } from '@/components/layout/section-panel';
import { useMovies } from '@/features/catalog/use-catalog';

/** "Xem tất cả" link to the movie list on one status tab. */
function SeeAll({ status }: { status: MovieStatus }) {
  return (
    <Link
      to={`/movies?status=${status}`}
      className="flex items-center gap-1 rounded-md text-sm font-medium text-cream underline-offset-4 transition-colors hover:text-brand"
    >
      Xem tất cả <ArrowRight className="size-4 text-muted-foreground" aria-hidden />
    </Link>
  );
}

/** One status as a carousel: the 12 newest releases, same order as /movies. */
function StatusCarousel({
  id,
  status,
  title,
  description,
  empty,
}: {
  id: string;
  status: MovieStatus;
  title: string;
  description: string;
  empty: string;
}) {
  const { data, isPending, error, refetch } = useMovies({ status, pageSize: 12 });

  return (
    <div className="mx-auto max-w-7xl px-4 pt-16 sm:px-6">
      <SectionPanel
        id={id}
        title={title}
        description={description}
        action={<SeeAll status={status} />}
      >
        <MovieCarousel
          label={title}
          movies={data?.items}
          isPending={isPending}
          error={error}
          onRetry={() => void refetch()}
          empty={empty}
        />
      </SectionPanel>
    </div>
  );
}

/** Now showing, each movie as a card with its next days' showtimes. */
export function NowShowing() {
  const { data, isPending, error, refetch } = useMovies({
    status: MovieStatus.NOW_SHOWING,
    pageSize: 6,
  });
  const movies = data?.items ?? [];

  let body;
  if (isPending) {
    body = (
      <div
        role="status"
        aria-label="Đang tải phim đang chiếu"
        className="grid gap-6 lg:grid-cols-2"
      >
        {[0, 1].map((i) => (
          <div key={i} className="h-96 animate-pulse rounded-3xl bg-line/5" />
        ))}
      </div>
    );
  } else if (error) {
    body = <ErrorState error={error} onRetry={() => void refetch()} />;
  } else if (movies.length === 0) {
    body = <EmptyState title="Hiện chưa có phim đang chiếu. Hãy quay lại sau nhé." />;
  } else {
    body = (
      <div className="grid gap-6 lg:grid-cols-2">
        {movies.map((movie) => (
          <MovieShowtimeCard key={movie.id} movie={movie} />
        ))}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 pt-16 sm:px-6">
      <SectionPanel
        id="dang-chieu"
        title="Đang chiếu"
        description="Chọn giờ chiếu để chọn ghế ngay"
        action={<SeeAll status={MovieStatus.NOW_SHOWING} />}
      >
        {body}
      </SectionPanel>
    </div>
  );
}

export function ComingSoon() {
  return (
    <StatusCarousel
      id="sap-chieu"
      status={MovieStatus.COMING_SOON}
      title="Sắp chiếu"
      description="Xem trước ngày khởi chiếu"
      empty="Chưa có phim nào sắp chiếu."
    />
  );
}
