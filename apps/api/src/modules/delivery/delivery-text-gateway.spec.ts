import { paymentRefundRequiredPayloadSchema } from '../../infra/outbox/outbox-payloads';
import { refundRequiredAdminText } from './delivery-text';

const ids = {
  paymentId: '01a17e75-7100-7679-b8b1-0000000000f1',
  bookingId: '01a17e75-7100-7679-b8b1-000000000001',
  userId: '01a17e75-7100-7679-b8b1-0000000000e1',
  paidPaymentId: '01a17e75-7100-7679-b8b1-0000000000f2',
};

/** The admin is told which gateway the money went through, with that gateway's transaction id. */
describe('admin refund text names the gateway', () => {
  it('a SePay payment: "mã giao dịch SePay <webhook id>"', () => {
    const payload = paymentRefundRequiredPayloadSchema.parse({
      ...ids,
      txnRef: 'TKF12345678',
      bookingCode: 'K7PX3MQ9TA',
      amount: 180_000,
      provider: 'SEPAY',
      providerTransactionId: '92704',
    });

    expect(refundRequiredAdminText(payload).body).toContain('mã giao dịch SePay 92704');
  });

  it('an event written before 11/2026 (no provider) still parses, read as VNPay', () => {
    const payload = paymentRefundRequiredPayloadSchema.parse({
      ...ids,
      txnRef: 'Bq2qmIzmEDBQ2nWyKR55',
      bookingCode: 'K7PX3MQ9TA',
      amount: 180_000,
      vnpTransactionNo: '14226112',
    });

    expect(payload.provider).toBe('VNPAY');
    expect(refundRequiredAdminText(payload).body).toContain('mã giao dịch VNPay không có');
  });
});
