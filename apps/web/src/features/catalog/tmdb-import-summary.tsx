import type { TmdbImportReport } from '@ticketify/shared';

/** Result of "Import từ TMDB": the counts, then the movies an admin should look at. */
export function TmdbImportSummary({ report }: { report: TmdbImportReport }) {
  const review = report.movies.filter((movie) => movie.needsReview);
  return (
    <div
      role="status"
      className="mb-4 space-y-2 rounded-xl border border-line/10 bg-surface px-4 py-3 text-sm text-cream"
    >
      <p className="font-medium">
        Import từ TMDB{report.dryRun ? ' (chạy thử)' : ''}: thêm {report.created}, cập nhật{' '}
        {report.updated}, bỏ qua {report.skipped}, lỗi {report.failed.length}.
      </p>
      {review.length > 0 && (
        <p className="text-muted-foreground">
          Chưa có phân loại tuổi Việt Nam, đang để T13, cần kiểm tra:{' '}
          {review.map((movie) => movie.title).join(', ')}.
        </p>
      )}
      {report.failed.length > 0 && (
        <ul className="list-inside list-disc text-destructive">
          {report.failed.map((failure) => (
            <li key={failure.tmdbId}>
              TMDB {failure.tmdbId}: {failure.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
