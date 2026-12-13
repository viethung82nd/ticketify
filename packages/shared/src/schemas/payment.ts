import { z } from 'zod';

// ─── SePay (bank transfer: VietQR shown here, money reported by SePay's webhook) ───

/** `POST /payments/sepay`: start (or resume) a bank transfer for one of the user's PENDING bookings. */
export const createSepayPaymentRequestSchema = z.object({ bookingId: z.uuid() });
export type CreateSepayPaymentRequest = z.infer<typeof createSepayPaymentRequestSchema>;

/**
 * `201` body of `POST /payments/sepay`: what the customer transfers, and where. A booking has at
 * most one open SePay attempt: while it is PENDING, calling again hands the same one back
 * (`reused: true`, same `transferContent`). Nothing here is a credential. The booking is confirmed
 * only when SePay's webhook reports the transfer; this answer never means "paid".
 */
export const createdSepayPaymentSchema = z.object({
  paymentId: z.uuid(),
  provider: z.literal('SEPAY'),
  /** VND, whole dong: the exact amount to transfer (any other amount is not applied). */
  amount: z.number().int().positive(),
  /** The exact transfer content: the payment code (prefix + 8 digits). */
  transferContent: z.string(),
  /** VietQR image (account, bank, amount and content already filled in). */
  qrCodeUrl: z.url(),
  /** Bank as VietQR names it. */
  bankCode: z.string(),
  accountNumber: z.string(),
  accountHolder: z.string().nullable(),
  /** ISO instant: the booking's `expiresAt`; a transfer after it may not get the seats. */
  expiresAt: z.string(),
  reused: z.boolean(),
});
export type CreatedSepayPayment = z.infer<typeof createdSepayPaymentSchema>;

/** Machine-readable `code` values of payment API errors (also BOOKING_NOT_FOUND, TOO_MANY_ATTEMPTS). */
export const PaymentErrorCode = {
  /** 404: no such booking, or it belongs to another user (never 403). */
  BOOKING_NOT_FOUND: 'BOOKING_NOT_FOUND',
  /** 409: the booking is not PENDING (CONFIRMED, NEEDS_REVIEW, EXPIRED — cancelled included). */
  BOOKING_NOT_PAYABLE: 'BOOKING_NOT_PAYABLE',
  /** 422: the booking's `expiresAt` has passed; a new payment can no longer start. */
  BOOKING_EXPIRED: 'BOOKING_EXPIRED',
  /** 409: the booking already has a SUCCESS payment. */
  BOOKING_ALREADY_PAID: 'BOOKING_ALREADY_PAID',
  /**
   * 503: SePay is not configured on this server (webhook secret, account number or bank missing).
   */
  PAYMENT_NOT_CONFIGURED: 'PAYMENT_NOT_CONFIGURED',
  /** 429: too many requests; `details.retryAfterSeconds`. Same code as login and booking. */
  TOO_MANY_ATTEMPTS: 'TOO_MANY_ATTEMPTS',
} as const;
export type PaymentErrorCode = (typeof PaymentErrorCode)[keyof typeof PaymentErrorCode];
