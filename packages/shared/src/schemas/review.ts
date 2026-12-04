/**
 * Movie reviews (UC-C06). Who may review: D5 (a CHECKED_IN ticket, or a CONFIRMED booking whose
 * showtime is over); one review per user per movie, editable.
 */
import { z } from 'zod';

export const MOVIE_REVIEW_LIMITS = {
  contentMax: 2000,
  pageSizeDefault: 10,
  pageSizeMax: 50,
  /** Creates and edits per user per window. */
  writesMax: 10,
  writeWindowSeconds: 60 * 60,
} as const;

export const ReviewStatus = {
  VISIBLE: 'VISIBLE',
  /** Held for an admin: the text hit the banned-word list. */
  PENDING: 'PENDING',
  HIDDEN: 'HIDDEN',
} as const;
export type ReviewStatus = (typeof ReviewStatus)[keyof typeof ReviewStatus];

/**
 * Words that send a review to moderation (UC-C06), matched as whole words in lower case. Two
 * lists, because folding Vietnamese diacritics merges innocent words with rude ones ("lớn" and
 * "lồn" both fold to "lon"):
 * - `exact`: Vietnamese words, compared with their diacritics;
 * - `folded`: abbreviations and English, compared after folding (so "VCL" or "vờ cờ lờ" style
 *   spellings without marks are caught).
 * Kept short on purpose: a hit only delays the review until an admin looks.
 */
export const REVIEW_BANNED_WORDS = {
  exact: ['lồn', 'buồi', 'cặc', 'địt', 'đụ', 'đéo', 'cứt'],
  folded: ['dm', 'dmm', 'dcm', 'vcl', 'vkl', 'clm', 'cc', 'fuck', 'shit'],
} as const;

/** `POST /movies/:slug/reviews` and `PATCH /movies/:slug/reviews/mine`. */
export const reviewRequestSchema = z.object({
  rating: z
    .number({ error: 'Vui lòng chọn số sao' })
    .int()
    .min(1, { error: 'Từ 1 đến 5 sao' })
    .max(5, { error: 'Từ 1 đến 5 sao' }),
  content: z
    .string()
    .trim()
    .max(MOVIE_REVIEW_LIMITS.contentMax, {
      error: `Tối đa ${MOVIE_REVIEW_LIMITS.contentMax} ký tự`,
    })
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional(),
});
export type ReviewRequest = z.input<typeof reviewRequestSchema>;

export const reviewSchema = z.object({
  id: z.uuid(),
  movieId: z.uuid(),
  /** The reviewer's name as shown (full name). */
  author: z.string(),
  rating: z.number().int(),
  content: z.string().nullable(),
  status: z.enum(ReviewStatus),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Review = z.infer<typeof reviewSchema>;

/** `GET /movies/:slug/reviews`: VISIBLE reviews, newest first, and the movie's score. */
export const movieReviewsSchema = z.object({
  /** Average of the VISIBLE ratings, one decimal; `null` with no review. */
  avgRating: z.number().nullable(),
  reviewCount: z.number().int(),
  items: z.array(reviewSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export type MovieReviews = z.infer<typeof movieReviewsSchema>;

/** `GET /movies/:slug/reviews/mine`. */
export const myReviewSchema = z.object({
  eligible: z.boolean(),
  review: reviewSchema.nullable(),
});
export type MyReview = z.infer<typeof myReviewSchema>;

/** Admin list item: the movie title too. */
export const adminReviewSchema = reviewSchema.extend({ movieTitle: z.string() });
export type AdminReview = z.infer<typeof adminReviewSchema>;

export const MovieReviewErrorCode = {
  /** 403: D5 not met (no CHECKED_IN ticket and no CONFIRMED booking of an ended showtime). */
  REVIEW_NOT_ELIGIBLE: 'REVIEW_NOT_ELIGIBLE',
  /** 409: the user already reviewed this movie; edit it instead. */
  REVIEW_EXISTS: 'REVIEW_EXISTS',
  REVIEW_NOT_FOUND: 'REVIEW_NOT_FOUND',
  /** 429: `details.retryAfterSeconds`. */
  TOO_MANY_ATTEMPTS: 'TOO_MANY_ATTEMPTS',
} as const;
export type MovieReviewErrorCode = (typeof MovieReviewErrorCode)[keyof typeof MovieReviewErrorCode];
