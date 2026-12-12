import { PosShiftStatus, RefundReason } from '@ticketify/shared';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { FormAlert } from '@/features/auth/auth-card';
import { handOverTill, openTill, requestRefund, useMyTills } from '@/features/cinema-ops/ops-api';
import { PinInput, REFUND_REASON_LABELS, useAction, vnd, when } from '@/features/cinema-ops/ops-ui';
import { useStaffScope } from '@/features/staff/staff-api';

/** UC-M08 at the counter: open the till with its float, see the running totals, hand it over. */
export function PosTill() {
  const { data: scope } = useStaffScope();
  const { data: tills } = useMyTills();
  const client = useQueryClient();
  const cinemas = [...new Set(scope?.rooms.map((room) => room.cinemaId))];
  const [cinemaId, setCinemaId] = useState('');
  const [float, setFloat] = useState('');
  const action = useAction();
  const refresh = () => client.invalidateQueries({ queryKey: ['staff', 'tills'] });
  const target = cinemaId || cinemas[0] || '';

  const open = async (event: FormEvent) => {
    event.preventDefault();
    if (await action.run(() => openTill({ cinemaId: target, openingFloat: Number(float) || 0 }))) {
      setFloat('');
      await refresh();
    }
  };

  const current = tills?.filter((till) => till.status !== PosShiftStatus.CLOSED) ?? [];
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      {current.length === 0 && (
        <form onSubmit={(e) => void open(e)} className="flex flex-wrap items-end gap-2">
          {cinemas.length > 1 && (
            <Select
              aria-label="Rạp"
              value={target}
              onChange={(e) => setCinemaId(e.target.value)}
              className="w-56"
            >
              {cinemas.map((id) => (
                <option key={id} value={id}>
                  {scope?.rooms.find((room) => room.cinemaId === id)?.name ?? id}
                </option>
              ))}
            </Select>
          )}
          <label className="space-y-1 text-sm">
            <span className="block text-muted-foreground">Tiền đầu ca</span>
            <Input
              inputMode="numeric"
              value={float}
              onChange={(e) => setFloat(e.target.value.replace(/\D/g, ''))}
              className="w-40"
            />
          </label>
          <Button type="submit" disabled={action.busy || !target}>
            Mở ca
          </Button>
        </form>
      )}
      <FormAlert message={action.error} />
      {current.map((till) => (
        <section key={till.id} className="space-y-3 rounded-xl border border-line/8 bg-surface p-4">
          <p className="font-medium text-cream">
            Ca mở lúc {when(till.openedAt)} ·{' '}
            {till.status === PosShiftStatus.OPEN ? 'Đang mở' : 'Đã giao ca, chờ quản lý chốt'}
          </p>
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-muted-foreground">Tiền mặt bán</dt>
              <dd className="tabular-nums text-cream">{vnd(till.summary.cashSales)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Thẻ / QR</dt>
              <dd className="tabular-nums text-cream">{vnd(till.summary.cardSales)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Hoàn tiền mặt</dt>
              <dd className="tabular-nums text-cream">{vnd(till.summary.cashRefunds)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Két phải có</dt>
              <dd className="tabular-nums text-cream">{vnd(till.summary.cashSystem)}</dd>
            </div>
          </dl>
          {till.status === PosShiftStatus.OPEN && (
            <Button
              variant="outline"
              disabled={action.busy}
              onClick={() => void action.run(() => handOverTill(till.id)).then(refresh)}
            >
              Giao ca (gửi quản lý chốt)
            </Button>
          )}
        </section>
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
