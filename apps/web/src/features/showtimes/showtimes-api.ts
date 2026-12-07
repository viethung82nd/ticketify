import {
  type AdminShowtime,
  adminShowtimeSchema,
  type CreatedShowtime,
  createdShowtimeSchema,
  type CreateShowtimeRequest,
  type ShowtimeDates,
  showtimeDatesSchema,
  type ShowtimeListItem,
  showtimeListItemSchema,
  type ShowtimePreview,
  showtimePreviewSchema,
} from '@ticketify/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { z } from 'zod';
import { apiClient } from '@/lib/api-client';

// ─── Public ───

/** `cinemaId` empty = every ACTIVE cinema. */
export async function listMovieShowtimes(
  movieId: string,
  date: string,
  cinemaId = '',
): Promise<ShowtimeListItem[]> {
  const params = { movieId, date, cinemaId: cinemaId || undefined };
  const res = await apiClient.get<unknown>('/showtimes', { params });
  return z.array(showtimeListItemSchema).parse(res.data);
}

export async function listMovieShowtimeDates(
  movieId: string,
  cinemaId = '',
): Promise<ShowtimeDates> {
  const params = { movieId, cinemaId: cinemaId || undefined };
  const res = await apiClient.get<unknown>('/showtimes/dates', { params });
  return showtimeDatesSchema.parse(res.data);
}

// ─── Admin and manager (`api`: the workspace prefix, features/cinemas/workspace.ts) ───

export async function listAdminShowtimes(api: string, date: string): Promise<AdminShowtime[]> {
  const res = await apiClient.get<unknown>(`${api}/showtimes`, { params: { date } });
  return z.array(adminShowtimeSchema).parse(res.data);
}

export async function previewShowtime(
  api: string,
  params: CreateShowtimeRequest,
): Promise<ShowtimePreview> {
  const res = await apiClient.get<unknown>(`${api}/showtimes/preview`, { params });
  return showtimePreviewSchema.parse(res.data);
}

export async function createShowtime(
  api: string,
  body: CreateShowtimeRequest,
): Promise<CreatedShowtime> {
  const res = await apiClient.post<unknown>(`${api}/showtimes`, body);
  return createdShowtimeSchema.parse(res.data);
}

/** Idempotent: cancelling an already cancelled showtime also succeeds. */
export async function cancelShowtime(api: string, id: string): Promise<AdminShowtime> {
  const res = await apiClient.post<unknown>(`${api}/showtimes/${id}/cancel`);
  return adminShowtimeSchema.parse(res.data);
}

// ─── Queries ───

export const showtimeKeys = {
  all: ['showtimes'] as const,
  movieDay: (movieId: string, date: string, cinemaId = '') =>
    ['showtimes', 'movie', movieId, date, cinemaId] as const,
  movieDates: (movieId: string, cinemaId = '') =>
    ['showtimes', 'movie-dates', movieId, cinemaId] as const,
  adminDay: (api: string, date: string) => ['showtimes', 'admin', api, date] as const,
  preview: (api: string, params: CreateShowtimeRequest) =>
    ['showtimes', 'preview', api, params] as const,
};

/** A 4xx (validation, 404, 409, 422) will not change on retry. */
const retryUnlessClientError = (failureCount: number, error: unknown): boolean => {
  const status = axios.isAxiosError(error) ? error.response?.status : undefined;
  return failureCount < 1 && !(status !== undefined && status >= 400 && status < 500);
};

export const useMovieShowtimes = (movieId: string, date: string, cinemaId = '') =>
  useQuery({
    queryKey: showtimeKeys.movieDay(movieId, date, cinemaId),
    queryFn: () => listMovieShowtimes(movieId, date, cinemaId),
    placeholderData: keepPreviousData,
  });

export const useMovieShowtimeDates = (movieId: string, cinemaId = '') =>
  useQuery({
    queryKey: showtimeKeys.movieDates(movieId, cinemaId),
    queryFn: () => listMovieShowtimeDates(movieId, cinemaId),
  });

export const useAdminShowtimes = (api: string, date: string) =>
  useQuery({
    queryKey: showtimeKeys.adminDay(api, date),
    queryFn: () => listAdminShowtimes(api, date),
    placeholderData: keepPreviousData,
  });

/** Runs only once every field is filled in (`params` is `null` until then). */
export const useShowtimePreview = (api: string, params: CreateShowtimeRequest | null) =>
  useQuery({
    queryKey: showtimeKeys.preview(api, params ?? { movieId: '', roomId: '', startsAt: '' }),
    queryFn: () => previewShowtime(api, params!),
    enabled: params !== null,
    retry: retryUnlessClientError,
    // Other admins may add showtimes meanwhile; never trust a stale preview for long.
    staleTime: 0,
  });
