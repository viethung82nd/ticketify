import {
  type AdminReview,
  adminReviewSchema,
  type MovieReviews,
  movieReviewsSchema,
  type MyReview,
  myReviewSchema,
  type Page,
  type Review,
  type ReviewRequest,
  reviewSchema,
  type ReviewStatus,
} from '@ticketify/shared';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { apiClient } from '@/lib/api-client';
import { useAuthStore } from '@/features/auth/auth-store';

/** UC-C06: movie reviews. */
export async function listMovieReviews(slug: string): Promise<MovieReviews> {
  return movieReviewsSchema.parse((await apiClient.get<unknown>(`/movies/${slug}/reviews`)).data);
}

export async function getMyReview(slug: string): Promise<MyReview> {
  return myReviewSchema.parse((await apiClient.get<unknown>(`/movies/${slug}/reviews/mine`)).data);
}

export async function createReview(slug: string, body: ReviewRequest): Promise<Review> {
  return reviewSchema.parse((await apiClient.post<unknown>(`/movies/${slug}/reviews`, body)).data);
}

export async function updateReview(slug: string, body: ReviewRequest): Promise<Review> {
  return reviewSchema.parse(
    (await apiClient.patch<unknown>(`/movies/${slug}/reviews/mine`, body)).data,
  );
}

const adminPageSchema = z.object({
  items: z.array(adminReviewSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});

export async function listAdminReviews(status: ReviewStatus): Promise<Page<AdminReview>> {
  return adminPageSchema.parse(
    (await apiClient.get<unknown>('/admin/reviews', { params: { status, pageSize: 50 } })).data,
  );
}

export async function moderateReview(id: string, status: ReviewStatus): Promise<Review> {
  return reviewSchema.parse(
    (await apiClient.patch<unknown>(`/admin/reviews/${id}`, { status })).data,
  );
}

export const reviewKeys = {
  all: ['reviews'] as const,
  movie: (slug: string) => ['reviews', 'movie', slug] as const,
  mine: (slug: string) => ['reviews', 'mine', slug] as const,
  admin: (status: ReviewStatus) => ['reviews', 'admin', status] as const,
};

export const useMovieReviews = (slug: string) =>
  useQuery({ queryKey: reviewKeys.movie(slug), queryFn: () => listMovieReviews(slug) });

export const useMyReview = (slug: string) => {
  const signedIn = useAuthStore((state) => state.user !== null);
  return useQuery({
    queryKey: reviewKeys.mine(slug),
    queryFn: () => getMyReview(slug),
    enabled: signedIn,
  });
};

export const useAdminReviews = (status: ReviewStatus) =>
  useQuery({ queryKey: reviewKeys.admin(status), queryFn: () => listAdminReviews(status) });
