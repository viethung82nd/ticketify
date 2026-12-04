import {
  AdminPaymentErrorCode,
  type AdminPayment,
  formatVnd,
  PaymentStatus,
} from '@ticketify/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiErrorOf } from '@/lib/api-error';
import { cinemaDate, cinemaTime } from '@/lib/cinema-time';
import {
  adminPaymentKeys,
  markPaymentRefunded,
  recheckPayment,
  usePaymentsOf,
} from './admin-payments-api';
import { PAYMENT_LABELS, PROVIDER_LABELS } from './payment-labels';

const at = (iso: string) => `${cinemaTime(iso)} ${cinemaDate(iso).split('-').reverse().join('/')}`;

const OUTCOMES: Record<string, string> = {
  paid: 'Cổng báo đã thanh toán: đơn đã được ghi nhận.',
  expired: 'Cổng báo chưa thanh toán: đơn đã hết hạn và trả ghế.',
  early: 'Đơn còn trong thời gian giữ ghế: hệ thống sẽ tự kiểm tra khi hết hạn.',
  skipped: 'Đơn đang được xử lý ở nơi khác, hãy thử lại sau ít phút.',
  noop: 'Đơn đã được xử lý trước đó.',
};

const ERRORS: Record<string, string> = {
  [AdminPaymentErrorCode.PAYMENT_NOT_PENDING]: 'Giao dịch không còn ở trạng thái chờ.',
  [AdminPaymentErrorCode.PAYMENT_NOT_REFUND_REQUIRED]: 'Giao dịch không còn ở trạng thái cần hoàn.',
};
const messageOf = (error: unknown) =>
  ERRORS[apiErrorOf(error)?.code ?? ''] ?? 'Không thực hiện được. Vui lòng thử lại.';

function PaymentLine({ payment, bookingId }: { payment: AdminPayment; bookingId: string }) {
  const queryClient = useQueryClient();
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: adminPaymentKeys.ofBooking(bookingId) }),
      queryClient.invalidateQueries({ queryKey: ['admin', 'bookings'] }),
    ]);
  const [note, setNote] = useState('');
  const recheck = useMutation({ mutationFn: () => recheckPayment(payment.id), onSuccess: refresh });
  const refund = useMutation({
    mutationFn: () => markPaymentRefunded(payment.id, note.trim()),
    onSuccess: refresh,
  });
  const error = recheck.error ?? refund.error;

  return (
    <li className="space-y-2 rounded-xl border border-white/10 p-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="font-medium text-cream">{PROVIDER_LABELS[payment.provider]}</span>
        <span>{PAYMENT_LABELS[payment.status]}</span>
        <span className="tabular-nums">{formatVnd(payment.amount)} ₫</span>
        <span className="text-xs text-muted-foreground">
          Mã: {payment.txnRef}
          {payment.providerTransactionId && ` · GD cổng: ${payment.providerTransactionId}`}
        </span>
        <span className="text-xs text-muted-foreground">
          Tạo {at(payment.createdAt)}
          {payment.reconciledAt && ` · Đã đối soát ${at(payment.reconciledAt)}`}
        </span>
      </div>
      {payment.status === PaymentStatus.PENDING && (
        <Button
          size="sm"
          variant="outline"
          className="rounded-lg"
          disabled={recheck.isPending}
          onClick={() => recheck.mutate()}
        >
          <RefreshCw aria-hidden />
          Kiểm tra lại với cổng
        </Button>
      )}
      {payment.status === PaymentStatus.REFUND_REQUIRED && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (note.trim()) refund.mutate();
          }}
        >
          <Input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Đã hoàn thế nào (mã chuyển khoản, mã hoàn trên cổng…)"
            aria-label={`Ghi chú hoàn tiền giao dịch ${payment.txnRef}`}
            className="h-9 min-w-72 flex-1"
          />
          <Button size="sm" className="rounded-lg" disabled={!note.trim() || refund.isPending}>
            Đánh dấu đã hoàn tiền
          </Button>
        </form>
      )}
      {recheck.data && <p role="status">{OUTCOMES[recheck.data.outcome]}</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {messageOf(error)}
        </p>
      )}
    </li>
  );
}

/** Every payment attempt of one booking, with the actions an admin can take (UC-A09). */
export function BookingPayments({ bookingId }: { bookingId: string }) {
  const { data, isPending, error } = usePaymentsOf(bookingId);
  if (isPending) return <p role="status">Đang tải giao dịch…</p>;
  if (error) return <p role="alert">Không tải được giao dịch.</p>;
  if (data.length === 0) return <p>Đơn chưa có lần thanh toán nào.</p>;
  return (
    <ul className="space-y-2 text-sm" aria-label="Các lần thanh toán">
      {data.map((payment) => (
        <PaymentLine key={payment.id} payment={payment} bookingId={bookingId} />
      ))}
    </ul>
  );
}
