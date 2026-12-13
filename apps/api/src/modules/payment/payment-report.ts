import { PaymentProvider } from '@ticketify/shared';
import type { Prisma } from '../../generated/prisma/client';

/**
 * A gateway's answer about one payment attempt, in the terms `settlePayment` records it. Built
 * only from an answer whose signature was checked, by `sepayReport` (SePay webhook, incoming
 * transfers only).
 */
export interface PaymentReport {
  /**
   * The amount the gateway reports, in dong as text, compared with the payment amount as text;
   * `null` when absent.
   */
  amount: string | null;
  /** The gateway reports the money taken. Otherwise the attempt failed. */
  paid: boolean;
  /** The gateway's result code, if it has one. */
  responseCode: string | null;
  /** The gateway's transaction status, if it has one. For the log only. */
  transactionStatus: string | null;
  bankCode: string | null;
  /** The gateway's own transaction id (SePay: the webhook `id`); stored once paid. */
  transactionNo: string | null;
  /** Everything the gateway sent, stored verbatim as `raw_payload`. */
  raw: Prisma.InputJsonObject;
}

/** How a gateway is named to a person (logs, admin notifications). */
export const PROVIDER_LABELS: Readonly<Record<PaymentProvider, string>> = {
  [PaymentProvider.VNPAY]: 'VNPay',
  [PaymentProvider.MOMO]: 'MoMo',
  [PaymentProvider.SEPAY]: 'SePay',
  [PaymentProvider.CASH]: 'Tiền mặt',
  [PaymentProvider.CARD_POS]: 'Thẻ tại quầy',
};
