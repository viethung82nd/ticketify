import {
  bookingSchema,
  type PosCheckoutRequest,
  type PosCheckoutResult,
  posCheckoutResultSchema,
  type PosHoldRequest,
} from '@ticketify/shared';
import type { TimedBooking } from '@/features/bookings/bookings-api';
import { apiClient } from '@/lib/api-client';
import { serverOffsetOf } from '@/lib/server-clock';

/** `POST /staff/pos/bookings`: hold seats for a customer at the counter (same rules as online). */
export async function posHold(body: PosHoldRequest, idempotencyKey: string): Promise<TimedBooking> {
  const res = await apiClient.post<unknown>('/staff/pos/bookings', body, {
    headers: { 'Idempotency-Key': idempotencyKey },
  });
  return {
    booking: bookingSchema.parse(res.data),
    serverOffsetMs: serverOffsetOf(res, Date.now()),
  };
}

/** `POST /staff/pos/bookings/:id/checkout`: take the money; safe to press twice. */
export async function posCheckout(
  id: string,
  body: PosCheckoutRequest,
): Promise<PosCheckoutResult> {
  const res = await apiClient.post<unknown>(`/staff/pos/bookings/${id}/checkout`, body);
  return posCheckoutResultSchema.parse(res.data);
}

/** `DELETE /staff/pos/bookings/:id`: drop the cart, release its seats. */
export async function posCancel(id: string): Promise<void> {
  await apiClient.delete(`/staff/pos/bookings/${id}`);
}
