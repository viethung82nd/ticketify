import { type AdminMovie, AgeRating, MovieStatus } from '@ticketify/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CalendarPlus,
  DownloadCloud,
  Loader2,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { AgeBadge } from '@/components/catalog/movie-card';
import { MoviePoster } from '@/components/catalog/movie-poster';
import { Pagination } from '@/components/catalog/pagination';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import { cn } from '@/lib/utils';
import { FormAlert } from '@/features/auth/auth-card';
import { deleteMovie, importTmdbMovies, setMovieSchedule } from '@/features/catalog/catalog-api';
import { catalogErrorMessage } from '@/features/catalog/catalog-errors';
import { formatDuration, formatReleaseDate, STATUS_LABELS } from '@/features/catalog/movie-labels';
import { TmdbImportSummary } from '@/features/catalog/tmdb-import-summary';
import { catalogKeys, useAdminMovies } from '@/features/catalog/use-catalog';
import { useMovieQuery } from '@/features/catalog/use-movie-query';

const STATUS_TONE: Record<MovieStatus, string> = {
  [MovieStatus.NOW_SHOWING]: 'bg-emerald-500/12 text-emerald-300 ring-emerald-400/25',
  [MovieStatus.COMING_SOON]: 'bg-amber-500/12 text-amber-300 ring-amber-400/25',
  [MovieStatus.ENDED]: 'bg-line/6 text-muted-foreground ring-line/12',
};

function StatusBadge({ status }: { status: MovieStatus }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center rounded-md px-2 text-xs font-medium whitespace-nowrap ring-1',
        STATUS_TONE[status],
      )}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}

/**
 * Open = managers may create showtimes of the movie; locked = no new showtime anywhere. Locking
 * never touches showtimes already made or tickets sold. Only the admin switches it.
 */
function ScheduleLockCell({ movie }: { movie: AdminMovie }) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => setMovieSchedule(movie.id, !movie.scheduleOpen),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: catalogKeys.all }),
  });
  return (
    <div className="flex items-center gap-2">
      <span
        className={cn(
          'inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs font-medium whitespace-nowrap ring-1',
          movie.scheduleOpen
            ? 'bg-emerald-500/12 text-emerald-300 ring-emerald-400/25'
            : 'bg-line/6 text-muted-foreground ring-line/12',
        )}
      >
        {movie.scheduleOpen ? 'Đã mở' : 'Đang khóa'}
      </span>
      <Button
        variant="outline"
        size="sm"
        className="h-7 rounded-lg px-2 text-xs"
        disabled={mutation.isPending}
        onClick={() => mutation.mutate()}
        aria-label={`${movie.scheduleOpen ? 'Khóa' : 'Mở'} xếp lịch phim ${movie.title}`}
      >
        {mutation.isPending ? (
          <Loader2 className="animate-spin" aria-hidden />
        ) : movie.scheduleOpen ? (
          <Lock aria-hidden />
        ) : (
          <LockOpen aria-hidden />
        )}
        {movie.scheduleOpen ? 'Khóa' : 'Mở'}
      </Button>
      {mutation.error && (
        <span role="alert" className="text-xs text-destructive">
          {catalogErrorMessage(mutation.error)}
        </span>
      )}
    </div>
  );
}

function DeleteMovieDialog({ movie, onClose }: { movie: AdminMovie | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (id: string) => deleteMovie(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: catalogKeys.all });
      onClose();
    },
  });

  const handleOpenChange = (open: boolean) => {
    if (open) return;
    mutation.reset();
    onClose();
  };

  return (
    <AlertDialog open={movie !== null} onOpenChange={handleOpenChange}>
      <AlertDialogContent>
        <AlertDialogTitle>Xóa phim?</AlertDialogTitle>
        <AlertDialogDescription>
          Phim <strong className="text-cream">{movie?.title}</strong> và poster của phim sẽ bị xóa
          vĩnh viễn. Chỉ xóa được phim chưa có suất chiếu.
        </AlertDialogDescription>
        <FormAlert message={mutation.error ? catalogErrorMessage(mutation.error) : null} />
        <div className="flex justify-end gap-2 pt-2">
          <AlertDialogCancel asChild>
            <Button variant="outline" className="rounded-xl">
              Hủy
            </Button>
          </AlertDialogCancel>
          {/* Not AlertDialogAction: it would close the dialog before the result is known. */}
          <Button
            variant="destructive"
            className="rounded-xl"
            disabled={mutation.isPending}
            onClick={() => movie && mutation.mutate(movie.id)}
          >
            {mutation.isPending && <Loader2 className="animate-spin" aria-hidden />}
            Xóa phim
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function AdminMoviesPage() {
  const [query, update] = useMovieQuery();
  const { data, isPending, error, refetch, isFetching } = useAdminMovies(query);
  const [toDelete, setToDelete] = useState<AdminMovie | null>(null);
  const [search, setSearch] = useState(query.q ?? '');
  const queryClient = useQueryClient();
  const tmdbImport = useMutation({
    mutationFn: () => importTmdbMovies({}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: catalogKeys.all }),
  });

  return (
    <AdminShell
      title="Quản lý phim"
      description="Mọi trạng thái, mới khởi chiếu trước."
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="h-10 rounded-xl px-4 font-semibold"
            disabled={tmdbImport.isPending}
            onClick={() => tmdbImport.mutate()}
          >
            {tmdbImport.isPending ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <DownloadCloud aria-hidden />
            )}
            Import từ TMDB
          </Button>
          <Button asChild className="h-10 rounded-xl px-4 font-semibold">
            <Link to="/admin/movies/new">
              <Plus aria-hidden />
              Thêm phim
            </Link>
          </Button>
        </div>
      }
    >
      {tmdbImport.data && <TmdbImportSummary report={tmdbImport.data} />}
      {tmdbImport.error && (
        <div className="mb-4">
          <FormAlert message={catalogErrorMessage(tmdbImport.error)} />
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <form
          role="search"
          className="flex min-w-64 flex-1 gap-2 lg:max-w-md"
          onSubmit={(e) => {
            e.preventDefault();
            update({ q: search.trim() || undefined, page: undefined });
          }}
        >
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên phim hoặc slug…"
            aria-label="Tìm phim theo tên hoặc slug"
          />
          <Button type="submit" variant="outline" className="h-11 rounded-xl px-4">
            Tìm
          </Button>
        </form>
        <Select
          aria-label="Lọc theo trạng thái"
          className="w-auto"
          value={query.status ?? ''}
          onChange={(e) =>
            update({
              status: (e.target.value || undefined) as MovieStatus | undefined,
              page: undefined,
            })
          }
        >
          <option value="">Mọi trạng thái</option>
          {Object.values(MovieStatus).map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Lọc theo xếp lịch"
          className="w-auto"
          value={query.scheduleOpen ?? ''}
          onChange={(e) =>
            update({
              scheduleOpen: (e.target.value || undefined) as 'true' | 'false' | undefined,
              page: undefined,
            })
          }
        >
          <option value="">Xếp lịch: tất cả</option>
          <option value="true">Đã mở</option>
          <option value="false">Đang khóa</option>
        </Select>
        <Select
          aria-label="Lọc theo độ tuổi"
          className="w-auto"
          value={query.ageRating ?? ''}
          onChange={(e) =>
            update({
              ageRating: (e.target.value || undefined) as AgeRating | undefined,
              page: undefined,
            })
          }
        >
          <option value="">Mọi độ tuổi</option>
          {Object.values(AgeRating).map((rating) => (
            <option key={rating} value={rating}>
              {rating}
            </option>
          ))}
        </Select>
      </div>

      {isPending ? (
        <div role="status" aria-label="Đang tải" className="space-y-2">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-xl bg-line/5" />
          ))}
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        query.q || query.status || query.ageRating || query.scheduleOpen ? (
          <EmptyState title="Không có phim khớp bộ lọc" />
        ) : (
          <EmptyState title="Chưa có phim nào">
            <Link to="/admin/movies/new" className="font-semibold text-brand hover:underline">
              Thêm phim đầu tiên
            </Link>
          </EmptyState>
        )
      ) : (
        <div className="space-y-6">
          <TableScroll label="Danh sách phim" busy={isFetching}>
            <table className="w-full min-w-[1040px] text-left text-sm">
              <caption className="sr-only">Danh sách phim ({data.total})</caption>
              <thead className="border-b border-line/10 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="w-16 px-4 py-3">
                    Poster
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Tên phim
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Thời lượng
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Trạng thái
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Xếp lịch
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Độ tuổi
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Khởi chiếu
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/5">
                {data.items.map((movie) => (
                  <tr key={movie.id} className="hover:bg-line/[0.03]">
                    <td className="px-4 py-2.5">
                      <MoviePoster
                        title={movie.title}
                        posterUrl={movie.posterUrl}
                        size="sm"
                        className="w-10 rounded-md"
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <p className="font-medium text-cream">{movie.title}</p>
                      <p className="text-xs text-muted-foreground">/{movie.slug}</p>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-cream tabular-nums">
                      {formatDuration(movie.duration)}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={movie.status} />
                    </td>
                    <td className="px-4 py-2.5">
                      <ScheduleLockCell movie={movie} />
                    </td>
                    <td className="px-4 py-2.5">
                      <AgeBadge rating={movie.ageRating} />
                    </td>
                    <td className="px-4 py-2.5 text-cream tabular-nums">
                      {formatReleaseDate(movie.releaseDate)}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex justify-end gap-1">
                        {movie.status !== MovieStatus.ENDED && movie.scheduleOpen && (
                          <Button
                            asChild
                            variant="ghost"
                            size="icon-sm"
                            className="rounded-lg"
                            title="Tạo suất chiếu"
                          >
                            <Link
                              to={`/admin/showtimes/new?movieId=${movie.id}`}
                              aria-label={`Tạo suất chiếu cho ${movie.title}`}
                            >
                              <CalendarPlus aria-hidden />
                            </Link>
                          </Button>
                        )}
                        <Button asChild variant="ghost" size="sm" className="rounded-lg">
                          <Link to={`/admin/movies/${movie.id}/edit`}>
                            <Pencil aria-hidden />
                            Sửa
                          </Link>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="rounded-lg text-destructive hover:text-destructive"
                          onClick={() => setToDelete(movie)}
                        >
                          <Trash2 aria-hidden />
                          Xóa
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPageChange={(page) => update({ page })}
          />
        </div>
      )}

      <DeleteMovieDialog movie={toDelete} onClose={() => setToDelete(null)} />
    </AdminShell>
  );
}
