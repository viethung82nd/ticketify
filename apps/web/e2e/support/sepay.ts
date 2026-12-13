import { createHmac } from 'node:crypto';
import { SEPAY } from '../../playwright.config';

/**
 * The webhook SePay sends when the customer's transfer of `amount` with `content` lands, signed
 * as the API checks it: HMAC-SHA256 of `{timestamp}.{raw body}` with the test-only secret.
 */
export function paidTransfer(content: string, amount: number) {
  const raw = JSON.stringify({
    id: Date.now(),
    gateway: SEPAY.bankCode,
    transactionDate: '2026-11-01 17:02:00',
    accountNumber: SEPAY.accountNumber,
    subAccount: '',
    code: content,
    content: `${content} thanh toan ve`,
    transferType: 'in',
    transferAmount: amount,
    accumulated: 0,
    referenceCode: 'E2E0001',
    description: '',
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', SEPAY.webhookSecret)
    .update(`${timestamp}.${raw}`)
    .digest('hex');
  return {
    data: raw,
    headers: {
      'Content-Type': 'application/json',
      'X-SePay-Timestamp': timestamp,
      'X-SePay-Signature': `sha256=${signature}`,
    },
  };
}
