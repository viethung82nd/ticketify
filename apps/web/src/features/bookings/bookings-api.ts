import {
  type BookingTab,
  bookingAlreadyPendingDetailsSchema,
  type Booking,
  bookingPageSchema,
  bookingSchema,
  type BookingStatus,
  type ComboItem,
  type Page,
  tooManyAttemptsDetailsSchema,
} from '@ticketify/shared';
import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { z } from 'zod';
import { apiClient } from '@/lib/api-client';
import { apiErrorOf } from '@/lib/api-error';
import { serverOffsetOf } from '@/lib/server-clock';

export interface HoldRequest {
  showtimeId: string;
  seatIds: string[];
  comboItems: ComboItem[];
  /** Normalized (`voucherCodeSchema`); left out of the body when there is none. */
  voucherCode?: string;
}

/**
 * `POST /bookings`. `idempotencyKey` must stay the same for a retry of the same selection, so a
 * request that reached the server but whose answer was lost returns that booking instead of
 * failing with "already pending".
 */
export async function holdBooking(body: HoldRequest, idempotencyKey: string): Promise<Booking> {
  const res = await apiClient.post<unknown>('/bookings', body, {
    headers: { 'Idempotency-Key': idempotencyKey },
  });
  return bookingSchema.parse(res.data);
}

export interface TimedBooking {
  booking: Booking;
  /** Server clock − local clock (ms), from the response's `Date`; `null` if unreadable. */
  serverOffsetMs: number | null;
}

/** `GET /bookings/:id` plus the server clock offset taken from the same response. */
export async function getBooking(id: string): Promise<TimedBooking> {
  const res = await apiClient.get<unknown>(`/bookings/${id}`);
  return {
    booking: bookingSchema.parse(res.data),
    serverOffsetMs: serverOffsetOf(res, Date.now()),
  };
}

export const bookingKeys = {
  detail: (id: string) => ['bookings', id] as const,
};

/** A 4xx (404 not mine, 400) will not change on retry. */
const retryUnlessClientError = (failureCount: number, error: unknown): boolean => {
  const status = axios.isAxiosError(error) ? error.response?.status : undefined;
  return failureCount < 1 && !(status !== undefined && status >= 400 && status < 500);
};

/** Polls every 30 s so a status change (payment from week 11, expiry) shows without a reload. */
export const useBooking = (id: string) =>
  useQuery({
    queryKey: bookingKeys.detail(id),
    queryFn: () => getBooking(id),
    retry: retryUnlessClientError,
    staleTime: 0,
    refetchInterval: 30_000,
  });

// ─── Errors of POST /bookings ───

const seatIdsDetails = z.object({ seatIds: z.array(z.string()) });

export const seatIdsOf = (error: unknown): string[] => {
  const parsed = seatIdsDetails.safeParse(apiErrorOf(error)?.details);
  return parsed.success ? parsed.data.seatIds : [];
};

/** The booking behind a `409 BOOKING_ALREADY_PENDING`: its id and when it stops blocking. */
export const pendingBookingOf = (
  error: unknown,
): { existingBookingId: string; expiresAt: string } | undefined => {
  const parsed = bookingAlreadyPendingDetailsSchema.safeParse(apiErrorOf(error)?.details);
  return parsed.success ? parsed.data : undefined;
};

export const retryAfterOf = (error: unknown): number | undefined => {
  const parsed = tooManyAttemptsDetailsSchema.safeParse(apiErrorOf(error)?.details);
  return parsed.success ? parsed.data.retryAfterSeconds : undefined;
};

// ─── GET /me/bookings (ROADMAP 4.8) ───

export interface MyBookingsQuery {
  status?: BookingStatus;
  /** UC-C03: `upcoming` (still to come) or `history`. */
  tab?: BookingTab;
  page?: number;
  pageSize?: number;
}

/** The signed-in user's bookings, newest first. */
export async function listMyBookings(query: MyBookingsQuery = {}): Promise<Page<Booking>> {
  const res = await apiClient.get<unknown>('/me/bookings', { params: query });
  return bookingPageSchema.parse(res.data);
}

export const myBookingKeys = {
  all: ['me', 'bookings'] as const,
  list: (query: MyBookingsQuery) => ['me', 'bookings', query] as const,
};

/**
 * The user's own bookings. Polled far less often than one booking's detail page: a status change
 * here also arrives as a notification, which invalidates this list.
 */
export const useMyBookings = (query: MyBookingsQuery = {}) =>
  useQuery({
    queryKey: myBookingKeys.list(query),
    queryFn: () => listMyBookings(query),
    staleTime: 30_000,
  });

/** `DELETE /bookings/:id`: gives up a PENDING booking; its seats go back on sale at once. */
export async function cancelBooking(id: string): Promise<void> {
  await apiClient.delete(`/bookings/${id}`);
}
