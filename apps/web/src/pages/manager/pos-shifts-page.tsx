import { PosShiftStatus, type PosShiftView } from '@ticketify/shared';
import { type FormEvent, useState } from 'react';
import { useParams } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/components/ui/toast-store';
import { FormAlert } from '@/features/auth/auth-card';
import { closeShift, useOpsMutation, useShifts } from '@/features/cinema-ops/ops-api';
import { Panel, PinInput, useAction, vnd, when } from '@/features/cinema-ops/ops-ui';

const STATUS_LABELS: Record<PosShiftStatus, string> = {
  [PosShiftStatus.OPEN]: 'Đang mở',
  [PosShiftStatus.CLOSE_REQUESTED]: 'Chờ chốt',
  [PosShiftStatus.CLOSED]: 'Đã chốt',
};
const NOTES = [500_000, 200_000, 100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000];

/** End-of-day count: notes by face value, the difference, an explanation if any, the PIN. */
function CloseForm({ cinemaId, shift }: { cinemaId: string; shift: PosShiftView }) {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [explanation, setExplanation] = useState('');
  const [pin, setPin] = useState('');
  const action = useAction();
  const denominations = Object.fromEntries(
    Object.entries(counts)
      .filter(([, n]) => Number(n) > 0)
      .map(([face, n]) => [face, Number(n)]),
  );
  const cashActual = Object.entries(denominations).reduce(
    (sum, [face, n]) => sum + Number(face) * n,
    0,
  );
  const diff = cashActual - shift.summary.cashSystem;
  const close = useOpsMutation(cinemaId, () =>
    closeShift(cinemaId, shift.id, {
      cashActual,
      denominations,
      managerPin: pin,
      explanation: explanation.trim() || undefined,
    }),
  );
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await action.run(() => close.mutateAsync(undefined));
    setPin('');
    if (ok) toast({ tone: 'success', title: 'Đã chốt ca' });
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3">
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
        {NOTES.map((face) => (
          <label key={face} className="space-y-1 text-xs">
            <span className="block text-muted-foreground">{vnd(face)}</span>
            <Input
              inputMode="numeric"
              value={counts[face] ?? ''}
              onChange={(e) => setCounts({ ...counts, [face]: e.target.value.replace(/\D/g, '') })}
              className="h-9"
            />
          </label>
        ))}
      </div>
      <p className="text-sm">
        Đếm được <strong className="text-cream">{vnd(cashActual)}</strong> · hệ thống{' '}
        {vnd(shift.summary.cashSystem)} · lệch{' '}
        <strong className={diff === 0 ? 'text-cream' : 'text-destructive'}>
          {diff > 0 ? '+' : ''}
          {vnd(diff)}
        </strong>
      </p>
      {diff !== 0 && (
        <label className="block space-y-1 text-sm">
          <span className="block text-muted-foreground">Giải trình chênh lệch</span>
          <Textarea
            value={explanation}
            onChange={(e) => setExplanation(e.target.value)}
            required
            minLength={5}
            rows={2}
          />
        </label>
      )}
      <div className="flex items-end gap-2">
        <PinInput value={pin} onChange={setPin} />
        <Button type="submit" disabled={action.busy}>
          Chốt ca
        </Button>
      </div>
      <FormAlert message={action.error} />
    </form>
  );
}

function ShiftCard({ cinemaId, shift }: { cinemaId: string; shift: PosShiftView }) {
  const s = shift.summary;
  return (
    <Panel
      title={`${shift.staff.fullName ?? 'Nhân viên'} · ${STATUS_LABELS[shift.status]}`}
      actions={<span className="text-xs text-muted-foreground">Mở lúc {when(shift.openedAt)}</span>}
    >
      <dl className="grid gap-2 text-sm sm:grid-cols-6">
        {[
          ['Tiền đầu ca', shift.openingFloat],
          ['Tiền mặt bán', s.cashSales],
          ['Thẻ / QR', s.cardSales],
          ['Hoàn tiền mặt', s.cashRefunds],
          [`Giảm giá quản lý · ${s.managerDiscountOrders} đơn`, s.managerDiscount],
          ['Tiền mặt phải có', s.cashSystem],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-cream tabular-nums">{vnd(Number(value))}</dd>
          </div>
        ))}
      </dl>
      {s.cashSystem < 0 && (
        <p className="text-xs text-muted-foreground">
          Tiền mặt phải có âm do hoàn vé: tiền mặt trả khách nhiều hơn tiền thu trong ca.
        </p>
      )}
      {shift.status === PosShiftStatus.CLOSED ? (
        <p className="text-sm text-muted-foreground">
          Chốt bởi {shift.closedByName} lúc {shift.closedAt && when(shift.closedAt)}: thực tế{' '}
          {vnd(shift.cashActual ?? 0)}, lệch {vnd(shift.diff ?? 0)}
          {shift.explanation && ` (${shift.explanation})`}
        </p>
      ) : (
        <CloseForm cinemaId={cinemaId} shift={shift} />
      )}
    </Panel>
  );
}

/** `/manager/cinemas/:cinemaId/pos-shifts` (UC-M08). */
export function ManagerPosShiftsPage() {
  const { cinemaId = '' } = useParams();
  const [status, setStatus] = useState<PosShiftStatus | ''>(PosShiftStatus.CLOSE_REQUESTED);
  const { data, error, refetch } = useShifts(cinemaId, status || undefined);
  return (
    <AdminShell
      title="Ca quầy"
      description="Đối chiếu tiền mặt cuối ca của từng nhân viên bán vé và chốt ca."
    >
      <div className="space-y-4 pb-10">
        <Select
          aria-label="Lọc theo trạng thái"
          value={status}
          onChange={(e) => setStatus(e.target.value as PosShiftStatus | '')}
          className="w-44"
        >
          <option value="">Tất cả</option>
          {Object.values(PosShiftStatus).map((value) => (
            <option key={value} value={value}>
              {STATUS_LABELS[value]}
            </option>
          ))}
        </Select>
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : data?.length === 0 ? (
          <p className="text-sm text-muted-foreground">Không có ca nào.</p>
        ) : (
          data?.map((shift) => <ShiftCard key={shift.id} cinemaId={cinemaId} shift={shift} />)
        )}
      </div>
    </AdminShell>
  );
}
