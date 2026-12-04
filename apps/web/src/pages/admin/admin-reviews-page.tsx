import { type AdminReview, ReviewStatus } from '@ticketify/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AdminShell } from '@/components/admin/admin-shell';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { moderateReview, reviewKeys, useAdminReviews } from '@/features/reviews/reviews-api';
import { cinemaDate } from '@/lib/cinema-time';

const TABS: { status: ReviewStatus; label: string }[] = [
  { status: ReviewStatus.PENDING, label: 'Chờ duyệt' },
  { status: ReviewStatus.VISIBLE, label: 'Đang hiện' },
  { status: ReviewStatus.HIDDEN, label: 'Đã ẩn' },
];

function ReviewRow({ review }: { review: AdminReview }) {
  const queryClient = useQueryClient();
  const set = useMutation({
    mutationFn: (status: ReviewStatus) => moderateReview(review.id, status),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: reviewKeys.all }),
  });
  return (
    <li className="space-y-2 rounded-2xl border border-white/10 bg-surface p-4">
      <p className="text-sm text-muted-foreground">
        <span className="font-semibold text-cream">{review.movieTitle}</span> · {review.author} ·{' '}
        {review.rating}★ · {cinemaDate(review.createdAt)}
      </p>
      {review.content && <p className="text-sm whitespace-pre-line text-cream">{review.content}</p>}
      <div className="flex gap-2">
        {review.status !== ReviewStatus.VISIBLE && (
          <Button
            size="sm"
            className="rounded-lg"
            disabled={set.isPending}
            onClick={() => set.mutate(ReviewStatus.VISIBLE)}
          >
            Hiện
          </Button>
        )}
        {review.status !== ReviewStatus.HIDDEN && (
          <Button
            size="sm"
            variant="outline"
            className="rounded-lg"
            disabled={set.isPending}
            onClick={() => set.mutate(ReviewStatus.HIDDEN)}
          >
            Ẩn
          </Button>
        )}
      </div>
    </li>
  );
}

/** `/admin/reviews` (UC-C06): reviews held by the banned-word filter, and hiding others. */
export function AdminReviewsPage() {
  const [status, setStatus] = useState<ReviewStatus>(ReviewStatus.PENDING);
  const { data, isPending, error, refetch } = useAdminReviews(status);
  return (
    <AdminShell
      title="Đánh giá phim"
      description="Đánh giá có từ ngữ bị chặn chờ duyệt ở đây. Chỉ đánh giá đang hiện mới được tính vào điểm phim."
    >
      <div role="tablist" aria-label="Trạng thái" className="mb-4 flex gap-2">
        {TABS.map((tab) => (
          <Button
            key={tab.status}
            role="tab"
            aria-selected={status === tab.status}
            variant={status === tab.status ? 'default' : 'outline'}
            className="rounded-full"
            onClick={() => setStatus(tab.status)}
          >
            {tab.label}
          </Button>
        ))}
      </div>
      {isPending ? (
        <div
          role="status"
          aria-label="Đang tải"
          className="h-48 animate-pulse rounded-2xl bg-white/5"
        />
      ) : !data ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState title="Không có đánh giá nào" />
      ) : (
        <ul className="space-y-3">
          {data.items.map((review) => (
            <ReviewRow key={`${review.id}:${review.updatedAt}`} review={review} />
          ))}
        </ul>
      )}
    </AdminShell>
  );
}
