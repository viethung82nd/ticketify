import {
  POS_SHIFT_LIMITS,
  PosShiftStatus,
  type PosShiftView,
  RefundReason,
  Role,
} from '@ticketify/shared';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { FormAlert } from '@/features/auth/auth-card';
import { useAuthStore } from '@/features/auth/auth-store';
import {
  handOverTill,
  openTill,
  requestRefund,
  useMyTills,
  useTillOptions,
} from '@/features/cinema-ops/ops-api';
import {
  assignmentLabel,
  PinInput,
  REFUND_REASON_LABELS,
  useAction,
  vnd,
  when,
} from '@/features/cinema-ops/ops-ui';
import { useStaffScope } from '@/features/staff/staff-api';
import { TableScroll } from '@/components/ui/table-scroll';
import { cinemaTime } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

const METHOD_LABELS: Record<string, string> = { CASH: 'Tiền mặt', CARD_POS: 'Thẻ / CK' };

function Figure({
  label,
  value,
  strong,
  note,
}: {
  label: string;
  value: string;
  strong?: boolean;
  /** Why the figure looks unusual (a negative till), shown under it. */
  note?: string;
}) {
  return (
    <div className="rounded-lg bg-line/4 p-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd
        className={
          strong
            ? 'text-xl font-semibold text-cream tabular-nums'
            : 'text-lg text-cream tabular-nums'
        }
      >
        {value}
      </dd>
      {note && <dd className="mt-1 text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

/** Counted − expected, as the API stored it: shown as it is, never corrected. */
function Variance({ value }: { value: number }) {
  return (
    <p
      className={
        value === 0
          ? 'rounded-lg bg-line/5 p-3 text-cream'
          : 'rounded-lg border border-destructive/60 bg-destructive/10 p-3 font-semibold text-cream'
      }
    >
      Chênh lệch: {value === 0 ? 'khớp quỹ' : `${value > 0 ? '+' : '−'}${vnd(Math.abs(value))}`}
    </p>
  );
}

/** End the shift with the counted cash; the API works out what was expected and the variance. */
function HandOver({ till, onDone }: { till: PosShiftView; onDone: () => Promise<unknown> }) {
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const action = useAction();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await action.run(() =>
      handOverTill(till.id, {
        countedCash: Number(counted),
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    );
    if (ok) await onDone();
  };
  return (
    <form
      onSubmit={(e) => void submit(e)}
      aria-label="Kết ca"
      className="space-y-3 border-t border-line/8 pt-4"
    >
      <h3 className="font-medium text-cream">
        Kết ca{till.counter && ` · Quầy ${till.counter.code}`}
      </h3>
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Tiền mặt đếm được</span>
          <Input
            required
            inputMode="numeric"
            value={counted}
            onChange={(e) => setCounted(e.target.value.replace(/\D/g, ''))}
            className="h-11 w-44"
          />
        </label>
        <label className="min-w-56 flex-1 space-y-1 text-sm">
          <span className="block text-muted-foreground">Ghi chú (không bắt buộc)</span>
          <Input
            value={note}
            maxLength={POS_SHIFT_LIMITS.explanationMax}
            onChange={(e) => setNote(e.target.value)}
            className="h-11"
          />
        </label>
        <Button type="submit" className="h-11" disabled={action.busy || counted === ''}>
          Kết ca
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Sau khi kết ca không bán tiếp vào ca này. Muốn bán phải mở ca mới.
      </p>
      <FormAlert message={action.error} />
    </form>
  );
}

function TillCard({ till, onChange }: { till: PosShiftView; onChange: () => Promise<unknown> }) {
  const { summary } = till;
  const open = till.status === PosShiftStatus.OPEN;
  return (
    <section
      aria-label={`Ca ${till.cinemaName}`}
      className="space-y-4 rounded-xl border border-line/8 bg-surface p-4"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-medium text-cream">
          {till.counter && `Quầy ${till.counter.code} · `}
          {till.cinemaName} · vào ca {when(till.openedAt)}
        </h2>
        <p className="text-sm text-muted-foreground">
          {open ? 'Đang mở' : 'Đã kết ca, chờ quản lý chốt'}
        </p>
        {till.assignment && (
          <p className="w-full text-sm text-muted-foreground">
            {assignmentLabel(till.assignment)}
            {till.shiftEnd &&
              till.shiftEnd.id !== till.assignment.id &&
              ` · nối ca đến ${cinemaTime(till.shiftEnd.endAt)}`}
          </p>
        )}
      </header>
      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Figure label={`Vé · ${summary.ticketOrders} đơn`} value={vnd(summary.ticketRevenue)} />
        <Figure
          label={`Bắp nước · ${summary.concessionOrders} đơn`}
          value={vnd(summary.concessionRevenue)}
        />
        <Figure label="Thu tiền mặt" value={vnd(summary.cashSales)} />
        <Figure label="Thu thẻ / chuyển khoản" value={vnd(summary.cardSales)} />
        <Figure label="Tiền lẻ đầu ca" value={vnd(till.openingFloat)} />
        {summary.cashRefunds > 0 && (
          <Figure label="Hoàn tiền mặt" value={`−${vnd(summary.cashRefunds)}`} />
        )}
        <Figure
          label={`Giảm giá quản lý · ${summary.managerDiscountOrders} đơn`}
          value={vnd(summary.managerDiscount)}
        />
        <Figure
          label="Tiền mặt phải bàn giao"
          value={vnd(summary.cashSystem)}
          strong
          note={
            summary.cashSystem < 0
              ? 'Âm do hoàn vé: tiền mặt trả khách nhiều hơn tiền thu trong ca.'
              : undefined
          }
        />
      </dl>
      {till.handover && (
        <div className="space-y-2">
          <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Figure label="Tiền mặt đếm được" value={vnd(till.handover.countedCash)} />
            <Figure label="Tiền mặt kỳ vọng" value={vnd(till.handover.expectedCash)} />
          </dl>
          <Variance value={till.handover.variance} />
          {till.handover.note && (
            <p className="text-sm text-muted-foreground">Ghi chú: {till.handover.note}</p>
          )}
        </div>
      )}
      <div className="space-y-2">
        <h3 className="text-sm text-muted-foreground">Giao dịch gần nhất</h3>
        {till.recent.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa có giao dịch trong ca.</p>
        ) : (
          <TableScroll label="Giao dịch gần nhất">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1 pr-3 font-normal">
                    Mã
                  </th>
                  <th scope="col" className="py-1 pr-3 font-normal">
                    Giờ
                  </th>
                  <th scope="col" className="py-1 pr-3 font-normal">
                    Loại
                  </th>
                  <th scope="col" className="py-1 pr-3 text-right font-normal">
                    Số tiền
                  </th>
                  <th scope="col" className="py-1 font-normal">
                    Hình thức
                  </th>
                </tr>
              </thead>
              <tbody>
                {till.recent.map((sale) => (
                  <tr
                    key={`${sale.kind}-${sale.code}-${sale.at}`}
                    className="border-t border-line/8"
                  >
                    <td className="py-1.5 pr-3 font-mono text-cream">{sale.code}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{cinemaTime(sale.at)}</td>
                    <td className="py-1.5 pr-3">
                      {sale.kind === 'TICKET' ? `Vé · ${sale.roomName ?? ''}` : 'Bắp nước'}
                    </td>
                    <td className="py-1.5 pr-3 text-right text-cream tabular-nums">
                      {vnd(sale.amount)}
                      {sale.managerDiscount > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          Giảm {vnd(sale.managerDiscount)} (quản lý duyệt)
                        </span>
                      )}
                    </td>
                    <td className="py-1.5">{METHOD_LABELS[sale.method] ?? sale.method}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </div>
      {open && <HandOver till={till} onDone={onChange} />}
    </section>
  );
}

/**
 * UC-M08 at the counter: open the shift at a free counter with the float, follow its totals (all
 * from the API), end it with the counted cash. Nothing is sold without an open shift.
 */
export function PosTill() {
  const { data: scope } = useStaffScope();
  const { data: tills, isPending } = useMyTills();
  const rostered = useAuthStore((state) => state.user?.role === Role.POS_STAFF);
  const client = useQueryClient();
  const cinemas = scope?.cinemas ?? [];
  const [cinemaId, setCinemaId] = useState('');
  const [counterId, setCounterId] = useState('');
  const [float, setFloat] = useState('');
  const action = useAction();
  const target = cinemaId || cinemas[0]?.id || '';
  const current = tills ?? [];
  const hasOpen = current.some((till) => till.status === PosShiftStatus.OPEN);
  const options = useTillOptions(hasOpen ? '' : target);
  const counters = options.data?.counters ?? [];
  const assignment = options.data?.assignment ?? null;
  // The cashier's pick while it stays free, else the first free counter.
  const counter =
    counters.find((c) => c.id === counterId && !c.heldBy)?.id ??
    counters.find((c) => !c.heldBy)?.id ??
    '';
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['staff', 'tills'] }),
      client.invalidateQueries({ queryKey: ['staff', 'till-options'] }),
    ]);

  const open = async (event: FormEvent) => {
    event.preventDefault();
    const opened = await action.run(() =>
      openTill({ cinemaId: target, counterId: counter, openingFloat: Number(float) || 0 }),
    );
    if (opened) setFloat('');
    // Opened, or refused because a counter was taken meanwhile: show the counters as they are.
    await refresh();
  };
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      {!isPending && !hasOpen && (
        <form
          onSubmit={(e) => void open(e)}
          aria-label="Mở ca"
          className="space-y-3 rounded-xl border border-line/8 bg-surface p-4"
        >
          <h2 className="text-lg font-medium text-cream">Mở ca quầy</h2>
          {cinemas.length === 0 && (
            <p className="text-sm text-destructive">
              Tài khoản chưa được gắn rạp. Liên hệ quản trị viên.
            </p>
          )}
          {assignment ? (
            <p className="text-cream">{assignmentLabel(assignment)}</p>
          ) : (
            rostered &&
            options.data && (
              <p className="text-sm text-destructive">
                Bạn chưa được xếp ca ở rạp này vào giờ này nên chưa mở được ca quầy. Nhờ quản lý xếp
                ca.
              </p>
            )
          )}
          <fieldset className="space-y-2">
            <legend className="text-sm text-muted-foreground">Quầy</legend>
            {options.data && counters.length === 0 && (
              <p className="text-sm text-destructive">
                Rạp chưa có quầy nào đang hoạt động. Báo quản lý rạp.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {counters.map((c) => (
                <label
                  key={c.id}
                  className={cn(
                    'flex min-h-11 items-center gap-2 rounded-lg border border-line/15 px-3 py-1.5 text-sm',
                    c.heldBy ? 'opacity-60' : 'cursor-pointer',
                    counter === c.id && 'border-brand bg-brand/10',
                  )}
                >
                  <input
                    type="radio"
                    name="counter"
                    value={c.id}
                    checked={counter === c.id}
                    disabled={c.heldBy !== null}
                    onChange={() => setCounterId(c.id)}
                  />
                  <span>
                    <span className="font-medium text-cream">{c.code}</span> · {c.name}
                    {c.heldBy && (
                      <span className="block text-xs text-muted-foreground">
                        {c.awaitingClose
                          ? `Chờ quản lý chốt ca của ${c.heldBy}`
                          : `${c.heldBy} đang mở ca`}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap items-end gap-2">
            {cinemas.length > 1 ? (
              <Select
                aria-label="Rạp"
                value={target}
                onChange={(e) => setCinemaId(e.target.value)}
                className="h-11 w-56"
              >
                {cinemas.map((cinema) => (
                  <option key={cinema.id} value={cinema.id}>
                    {cinema.name}
                  </option>
                ))}
              </Select>
            ) : (
              cinemas[0] && <p className="h-11 content-center text-cream">{cinemas[0].name}</p>
            )}
            <label className="space-y-1 text-sm">
              <span className="block text-muted-foreground">Tiền lẻ đầu ca</span>
              <Input
                inputMode="numeric"
                value={float}
                onChange={(e) => setFloat(e.target.value.replace(/\D/g, ''))}
                className="h-11 w-44"
              />
            </label>
            <Button
              type="submit"
              className="h-11"
              disabled={action.busy || !target || !counter || (rostered && !assignment)}
            >
              Mở ca
            </Button>
          </div>
          <FormAlert message={action.error} />
        </form>
      )}
      {current.map((till) => (
        <TillCard key={till.id} till={till} onChange={refresh} />
      ))}
    </div>
  );
}

/** UC-M04 at the counter: ask the manager to refund a paid booking. */
export function RefundRequestForm({ bookingCode }: { bookingCode: string }) {
  const [reason, setReason] = useState<RefundReason>(RefundReason.CUSTOMER_CANCEL);
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const action = useAction();
  if (sent)
    return (
      <p className="text-sm text-muted-foreground">Đã gửi yêu cầu hoàn tiền, chờ quản lý duyệt.</p>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void action
          .run(() => requestRefund({ bookingCode, reason, note: note.trim() || undefined }))
          .then((ok) => ok && setSent(true));
      }}
      className="flex w-full flex-wrap items-end gap-2"
    >
      <Select
        aria-label="Lý do hoàn tiền"
        value={reason}
        onChange={(e) => setReason(e.target.value as RefundReason)}
        className="h-10 w-44"
      >
        {Object.values(RefundReason).map((value) => (
          <option key={value} value={value}>
            {REFUND_REASON_LABELS[value]}
          </option>
        ))}
      </Select>
      <Input
        aria-label="Ghi chú"
        placeholder="Ghi chú"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="h-10 w-56"
      />
      <Button type="submit" variant="outline" disabled={action.busy}>
        Yêu cầu hoàn tiền
      </Button>
      <div className="w-full">
        <FormAlert message={action.error} />
      </div>
    </form>
  );
}

/** UC-M06: the tickets were printed already; a manager approves the reprint on the spot. */
export function ReprintApproval({
  onApprove,
}: {
  onApprove: (body: {
    managerEmail: string;
    managerPin: string;
    reason: string;
  }) => Promise<unknown>;
}) {
  const [managerEmail, setEmail] = useState('');
  const [managerPin, setPin] = useState('');
  const [reason, setReason] = useState('');
  const action = useAction();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void action
          .run(() => onApprove({ managerEmail, managerPin, reason: reason.trim() }))
          .finally(() => setPin(''));
      }}
      className="flex w-full flex-wrap items-end gap-2 rounded-xl border border-line/15 p-3"
      aria-label="Duyệt in lại vé"
    >
      <p className="w-full text-sm text-cream">Vé đã in rồi. In lại cần quản lý duyệt.</p>
      <label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">Email quản lý</span>
        <Input
          type="email"
          required
          value={managerEmail}
          onChange={(e) => setEmail(e.target.value)}
          className="w-56"
        />
      </label>
      <PinInput value={managerPin} onChange={setPin} />
      <label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">Lý do</span>
        <Input
          required
          minLength={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="w-56"
        />
      </label>
      <Button type="submit" disabled={action.busy}>
        In lại
      </Button>
      <div className="w-full">
        <FormAlert message={action.error} />
      </div>
    </form>
  );
}

export interface SpecialDiscount {
  amount: string;
  reason: string;
  managerEmail: string;
  managerPin: string;
}

/** UC-M06: a special discount on this sale, approved by a manager's email and PIN at checkout. */
export function SpecialDiscountFields({
  value,
  onChange,
}: {
  value: SpecialDiscount;
  onChange: (value: SpecialDiscount) => void;
}) {
  const set = (patch: Partial<SpecialDiscount>) => onChange({ ...value, ...patch });
  return (
    <details className="rounded-lg border border-line/10 p-3 text-sm">
      <summary className="cursor-pointer text-muted-foreground">
        Giảm giá đặc biệt (cần quản lý duyệt)
      </summary>
      <div className="mt-3 grid gap-2">
        <Input
          aria-label="Số tiền giảm"
          placeholder="Số tiền giảm"
          inputMode="numeric"
          value={value.amount}
          onChange={(e) => set({ amount: e.target.value.replace(/\D/g, '') })}
          className="h-9"
        />
        <Input
          aria-label="Lý do giảm"
          placeholder="Lý do giảm"
          value={value.reason}
          onChange={(e) => set({ reason: e.target.value })}
          className="h-9"
        />
        <Input
          type="email"
          aria-label="Email quản lý duyệt"
          placeholder="Email quản lý"
          value={value.managerEmail}
          onChange={(e) => set({ managerEmail: e.target.value })}
          className="h-9"
        />
        <PinInput value={value.managerPin} onChange={(managerPin) => set({ managerPin })} />
      </div>
    </details>
  );
}
