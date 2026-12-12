import { PaymentQueryOutcome, type PaymentQueryResult } from '@ticketify/shared';
import { useState } from 'react';
import { useParams } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TableScroll } from '@/components/ui/table-scroll';
import { PAYMENT_LABELS, PROVIDER_LABELS } from '@/features/admin-payments/payment-labels';
import { FormAlert } from '@/features/auth/auth-card';
import { queryPayment, useIssues, useOpsMutation } from '@/features/cinema-ops/ops-api';
import { td, th, useAction, vnd, when } from '@/features/cinema-ops/ops-ui';

const OUTCOME_LABELS: Record<PaymentQueryOutcome, string> = {
  [PaymentQueryOutcome.CONFIRMED]: 'Cổng xác nhận đã trả: vé đã được xuất và gửi cho khách.',
  [PaymentQueryOutcome.NEEDS_REVIEW]:
    'Khách đã trả nhưng ghế đã bị bán: hãy hoàn tiền (Hoàn & đổi vé).',
  [PaymentQueryOutcome.PAID_TWICE]: 'Khách trả hai lần: hoàn tiền giao dịch thừa.',
  [PaymentQueryOutcome.NOT_PAID]: 'Cổng báo chưa nhận tiền: không xuất vé.',
  [PaymentQueryOutcome.EARLY]: 'Đơn còn trong thời gian giữ chỗ, chờ cổng báo kết quả.',
  [PaymentQueryOutcome.UNKNOWN]: 'Cổng chưa trả lời được. Thử lại sau.',
  [PaymentQueryOutcome.ALREADY_SETTLED]: 'Giao dịch đã có kết quả, không cần tra lại.',
};

/** `/manager/cinemas/:cinemaId/payment-issues` (UC-M09). */
export function ManagerPaymentIssuesPage() {
  const { cinemaId = '' } = useParams();
  const [draft, setDraft] = useState('');
  const [q, setQ] = useState('');
  const { data, error, refetch, isFetching } = useIssues(cinemaId, q);
  const [result, setResult] = useState<PaymentQueryResult | null>(null);
  const action = useAction();
  const query = useOpsMutation(cinemaId, (paymentId: string) => queryPayment(cinemaId, paymentId));

  return (
    <AdminShell
      title="Thanh toán lỗi"
      description="Giao dịch chưa xong, thất bại hoặc cần xem lại. Tra cứu trực tiếp với cổng thanh toán (sandbox)."
    >
      <div className="space-y-4 pb-10">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setQ(draft.trim());
          }}
          className="flex gap-2"
        >
          <Input
            aria-label="Tìm theo mã giao dịch, mã đơn hoặc số điện thoại"
            placeholder="Mã giao dịch, mã đơn, số điện thoại"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="w-80"
          />
          <Button type="submit">Tìm</Button>
        </form>
        <FormAlert message={action.error} />
        {result && (
          <p role="status" className="rounded-xl border border-line/15 bg-line/5 px-4 py-3 text-sm">
            {result.payment.booking.code}: {OUTCOME_LABELS[result.outcome]}{' '}
            <span className="text-muted-foreground">
              (cổng: {result.receipt.resultCode ?? '—'} {result.receipt.message})
            </span>
          </p>
        )}
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : (
          <TableScroll label="Giao dịch cần xử lý" busy={isFetching}>
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead>
                <tr>
                  <th className={th}>Giao dịch</th>
                  <th className={th}>Đơn</th>
                  <th className={th}>Số tiền</th>
                  <th className={th}>Trạng thái</th>
                  <th className={th}>
                    <span className="sr-only">Thao tác</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data?.length === 0 && (
                  <tr>
                    <td colSpan={5} className={`${td} text-muted-foreground`}>
                      Không có giao dịch cần xử lý.
                    </td>
                  </tr>
                )}
                {data?.map((issue) => (
                  <tr key={issue.paymentId} className="border-t border-line/10">
                    <td className={td}>
                      <span className="block text-cream">{PROVIDER_LABELS[issue.provider]}</span>
                      <span className="text-xs text-muted-foreground">
                        {issue.txnRef} · {when(issue.createdAt)}
                      </span>
                    </td>
                    <td className={td}>
                      <span className="block text-cream">{issue.booking.code}</span>
                      <span className="text-xs text-muted-foreground">
                        {issue.booking.customerName ?? '—'} {issue.booking.phone ?? ''} ·{' '}
                        {issue.booking.movieTitle}
                      </span>
                    </td>
                    <td className={`${td} tabular-nums`}>{vnd(issue.amount)}</td>
                    <td className={td}>
                      {PAYMENT_LABELS[issue.status]}
                      {issue.responseCode && (
                        <span className="block text-xs text-muted-foreground">
                          mã {issue.responseCode}
                        </span>
                      )}
                    </td>
                    <td className={`${td} text-right`}>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={action.busy}
                        onClick={() =>
                          void action
                            .run(() => query.mutateAsync(issue.paymentId))
                            .then((r) => r && setResult(r))
                        }
                      >
                        Tra cứu cổng
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </div>
    </AdminShell>
  );
}
