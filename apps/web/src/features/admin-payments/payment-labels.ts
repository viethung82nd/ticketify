import { PaymentProvider, PaymentStatus, ReconciliationLineStatus } from '@ticketify/shared';

export const PAYMENT_LABELS: Record<PaymentStatus, string> = {
  [PaymentStatus.PENDING]: 'Đang chờ cổng thanh toán',
  [PaymentStatus.SUCCESS]: 'Đã thanh toán',
  [PaymentStatus.FAILED]: 'Thanh toán lỗi',
  [PaymentStatus.EXPIRED]: 'Lần thanh toán hết hạn',
  [PaymentStatus.REFUND_REQUIRED]: 'Trả hai lần, cần hoàn',
  [PaymentStatus.REFUNDED]: 'Đã hoàn tiền',
};

export const PROVIDER_LABELS: Record<PaymentProvider, string> = {
  [PaymentProvider.VNPAY]: 'VNPay',
  [PaymentProvider.MOMO]: 'MoMo',
  [PaymentProvider.SEPAY]: 'Chuyển khoản (SePay)',
  [PaymentProvider.CASH]: 'Tiền mặt tại quầy',
  [PaymentProvider.CARD_POS]: 'Thẻ/CK tại quầy',
};

export const LINE_LABELS: Record<ReconciliationLineStatus, { label: string; className: string }> = {
  [ReconciliationLineStatus.RECONCILED]: { label: 'Khớp', className: 'text-brand' },
  [ReconciliationLineStatus.AMOUNT_MISMATCH]: {
    label: 'Lệch số tiền',
    className: 'text-amber-300',
  },
  [ReconciliationLineStatus.MISSING_IN_SYSTEM]: {
    label: 'Có trong sao kê, không có trong hệ thống',
    className: 'text-destructive',
  },
  [ReconciliationLineStatus.MISSING_IN_STATEMENT]: {
    label: 'Có trong hệ thống, thiếu trong sao kê',
    className: 'text-destructive',
  },
};
