import { PaymentErrorCode } from '@ticketify/shared';
import { useMutation } from '@tanstack/react-query';
import { Landmark, Loader2 } from 'lucide-react';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { apiErrorOf } from '@/lib/api-error';
import { paymentErrorMessage } from './payment-errors';
import { createSepayPayment } from './payments-api';
import { SepayTransferPanel } from './sepay-transfer-panel';

/** Codes after which the booking shown is out of date (expired, paid, no longer PENDING). */
const STALE_BOOKING_CODES = new Set<string>([
  PaymentErrorCode.BOOKING_EXPIRED,
  PaymentErrorCode.BOOKING_NOT_PAYABLE,
  PaymentErrorCode.BOOKING_ALREADY_PAID,
]);

/**
 * Paying a PENDING booking by bank transfer through SePay: the click asks the API for the
 * transfer details (the amount is the booking's, on the server) and shows them here (QR, amount,
 * content), waiting for the booking to change. From the click until the answer the button is
 * disabled: one click, one request (the API also hands an open attempt back instead of opening a
 * second one). Paying is only ever confirmed by SePay's webhook on the server, never here.
 */
export function PaymentOptions({
  bookingId,
  onStale,
  serverOffsetMs = 0,
}: {
  bookingId: string;
  /** The API says the booking changed: reload it. */
  onStale: () => void;
  /** Server clock − local clock, for the transfer countdown. */
  serverOffsetMs?: number;
}) {
  const transfer = useMutation({
    mutationFn: () => createSepayPayment(bookingId),
    onError: (error: unknown) => {
      const code = apiErrorOf(error)?.code;
      if (code && STALE_BOOKING_CODES.has(code)) onStale();
    },
  });
  /** Set by "Chọn phương thức khác": the transfer button takes focus back when it is drawn again. */
  const backFromTransfer = useRef(false);

  if (transfer.data) {
    return (
      <SepayTransferPanel
        payment={transfer.data}
        bookingId={bookingId}
        serverOffsetMs={serverOffsetMs}
        onBack={() => {
          backFromTransfer.current = true;
          transfer.reset();
        }}
      />
    );
  }
  const loading = transfer.isPending;

  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-cream">Thanh toán</p>
      <Button
        ref={(button) => {
          if (button && backFromTransfer.current) {
            backFromTransfer.current = false;
            button.focus();
          }
        }}
        type="button"
        onClick={() => transfer.mutate()}
        disabled={loading}
        aria-busy={loading}
        className="h-12 w-full text-base"
        data-testid="pay-sepay"
      >
        {loading ? <Loader2 className="animate-spin" aria-hidden /> : <Landmark aria-hidden />}
        {loading ? 'Đang tạo mã chuyển khoản…' : 'Chuyển khoản ngân hàng (VietQR)'}
      </Button>
      {transfer.isError && (
        <p role="alert" className="text-sm text-destructive">
          {paymentErrorMessage(transfer.error)}
        </p>
      )}
    </div>
  );
}
