import {
  ADMIN_PAYMENT_LIMITS,
  AdminPaymentErrorCode,
  formatVnd,
  parseStatementCsv,
  PaymentProvider,
  type ReconciliationDetail,
  type StatementParseError,
} from '@ticketify/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { AdminShell } from '@/components/admin/admin-shell';
import { Pagination } from '@/components/catalog/pagination';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import {
  adminPaymentKeys,
  importStatement,
  useReconciliation,
  useReconciliations,
} from '@/features/admin-payments/admin-payments-api';
import { LINE_LABELS, PROVIDER_LABELS } from '@/features/admin-payments/payment-labels';
import { apiErrorOf } from '@/lib/api-error';
import { cinemaDate, cinemaTime } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

const at = (iso: string) => `${cinemaTime(iso)} ${cinemaDate(iso).split('-').reverse().join('/')}`;
/** Statements come from the bank (SePay transfers) or the counter's card terminal. */
const STATEMENT_PROVIDERS = [PaymentProvider.SEPAY, PaymentProvider.CARD_POS] as const;
const vnd = (amount: number | null) => (amount === null ? '—' : `${formatVnd(amount)} ₫`);

function ParseErrors({ errors, count }: { errors: StatementParseError[]; count: number }) {
  return (
    <div role="alert" className="space-y-1 text-sm text-destructive">
      <p>Không đọc được tệp ({count} lỗi):</p>
      <ul className="list-inside list-disc">
        {errors.map((error) => (
          <li key={`${error.lineNo}:${error.message}`}>
            {error.lineNo === 0 ? '' : `Dòng ${error.lineNo}: `}
            {error.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Result({ detail }: { detail: ReconciliationDetail }) {
  const counts = [
    ['Khớp', detail.reconciledCount],
    ['Lệch số tiền', detail.amountMismatchCount],
    ['Thiếu trong hệ thống', detail.missingInSystemCount],
    ['Thiếu trong sao kê', detail.missingInStatementCount],
  ] as const;
  return (
    <section aria-label="Kết quả đối soát" className="space-y-4">
      <div>
        <h2 className="font-display text-lg text-cream">
          {PROVIDER_LABELS[detail.provider]} · {detail.fileName ?? 'Sao kê'}
        </h2>
        <p className="text-sm text-muted-foreground">
          Kỳ {at(detail.periodFrom)} – {at(detail.periodTo)} · nhập lúc {at(detail.createdAt)}
          {detail.importedBy && ` bởi ${detail.importedBy.fullName}`}
        </p>
        {detail.alreadyImported && (
          <p role="status" className="mt-1 text-sm text-amber-300">
            Tệp này đã được nhập trước đó: đây là kết quả lần nhập đầu, không có gì thay đổi.
          </p>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {counts.map(([label, value]) => (
          <div key={label} className="rounded-xl border border-line/10 bg-surface p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-semibold text-cream tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <TableScroll label="Từng dòng đối soát">
        <table className="w-full min-w-[820px] text-left text-sm">
          <caption className="sr-only">Từng dòng đối soát</caption>
          <thead className="border-b border-line/10 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-3">
                Dòng
              </th>
              <th scope="col" className="px-4 py-3">
                Kết quả
              </th>
              <th scope="col" className="px-4 py-3">
                Mã giao dịch cổng
              </th>
              <th scope="col" className="px-4 py-3 text-right">
                Sao kê
              </th>
              <th scope="col" className="px-4 py-3 text-right">
                Hệ thống
              </th>
              <th scope="col" className="px-4 py-3">
                Đơn
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/5">
            {detail.lines.map((line) => (
              <tr key={line.id}>
                <td className="px-4 py-2 tabular-nums">{line.lineNo ?? '—'}</td>
                <td className={cn('px-4 py-2', LINE_LABELS[line.status].className)}>
                  {LINE_LABELS[line.status].label}
                </td>
                <td className="px-4 py-2 break-all">{line.providerTransactionId ?? '—'}</td>
                <td className="px-4 py-2 text-right tabular-nums">{vnd(line.statementAmount)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{vnd(line.systemAmount)}</td>
                <td className="px-4 py-2">{line.bookingCode ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </section>
  );
}

/** `/admin/reconciliation` (UC-A09): import a gateway statement and see what does not match. */
export function AdminReconciliationPage() {
  const queryClient = useQueryClient();
  const [provider, setProvider] = useState<PaymentProvider>(PaymentProvider.SEPAY);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [parseErrors, setParseErrors] = useState<{
    errors: StatementParseError[];
    count: number;
  } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const history = useReconciliations(page);
  const shown = useReconciliation(selected);

  const run = useMutation({
    mutationFn: () => importStatement({ provider, fileName: file!.name, csv: file!.text }),
    onSuccess: async (detail) => {
      queryClient.setQueryData(adminPaymentKeys.reconciliation(detail.id), detail);
      setSelected(detail.id);
      await queryClient.invalidateQueries({ queryKey: adminPaymentKeys.reconciliations });
    },
  });
  const serverErrors = (() => {
    const error = apiErrorOf(run.error);
    if (error?.code !== AdminPaymentErrorCode.STATEMENT_INVALID) return null;
    const details = error.details as { errors?: StatementParseError[]; errorCount?: number };
    return { errors: details.errors ?? [], count: details.errorCount ?? 0 };
  })();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!file) return;
    // Same parser as the API: the admin sees the bad lines before anything is sent.
    const parsed = parseStatementCsv(file.text);
    if (!parsed.ok) {
      setParseErrors({ errors: parsed.errors, count: parsed.errorCount });
      return;
    }
    setParseErrors(null);
    run.mutate();
  };

  return (
    <AdminShell
      title="Đối soát giao dịch"
      description="Nhập sao kê tải từ cổng thanh toán (CSV: transaction_id, amount, paid_at) để tìm giao dịch lệch. Nhập lại cùng một tệp cho đúng kết quả cũ."
    >
      <form
        onSubmit={submit}
        className="mb-8 flex flex-wrap items-end gap-3 rounded-2xl border border-line/10 bg-surface p-4"
      >
        <label className="space-y-1.5 text-sm">
          <span className="block font-medium text-cream">Cổng</span>
          <Select
            value={provider}
            className="w-56"
            onChange={(event) => setProvider(event.target.value as PaymentProvider)}
          >
            {STATEMENT_PROVIDERS.map((value) => (
              <option key={value} value={value}>
                {PROVIDER_LABELS[value]}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="block font-medium text-cream">Tệp sao kê (.csv)</span>
          <input
            type="file"
            accept=".csv,text/csv"
            className="block text-sm text-muted-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-line/10 file:px-3 file:py-2 file:text-cream"
            onChange={(event) => {
              const chosen = event.target.files?.[0];
              setParseErrors(null);
              run.reset();
              if (!chosen) return setFile(null);
              if (chosen.size > ADMIN_PAYMENT_LIMITS.csvMaxChars * 4) {
                setFile(null);
                setParseErrors({
                  count: 1,
                  errors: [{ lineNo: 0, message: 'Tệp quá lớn: hãy tách sao kê theo ngày' }],
                });
                return;
              }
              void chosen.text().then((text) => setFile({ name: chosen.name, text }));
            }}
          />
        </label>
        <Button type="submit" className="h-11 rounded-xl" disabled={!file || run.isPending}>
          <Upload aria-hidden />
          Đối soát
        </Button>
        {(parseErrors ?? serverErrors) && (
          <div className="basis-full">
            <ParseErrors {...(parseErrors ?? serverErrors)!} />
          </div>
        )}
        {run.error && !serverErrors && (
          <p role="alert" className="basis-full text-sm text-destructive">
            Không nhập được sao kê. Vui lòng thử lại.
          </p>
        )}
      </form>

      {shown.data && (
        <div className="mb-10">
          <Result detail={shown.data} />
        </div>
      )}

      <h2 className="mb-3 font-display text-lg text-cream">Các lần đối soát</h2>
      {history.isPending ? (
        <div
          role="status"
          aria-label="Đang tải"
          className="h-32 animate-pulse rounded-2xl bg-line/5"
        />
      ) : history.error ? (
        <ErrorState error={history.error} onRetry={() => void history.refetch()} />
      ) : history.data.items.length === 0 ? (
        <EmptyState title="Chưa có lần đối soát nào" />
      ) : (
        <>
          <ul className="divide-y divide-line/5 rounded-2xl border border-line/10">
            {history.data.items.map((batch) => (
              <li key={batch.id}>
                <button
                  type="button"
                  aria-current={batch.id === selected ? 'true' : undefined}
                  onClick={() => setSelected(batch.id)}
                  className="flex w-full flex-wrap gap-x-4 px-4 py-3 text-left text-sm hover:bg-line/5 aria-[current]:bg-line/5"
                >
                  <span className="font-medium text-cream">
                    {PROVIDER_LABELS[batch.provider]} · {batch.fileName ?? 'Sao kê'}
                  </span>
                  <span className="text-muted-foreground">{at(batch.createdAt)}</span>
                  <span className="text-muted-foreground">
                    {batch.reconciledCount}/{batch.lineCount} khớp
                    {batch.lineCount - batch.reconciledCount > 0 &&
                      ` · ${batch.lineCount - batch.reconciledCount} cần xem`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-4">
            <Pagination
              page={history.data.page}
              pageSize={history.data.pageSize}
              total={history.data.total}
              onPageChange={setPage}
            />
          </div>
        </>
      )}
    </AdminShell>
  );
}
