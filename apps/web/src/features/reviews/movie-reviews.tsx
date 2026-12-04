import {
  MOVIE_REVIEW_LIMITS,
  MovieReviewErrorCode,
  type Review,
  ReviewStatus,
} from '@ticketify/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorOf } from '@/lib/api-error';
import { cinemaDate } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';
import {
  createReview,
  reviewKeys,
  updateReview,
  useMovieReviews,
  useMyReview,
} from './reviews-api';

const ERRORS: Record<string, string> = {
  [MovieReviewErrorCode.REVIEW_NOT_ELIGIBLE]:
    'Bạn chỉ đánh giá được sau khi đã xem phim (vé đã soát, hoặc suất đã chiếu xong).',
  [MovieReviewErrorCode.REVIEW_EXISTS]: 'Bạn đã đánh giá phim này. Hãy sửa đánh giá cũ.',
  [MovieReviewErrorCode.TOO_MANY_ATTEMPTS]: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau.',
};

function Stars({ value, size = 'size-4' }: { value: number; size?: string }) {
  return (
    <span className="inline-flex" aria-label={`${value} trên 5 sao`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          aria-hidden
          className={cn(size, n <= Math.round(value) ? 'fill-brand text-brand' : 'text-white/20')}
        />
      ))}
    </span>
  );
}

function ReviewForm({ slug, mine }: { slug: string; mine: Review | null }) {
  const queryClient = useQueryClient();
  const [rating, setRating] = useState(mine?.rating ?? 0);
  const [content, setContent] = useState(mine?.content ?? '');
  const save = useMutation({
    mutationFn: () =>
      mine ? updateReview(slug, { rating, content }) : createReview(slug, { rating, content }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: reviewKeys.all }),
  });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (rating > 0) save.mutate();
  };
  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="space-y-3 rounded-xl border border-white/8 bg-surface p-5"
    >
      <p className="font-semibold text-cream">{mine ? 'Sửa đánh giá của bạn' : 'Viết đánh giá'}</p>
      <div role="radiogroup" aria-label="Số sao" className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={rating === n}
            aria-label={`${n} sao`}
            onClick={() => setRating(n)}
            className="rounded p-0.5"
          >
            <Star
              aria-hidden
              className={cn('size-6', n <= rating ? 'fill-brand text-brand' : 'text-white/30')}
            />
          </button>
        ))}
      </div>
      <Textarea
        value={content}
        maxLength={MOVIE_REVIEW_LIMITS.contentMax}
        onChange={(e) => setContent(e.target.value)}
        aria-label="Nội dung đánh giá"
        placeholder="Cảm nhận của bạn (không bắt buộc)"
      />
      {mine?.status === ReviewStatus.PENDING && (
        <p className="text-sm text-amber-300">Đánh giá đang chờ quản trị viên duyệt.</p>
      )}
      {mine?.status === ReviewStatus.HIDDEN && (
        <p className="text-sm text-muted-foreground">Đánh giá đã bị ẩn khỏi trang phim.</p>
      )}
      {save.error && (
        <p role="alert" className="text-sm text-destructive">
          {ERRORS[apiErrorOf(save.error)?.code ?? ''] ??
            'Không gửi được đánh giá. Vui lòng thử lại.'}
        </p>
      )}
      {save.isSuccess && (
        <p role="status" className="text-sm text-brand">
          Đã lưu đánh giá.
        </p>
      )}
      <Button type="submit" className="rounded-xl" disabled={rating === 0 || save.isPending}>
        {mine ? 'Lưu' : 'Gửi đánh giá'}
      </Button>
    </form>
  );
}

/** Reviews of a movie and, for a viewer (D5), their own form (UC-C06). */
export function MovieReviewsSection({ slug }: { slug: string }) {
  const { data } = useMovieReviews(slug);
  const mine = useMyReview(slug);
  return (
    <section aria-labelledby="danh-gia" className="mt-14 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="danh-gia" className="text-2xl font-semibold text-cream">
          Đánh giá
        </h2>
        {data && data.avgRating !== null && (
          <span className="flex items-center gap-2 text-muted-foreground">
            <Stars value={data.avgRating} />
            <span className="font-semibold text-cream">{data.avgRating.toFixed(1)}</span>
            <span>({data.reviewCount} đánh giá)</span>
          </span>
        )}
      </div>
      {mine.data && (mine.data.review || mine.data.eligible) && (
        <ReviewForm
          key={mine.data.review?.updatedAt ?? 'new'}
          slug={slug}
          mine={mine.data.review}
        />
      )}
      {data && data.items.length === 0 && (
        <p className="text-sm text-muted-foreground">Chưa có đánh giá nào.</p>
      )}
      {data && data.items.length > 0 && (
        <ul className="space-y-3">
          {data.items.map((review) => (
            <li key={review.id} className="rounded-xl border border-white/8 bg-surface p-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold text-cream">{review.author}</span>
                <Stars value={review.rating} size="size-3.5" />
                <span className="text-muted-foreground">{cinemaDate(review.createdAt)}</span>
              </div>
              {review.content && (
                <p className="mt-2 text-sm whitespace-pre-line text-muted-foreground">
                  {review.content}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
