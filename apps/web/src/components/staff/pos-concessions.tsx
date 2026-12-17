import {
  BookingErrorCode,
  type ConcessionOrder,
  formatVnd,
  PosPaymentMethod,
} from '@ticketify/shared';
import { CircleCheck, Minus, Plus, Printer } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { useCinemas } from '@/features/cinemas/cinemas-api';
import { useCombos } from '@/features/combos/combos-api';
import { CATEGORY_LABELS, groupByCategory } from '@/features/combos/categories';
import { cashOf } from '@/features/staff/cash';
import { useOvertimeRefusal } from '@/features/cinema-ops/ops-api';
import { sellConcessions } from '@/features/staff/pos-api';
import { useStaffScope } from '@/features/staff/staff-api';
import { usePrintJob } from '@/features/staff/use-print';
import { apiErrorOf, isNetworkError } from '@/lib/api-error';
import { CashTender } from './cash-tender';
import { ConcessionPrintSheet } from './print-sheet';

const vnd = (amount: number) => `${formatVnd(amount)} ₫`;

function errorText(error: unknown): string {
  if (isNetworkError(error)) return 'Mất kết nối máy chủ. Bấm lại: đơn sẽ không bị ghi hai lần.';
  switch (apiErrorOf(error)?.code) {
    case BookingErrorCode.COMBO_OUT_OF_STOCK:
      return 'Một số món vừa hết hàng. Bớt món rồi thử lại.';
    case BookingErrorCode.COMBO_NOT_AVAILABLE:
      return 'Một số combo vừa ngừng bán.';
    case 'CASH_NOT_ENOUGH':
      return 'Tiền khách đưa chưa đủ.';
    case 'CINEMA_INACTIVE':
      return 'Rạp này đang tạm ngừng bán.';
    case 'ROOM_OUT_OF_SCOPE':
      return 'Bạn không làm việc ở rạp này.';
    case 'POS_SHIFT_REQUIRED':
      return 'Chưa mở ca quầy. Mở ca ở tab Ca quầy rồi bán tiếp.';
    default:
      return 'Không bán được. Vui lòng thử lại.';
  }
}

/** Snacks sold on their own (UC-S02): tap a combo to add it, take the money, print the receipt. */
export function PosConcessions() {
  // Snacks come out of one cinema's stock (ROADMAP C.2): the open cinemas the staff works in.
  const scope = useStaffScope();
  const open = useCinemas();
  const cinemas = (open.data ?? []).filter(
    (cinema) =>
      scope.data?.allRooms === true || scope.data?.rooms.some((r) => r.cinemaId === cinema.id),
  );
  const [chosenCinema, setChosenCinema] = useState<string | null>(null);
  const cinemaId = chosenCinema ?? cinemas[0]?.id;
  const combos = useCombos(cinemaId);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [method, setMethod] = useState<PosPaymentMethod>(PosPaymentMethod.CASH);
  const [cash, setCash] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sold, setSold] = useState<ConcessionOrder | null>(null);
  const [printing, print] = usePrintJob<ConcessionOrder>();
  const key = useRef<string | null>(null);
  const client = useQueryClient();
  const overtime = useOvertimeRefusal();

  const list = combos.data ?? [];
  const lines = list.filter((combo) => (quantities[combo.id] ?? 0) > 0);
  const total = lines.reduce((sum, combo) => sum + combo.price * quantities[combo.id]!, 0);
  const set = (id: string, n: number) => {
    key.current = null;
    setQuantities((current) => ({ ...current, [id]: Math.max(0, Math.min(20, n)) }));
  };
  const canPay =
    cinemaId !== undefined &&
    lines.length > 0 &&
    (method === PosPaymentMethod.CARD_POS || cashOf(cash) >= total);

  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      key.current ??= crypto.randomUUID();
      const order = await sellConcessions(
        {
          cinemaId: cinemaId!,
          items: lines.map((combo) => ({ comboId: combo.id, quantity: quantities[combo.id]! })),
          method,
          ...(method === PosPaymentMethod.CASH ? { cashReceived: cashOf(cash) } : {}),
        },
        key.current,
      );
      setSold(order);
      void combos.refetch();
      void client.invalidateQueries({ queryKey: ['staff', 'tills'] });
    } catch (failure) {
      setError(overtime(failure) ?? errorText(failure));
      void combos.refetch();
    } finally {
      setBusy(false);
    }
  };

  if (sold) {
    return (
      <section className="mx-auto max-w-lg space-y-5 p-6 text-center">
        <CircleCheck className="mx-auto size-14 text-brand" aria-hidden />
        <h2 className="text-2xl font-medium text-cream">Đã bán đơn {sold.code}</h2>
        {sold.change !== null && (
          <p className="rounded-xl bg-brand/10 p-4 text-3xl font-semibold text-brand tabular-nums">
            Trả lại {vnd(sold.change)}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-12 rounded-xl" onClick={() => print(sold)}>
            <Printer className="size-4" aria-hidden />
            In biên lai
          </Button>
          <Button
            className="h-12 rounded-xl"
            onClick={() => {
              setSold(null);
              setQuantities({});
              setCash('');
              key.current = null;
            }}
          >
            Đơn mới
          </Button>
        </div>
        {printing && <ConcessionPrintSheet order={printing} />}
      </section>
    );
  }

  return (
    <div className="grid gap-4 p-4 lg:grid-cols-[1fr_400px]">
      {cinemas.length > 1 && (
        <label className="flex items-center gap-2 text-sm lg:col-span-2">
          <span className="text-muted-foreground">Bán tại rạp</span>
          <Select
            value={cinemaId ?? ''}
            onChange={(e) => {
              setChosenCinema(e.target.value);
              setQuantities({});
              key.current = null;
            }}
            className="h-9 w-64"
          >
            {cinemas.map((cinema) => (
              <option key={cinema.id} value={cinema.id}>
                {cinema.name}
              </option>
            ))}
          </Select>
        </label>
      )}
      <ul className="grid content-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {!scope.isPending && !open.isPending && cinemaId === undefined && (
          <li className="text-sm text-muted-foreground">
            Bạn chưa được giao phòng ở rạp nào đang mở.
          </li>
        )}
        {combos.isLoading && <li className="h-24 animate-pulse rounded-xl bg-line/5" />}
        {combos.data?.length === 0 && (
          <li className="text-sm text-muted-foreground">Không có combo đang bán.</li>
        )}
        {groupByCategory(list).flatMap(([category, group]) => [
          <li
            key={`h-${category}`}
            className="col-span-full pt-2 text-xs font-semibold text-muted-foreground uppercase"
          >
            {CATEGORY_LABELS[category]}
          </li>,
          ...group.map((combo) => (
            <li key={combo.id}>
              <button
                type="button"
                disabled={!combo.inStock}
                onClick={() => set(combo.id, (quantities[combo.id] ?? 0) + 1)}
                className="flex h-24 w-full flex-col justify-between rounded-xl border border-line/10 bg-surface p-3 text-left hover:border-brand/60 disabled:opacity-40"
              >
                <span className="font-medium text-cream">{combo.name}</span>
                <span className="flex justify-between text-sm">
                  <span className="tabular-nums">{vnd(combo.price)}</span>
                  {!combo.inStock && <span className="text-destructive">Hết hàng</span>}
                  {(quantities[combo.id] ?? 0) > 0 && (
                    <span className="rounded-md bg-brand px-2 text-brand-foreground tabular-nums">
                      × {quantities[combo.id]}
                    </span>
                  )}
                </span>
              </button>
            </li>
          )),
        ])}
      </ul>

      <aside
        aria-label="Giỏ bắp nước"
        className="space-y-4 rounded-xl border border-line/8 bg-surface p-4 lg:self-start"
      >
        {lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">Bấm combo bên trái để thêm vào đơn.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {lines.map((combo) => {
              const n = quantities[combo.id]!;
              return (
                <li key={combo.id} className="flex items-center gap-2">
                  <span className="flex-1 truncate">{combo.name}</span>
                  <button
                    type="button"
                    aria-label={`Bớt ${combo.name}`}
                    onClick={() => set(combo.id, n - 1)}
                    className="flex size-8 items-center justify-center rounded-md border border-line/10"
                  >
                    <Minus className="size-3.5" aria-hidden />
                  </button>
                  <span className="w-6 text-center tabular-nums">{n}</span>
                  <button
                    type="button"
                    aria-label={`Thêm ${combo.name}`}
                    onClick={() => set(combo.id, n + 1)}
                    className="flex size-8 items-center justify-center rounded-md border border-line/10"
                  >
                    <Plus className="size-3.5" aria-hidden />
                  </button>
                  <span className="w-24 text-right tabular-nums">{vnd(combo.price * n)}</span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="flex justify-between text-xl font-semibold text-cream">
          <span>Tổng</span>
          <span className="tabular-nums">{vnd(total)}</span>
        </p>
        <CashTender
          total={total}
          method={method}
          onMethod={setMethod}
          cash={cash}
          onCash={setCash}
        />
        <Button
          className="h-12 w-full rounded-xl text-base"
          disabled={busy || !canPay}
          onClick={() => void pay()}
        >
          Thu tiền
        </Button>
        {error && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/60 bg-destructive/10 p-3 text-sm text-cream"
          >
            {error}
          </p>
        )}
      </aside>
    </div>
  );
}
