import { type CreatedSepayPayment, createdSepayPaymentSchema } from '@ticketify/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { signSepayWebhook } from '../../src/modules/payment/sepay/sepay-webhook.validator';

/** Test-only SePay settings; never real ones. */
export const SEPAY_TEST = {
  secret: 'integration-test-sepay-webhook-secret-0123',
  accountNumber: '0071000888999',
  bankCode: 'MBBank',
  holder: 'CONG TY TICKETIFY TEST',
  prefix: 'TKF',
} as const;

/** The env that turns SePay on; spread into `appTestEnv` overrides. */
export const SEPAY_TEST_ENV: Readonly<Record<string, string>> = {
  SEPAY_WEBHOOK_SECRET: SEPAY_TEST.secret,
  SEPAY_BANK_ACCOUNT_NUMBER: SEPAY_TEST.accountNumber,
  SEPAY_BANK_CODE: SEPAY_TEST.bankCode,
  SEPAY_ACCOUNT_HOLDER: SEPAY_TEST.holder,
  SEPAY_PAYMENT_CODE_PREFIX: SEPAY_TEST.prefix,
};

/** SePay transaction ids: one per bank transaction (unique in `sepay_transactions`). */
let sepayIds = 7_000_000;
export const nextSepayId = (): number => ++sepayIds;

/** `POST /payments/sepay` for the user's booking; expects `201`. */
export async function startSepayPayment(
  server: App,
  token: string,
  bookingId: string,
): Promise<CreatedSepayPayment> {
  const res = await request(server)
    .post('/payments/sepay')
    .set('Authorization', `Bearer ${token}`)
    .send({ bookingId });
  if (res.status !== 201) {
    throw new Error(`POST /payments/sepay → ${res.status} ${JSON.stringify(res.body)}`);
  }
  return createdSepayPaymentSchema.parse(res.body);
}

/** The webhook body SePay sends for a transfer paying `created` exactly. */
export function sepayTransfer(
  created: Pick<CreatedSepayPayment, 'transferContent' | 'amount'>,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: nextSepayId(),
    gateway: SEPAY_TEST.bankCode,
    transactionDate: '2026-11-01 17:02:00',
    accountNumber: SEPAY_TEST.accountNumber,
    subAccount: '',
    code: created.transferContent,
    content: `${created.transferContent} thanh toan ve`,
    transferType: 'in',
    transferAmount: created.amount,
    accumulated: 0,
    referenceCode: 'SB2611010001',
    description: '',
    ...overrides,
  };
}

/**
 * POSTs `body` as SePay does: raw JSON, signed `{timestamp}.{raw body}`. `now` is the API's clock
 * (the timestamp must be within 5 minutes of it). The app must be created with `rawBody: true`.
 */
export function deliverSepayWebhook(server: App, body: unknown, now: Date) {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(now.getTime() / 1000));
  return request(server)
    .post('/payments/sepay/webhook')
    .set('Content-Type', 'application/json')
    .set('X-SePay-Timestamp', timestamp)
    .set('X-SePay-Signature', signSepayWebhook(SEPAY_TEST.secret, timestamp, Buffer.from(raw)))
    .send(raw);
}

/**
 * Pays the booking in full: opens (or reuses) its transfer, then delivers the matching webhook.
 * Expects the webhook to be handled (`200`); what it did is for the caller to check.
 */
export async function payBySepay(
  server: App,
  token: string,
  bookingId: string,
  now: Date,
  overrides: Record<string, unknown> = {},
): Promise<{ payment: CreatedSepayPayment; transactionId: number }> {
  const payment = await startSepayPayment(server, token, bookingId);
  const body = sepayTransfer(payment, overrides);
  const res = await deliverSepayWebhook(server, body, now);
  if (res.status !== 200) {
    throw new Error(`SePay webhook → ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { payment, transactionId: body.id as number };
}
