import { type CreatedSepayPayment, createdSepayPaymentSchema } from '@ticketify/shared';
import { apiClient } from '@/lib/api-client';

/**
 * `POST /payments/sepay`: the bank-transfer details (VietQR, amount, exact content) of the booking.
 * Only the booking id is sent; calling again while the attempt is open hands the same code back.
 * The answer never means "paid": the booking is confirmed by SePay's webhook on the server.
 */
export async function createSepayPayment(bookingId: string): Promise<CreatedSepayPayment> {
  const res = await apiClient.post<unknown>('/payments/sepay', { bookingId });
  return createdSepayPaymentSchema.parse(res.data);
}
