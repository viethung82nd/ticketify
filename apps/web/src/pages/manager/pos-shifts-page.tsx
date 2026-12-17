import {
  type Counter,
  POS_SHIFT_LIMITS,
  PosShiftStatus,
  type PosShiftView,
  Role,
} from '@ticketify/shared';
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
import { useAuthStore } from '@/features/auth/auth-store';
import { ExtendShiftButtons } from '@/features/cinema-ops/extend-shift';
import {
  closeShift,
  createCounter,
  updateCounter,
  useCounters,
  useOpsMutation,
  useShifts,
} from '@/features/cinema-ops/ops-api';
import {
  assignmentLabel,
  Panel,
  PinInput,
  tillClock,
  useAction,
  useNow,
  vnd,
  when,
} from '@/features/cinema-ops/ops-ui';
import { cinemaTime } from '@/lib/cinema-time';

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
  const now = useNow();
  const canExtend = useAuthStore((state) => state.user?.role === Role.CINEMA_MANAGER);
  const open = shift.status === PosShiftStatus.OPEN;
  const clock = open ? tillClock(shift, now) : 'ON';
  // Offered from shortly before the end, so the till never has to stop.
  const extendable =
    open &&
    canExtend &&
    shift.shiftEnd !== null &&
    now >= Date.parse(shift.shiftEnd.endAt) - POS_SHIFT_LIMITS.extendOfferMinutes * 60_000;
  return (
    <Panel
      title={`${shift.counter?.code ?? 'Không gắn quầy'} · ${shift.staff.fullName ?? 'Nhân viên'} · ${STATUS_LABELS[shift.status]}`}
      actions={
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          {clock === 'OVER' && (
            <span className="rounded-md bg-destructive/15 px-2 py-0.5 text-sm font-medium text-destructive">
              Quá giờ
            </span>
          )}
          Mở lúc {when(shift.openedAt)}
        </span>
      }
    >
      {shift.assignment && (
        <p className="text-sm text-muted-foreground">
          {assignmentLabel(shift.assignment)}
          {open && shift.sellUntil && ` · bán được đến ${cinemaTime(shift.sellUntil)}`}
        </p>
      )}
      {extendable && <ExtendShiftButtons cinemaId={cinemaId} assignment={shift.shiftEnd!} />}
      {shift.status === PosShiftStatus.CLOSE_REQUESTED && shift.counter && (
        <p className="text-sm text-muted-foreground">
          Quầy {shift.counter.code} được giữ tới khi chốt ca này: chốt để giải phóng quầy.
        </p>
      )}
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

function CounterRow({ cinemaId, counter }: { cinemaId: string; counter: Counter }) {
  const [name, setName] = useState(counter.name);
  const action = useAction();
  const save = useOpsMutation(cinemaId, (body: { name?: string; isActive?: boolean }) =>
    updateCounter(cinemaId, counter.id, body),
  );
  return (
    <li className="flex flex-wrap items-center gap-2 border-t border-line/8 py-2 text-sm">
      <span className="w-14 font-medium text-cream">{counter.code}</span>
      <Input
        aria-label={`Tên quầy ${counter.code}`}
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="h-9 w-44"
      />
      <Button
        size="sm"
        variant="outline"
        disabled={action.busy || name.trim() === '' || name.trim() === counter.name}
        onClick={() => void action.run(() => save.mutateAsync({ name: name.trim() }))}
      >
        Lưu tên
      </Button>
      <Button
        size="sm"
        variant={counter.isActive ? 'ghost' : 'outline'}
        disabled={action.busy}
        onClick={() => void action.run(() => save.mutateAsync({ isActive: !counter.isActive }))}
      >
        {counter.isActive ? 'Tắt quầy' : 'Bật quầy'}
      </Button>
      <span className="text-muted-foreground">
        {!counter.isActive
          ? 'Đang tắt'
          : !counter.heldBy
            ? 'Trống'
            : counter.awaitingClose
              ? `Chờ quản lý chốt ca của ${counter.heldBy}`
              : `${counter.heldBy} đang mở ca`}
      </span>
      {action.error && (
        <div className="w-full">
          <FormAlert message={action.error} />
        </div>
      )}
    </li>
  );
}

/** The cinema's counters: a cashier picks one when opening a till. Never deleted, only switched off. */
function CountersPanel({ cinemaId, counters }: { cinemaId: string; counters: Counter[] }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const action = useAction();
  const add = useOpsMutation(cinemaId, () =>
    createCounter(cinemaId, { code: code.trim().toUpperCase(), name: name.trim() }),
  );
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (await action.run(() => add.mutateAsync(undefined))) {
      setCode('');
      setName('');
    }
  };
  return (
    <Panel title="Quầy">
      <ul aria-label="Danh sách quầy">
        {counters.map((counter) => (
          <CounterRow key={`${counter.id}-${counter.name}`} cinemaId={cinemaId} counter={counter} />
        ))}
      </ul>
      <form
        onSubmit={(e) => void submit(e)}
        aria-label="Thêm quầy"
        className="flex flex-wrap items-end gap-2"
      >
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Mã quầy</span>
          <Input
            required
            value={code}
            maxLength={10}
            pattern="[A-Za-z0-9\-]+"
            onChange={(e) => setCode(e.target.value)}
            placeholder="Q03"
            className="h-9 w-24"
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Tên quầy</span>
          <Input
            required
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            placeholder="Quầy 3"
            className="h-9 w-44"
          />
        </label>
        <Button type="submit" size="sm" disabled={action.busy}>
          Thêm quầy
        </Button>
      </form>
      <FormAlert message={action.error} />
    </Panel>
  );
}

/** `/manager/cinemas/:cinemaId/pos-shifts` (UC-M08). */
export function ManagerPosShiftsPage() {
  const { cinemaId = '' } = useParams();
  const [status, setStatus] = useState<PosShiftStatus | ''>(PosShiftStatus.CLOSE_REQUESTED);
  const [counterId, setCounterId] = useState('');
  const { data, error, refetch } = useShifts(cinemaId, status || undefined, counterId || undefined);
  const counters = useCounters(cinemaId);
  return (
    <AdminShell
      title="Ca quầy"
      description="Đối chiếu tiền mặt cuối ca của từng nhân viên bán vé và chốt ca."
    >
      <div className="space-y-4 pb-10">
        <div className="flex flex-wrap gap-2">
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
          <Select
            aria-label="Lọc theo quầy"
            value={counterId}
            onChange={(e) => setCounterId(e.target.value)}
            className="w-44"
          >
            <option value="">Tất cả quầy</option>
            {counters.data?.map((counter) => (
              <option key={counter.id} value={counter.id}>
                {counter.code} · {counter.name}
              </option>
            ))}
          </Select>
        </div>
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : data?.length === 0 ? (
          <p className="text-sm text-muted-foreground">Không có ca nào.</p>
        ) : (
          data?.map((shift) => <ShiftCard key={shift.id} cinemaId={cinemaId} shift={shift} />)
        )}
        {counters.data && <CountersPanel cinemaId={cinemaId} counters={counters.data} />}
      </div>
    </AdminShell>
  );
}
