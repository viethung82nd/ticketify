import {
  type AdminShowtime,
  BookingErrorCode,
  formatVnd,
  orphanSeats,
  POS_LIMITS,
  type PosCheckoutResult,
  PosPaymentMethod,
  PosShiftErrorCode,
  PublicSeatStatus,
  type ShowtimeSeat,
  StaffErrorCode,
} from '@ticketify/shared';
import { ArrowLeft, Minus, Plus, TriangleAlert } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cashOf } from '@/features/staff/cash';
import { CashTender } from './cash-tender';
import { Input } from '@/components/ui/input';
import { holdErrorMessage } from '@/features/bookings/booking-errors';
import { pendingBookingOf, type TimedBooking } from '@/features/bookings/bookings-api';
import { formatCountdown, useCountdown } from '@/features/bookings/use-countdown';
import { useOvertimeRefusal } from '@/features/cinema-ops/ops-api';
import { useCombos } from '@/features/combos/combos-api';
import { SeatLegend, SeatMap } from '@/features/seats/seat-map';
import { dropTaken, takenMessage, toggleSeat } from '@/features/seats/seat-selection';
import { useSeatMap } from '@/features/seats/use-seat-map';
import { posCancel, posCheckout, posHold } from '@/features/staff/pos-api';
import { apiErrorOf, isNetworkError } from '@/lib/api-error';
import { cinemaTime } from '@/lib/cinema-time';
import { type SpecialDiscount, SpecialDiscountFields } from './pos-till';

const NO_DISCOUNT: SpecialDiscount = { amount: '', reason: '', managerEmail: '', managerPin: '' };
import { cn } from '@/lib/utils';

const vnd = (amount: number) => `${formatVnd(amount)} ₫`;

/** Vietnamese message for a refused counter request. */
function posErrorMessage(error: unknown): string {
  if (isNetworkError(error)) return 'Mất kết nối máy chủ. Bấm lại: đơn sẽ không bị ghi hai lần.';
  const apiError = apiErrorOf(error);
  switch (apiError?.code) {
    case StaffErrorCode.CASH_NOT_ENOUGH:
      return 'Tiền khách đưa chưa đủ.';
    case PosShiftErrorCode.POS_SHIFT_REQUIRED:
      return 'Chưa mở ca quầy. Mở ca ở tab Ca quầy rồi bán tiếp.';
    case StaffErrorCode.ORPHAN_SEAT:
      return 'Đơn này để lại ghế lẻ. Nhập lý do để vẫn bán.';
    case StaffErrorCode.POS_BOOKING_NOT_PAYABLE:
      return 'Giữ chỗ đã hết hạn hoặc ghế không còn. Hủy đơn và chọn lại ghế.';
    case 'ROOM_OUT_OF_SCOPE':
      return 'Phòng chiếu này không thuộc ca trực của bạn.';
    default:
      return holdErrorMessage(error);
  }
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 border-b border-line/8 pb-4">
      <h3 className="text-sm text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Countdown({ held }: { held: TimedBooking }) {
  const left = useCountdown(held.booking.expiresAt, held.serverOffsetMs ?? 0);
  return (
    <p
      className={cn(
        'rounded-lg px-3 py-2 text-sm tabular-nums',
        left < 60_000 ? 'bg-destructive/15 text-destructive' : 'bg-line/5 text-cream',
      )}
    >
      Đang giữ ghế · đơn <span className="font-mono">{held.booking.code}</span> · còn{' '}
      <span className="font-semibold">{formatCountdown(left)}</span>
    </p>
  );
}

interface Props {
  showtime: AdminShowtime;
  onBack: () => void;
  onSold: (result: PosCheckoutResult) => void;
}

/**
 * Selling tickets for one showtime at the counter (UC-S01): live seat map on the left, the cart
 * on the right. Every seat at its price; once held, the total is the API's. Two steps, as at any till: hold the seats (they are the customer's while
 * they pay; an online customer gets them only if the counter did not), then take the money.
 */
export function PosTicketSale({ showtime, onBack, onSold }: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [held, setHeld] = useState<TimedBooking | null>(null);
  const [method, setMethod] = useState<PosPaymentMethod>(PosPaymentMethod.CASH);
  const [cash, setCash] = useState('');
  const [phone, setPhone] = useState('');
  const [override, setOverride] = useState('');
  const [special, setSpecial] = useState<SpecialDiscount>(NO_DISCOUNT);
  const [notice, setNotice] = useState<{ text: string; pendingId?: string } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [busy, setBusy] = useState(false);
  const holdKey = useRef<string | null>(null);
  const seatsRef = useRef<readonly ShowtimeSeat[]>([]);
  /** Seats this counter is holding or about to hold: their realtime "held" event is our own. */
  const mine = useRef<ReadonlySet<string>>(new Set());

  const onSeatsTaken = useCallback((ids: string[]) => {
    const theirs = ids.filter((id) => !mine.current.has(id));
    if (theirs.length === 0) return;
    setSelected((current) => {
      const { selected: next, dropped } = dropTaken(seatsRef.current, current, theirs);
      if (dropped.length > 0) setNotice({ text: takenMessage(dropped) });
      return next;
    });
  }, []);
  const { query, reload } = useSeatMap(showtime.id, onSeatsTaken);
  const combos = useCombos(showtime.cinema.id);
  const map = query.data;
  const seats = useMemo(() => map?.seats ?? [], [map]);
  useEffect(() => {
    seatsRef.current = seats;
  }, [seats]);
  const byId = new Map(seats.map((seat) => [seat.id, seat]));

  const lines = held
    ? held.booking.seats.map((seat) => ({ id: seat.seatId, label: seat.label, price: seat.price }))
    : selected.flatMap((id) => {
        const seat = byId.get(id);
        return seat ? [{ id, label: seat.label, price: seat.price ?? 0 }] : [];
      });
  // Before the hold: the seat map's and the menu's prices; once held: the booking's, from the API.
  const subtotal = held
    ? held.booking.subtotal
    : lines.reduce((sum, line) => sum + line.price, 0) +
      (combos.data ?? []).reduce((sum, c) => sum + c.price * (quantities[c.id] ?? 0), 0);
  const heldDiscount = held?.booking.discount ?? 0;
  const specialAmount = Number(special.amount) || 0;
  const total = subtotal - heldDiscount - specialAmount;
  const cashValue = cashOf(cash);

  // S8: warn before the sale; the server refuses without a reason.
  const orphans = orphanSeats(
    seats.map((seat) => ({
      id: seat.id,
      row: seat.row,
      number: seat.number,
      free: seat.status === PublicSeatStatus.AVAILABLE && seat.price !== null,
    })),
    lines.map((line) => line.id),
  );

  const toggle = (seat: ShowtimeSeat) => {
    if (held || busy) return;
    const result = toggleSeat(seats, selected, seat, POS_LIMITS.seatsMax);
    setSelected(result.selected);
    setAnnouncement(result.message);
    holdKey.current = null;
    if (!result.refused) setNotice(null);
  };

  const overtime = useOvertimeRefusal();
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try {
      await action();
    } catch (error) {
      const code = apiErrorOf(error)?.code;
      if (code === BookingErrorCode.SEAT_UNAVAILABLE || code === BookingErrorCode.SEAT_LOCKED) {
        await reload();
      }
      setNotice({
        text: overtime(error) ?? posErrorMessage(error),
        pendingId: pendingBookingOf(error)?.existingBookingId,
      });
    } finally {
      setBusy(false);
    }
  };

  const hold = () =>
    run(async () => {
      holdKey.current ??= crypto.randomUUID();
      mine.current = new Set(selected);
      const comboItems = Object.entries(quantities)
        .filter(([, n]) => n > 0)
        .map(([comboId, quantity]) => ({ comboId, quantity }));
      try {
        setHeld(
          await posHold(
            {
              showtimeId: showtime.id,
              seatIds: [...selected].sort(),
              comboItems,
              ...(phone.trim() ? { customerPhone: phone.trim() } : {}),
            },
            holdKey.current,
          ),
        );
      } catch (error) {
        mine.current = new Set();
        throw error;
      }
    });

  const drop = (id: string) =>
    run(async () => {
      await posCancel(id);
      if (held?.booking.id === id) {
        setHeld(null);
        mine.current = new Set();
      }
      holdKey.current = null;
      await reload();
    });

  const checkout = () =>
    run(async () => {
      if (!held) return;
      const result = await posCheckout(held.booking.id, {
        method,
        ...(method === PosPaymentMethod.CASH ? { cashReceived: cashValue } : {}),
        ...(override.trim() ? { orphanOverrideReason: override.trim() } : {}),
        ...(specialAmount > 0
          ? {
              managerDiscount: {
                amount: specialAmount,
                reason: special.reason.trim(),
                managerEmail: special.managerEmail.trim(),
                managerPin: special.managerPin,
              },
            }
          : {}),
      });
      setSpecial(NO_DISCOUNT);
      onSold(result);
    });

  const canPay =
    held !== null &&
    (orphans.length === 0 || override.trim() !== '') &&
    (method === PosPaymentMethod.CARD_POS || cashValue >= total);

  return (
    <div className="grid min-h-full gap-4 p-4 lg:grid-cols-[1fr_400px]">
      <div className="min-w-0 space-y-4">
        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            className="rounded-xl"
            onClick={onBack}
            disabled={held !== null}
          >
            <ArrowLeft className="size-4" aria-hidden />
            Đổi suất
          </Button>
          <h2 className="min-w-0 truncate text-lg font-medium text-cream">
            {showtime.movie.title} · {cinemaTime(showtime.startsAt)} · {showtime.room.name}
          </h2>
        </div>
        {map ? (
          <div
            data-admin-theme="dark"
            className="space-y-3 rounded-xl border border-white/8 bg-surface p-4 text-foreground"
          >
            <SeatMap
              rows={map.showtime.room.rows}
              cols={map.showtime.room.cols}
              seats={seats}
              selected={held ? lines.map((line) => line.id) : selected}
              onToggle={toggle}
              label={`Sơ đồ ghế ${showtime.room.name}`}
            />
            <SeatLegend />
          </div>
        ) : (
          <div
            role="status"
            aria-label="Đang tải sơ đồ ghế"
            className="h-80 animate-pulse rounded-xl bg-line/5"
          />
        )}
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </div>

      <aside
        aria-label="Giỏ hàng"
        className="space-y-4 rounded-xl border border-line/8 bg-surface p-4 lg:sticky lg:top-0 lg:self-start"
      >
        <Section title={`Vé (${lines.length}/${POS_LIMITS.seatsMax})`}>
          {lines.length === 0 && (
            <p className="text-sm text-muted-foreground">Bấm ghế trên sơ đồ để thêm vé.</p>
          )}
          <ul className="space-y-2">
            {lines.map((line) => (
              <li
                key={line.id}
                className="flex items-center justify-between rounded-lg bg-line/4 px-2 py-1.5"
              >
                <span className="font-semibold text-cream">{line.label}</span>
                <span className="text-sm tabular-nums">{vnd(line.price)}</span>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Bắp nước kèm vé">
          {held ? (
            held.booking.combos.length === 0 ? (
              <p className="text-sm text-muted-foreground">Không có.</p>
            ) : (
              <ul className="text-sm">
                {held.booking.combos.map((line) => (
                  <li key={line.comboId} className="flex justify-between">
                    <span>
                      {line.quantity} × {line.name}
                    </span>
                    <span className="tabular-nums">{vnd(line.amount)}</span>
                  </li>
                ))}
              </ul>
            )
          ) : combos.data?.length === 0 ? (
            <p className="text-sm text-muted-foreground">Không có combo đang bán.</p>
          ) : (
            <ul className="max-h-40 space-y-1 overflow-y-auto text-sm">
              {(combos.data ?? []).map((combo) => {
                const n = quantities[combo.id] ?? 0;
                const set = (value: number) =>
                  setQuantities((current) => ({ ...current, [combo.id]: value }));
                return (
                  <li key={combo.id} className="flex items-center gap-2">
                    <span
                      className={cn(
                        'flex-1 truncate',
                        !combo.inStock && 'text-muted-foreground line-through',
                      )}
                    >
                      {combo.name}
                    </span>
                    <span className="text-muted-foreground tabular-nums">{vnd(combo.price)}</span>
                    <button
                      type="button"
                      aria-label={`Bớt ${combo.name}`}
                      disabled={n === 0}
                      onClick={() => set(n - 1)}
                      className="flex size-8 items-center justify-center rounded-md border border-line/10 disabled:opacity-30"
                    >
                      <Minus className="size-3.5" aria-hidden />
                    </button>
                    <span className="w-5 text-center tabular-nums">{n}</span>
                    <button
                      type="button"
                      aria-label={`Thêm ${combo.name}`}
                      disabled={!combo.inStock || n >= 10}
                      onClick={() => set(n + 1)}
                      className="flex size-8 items-center justify-center rounded-md border border-line/10 disabled:opacity-30"
                    >
                      <Plus className="size-3.5" aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        {orphans.length > 0 && (
          <div className="space-y-2 rounded-lg border border-amber-400/50 bg-amber-400/10 p-3 text-sm">
            <p className="flex items-center gap-2 text-amber-300">
              <TriangleAlert className="size-4" aria-hidden />
              Còn ghế lẻ: {orphans.map((seat) => `${seat.row}${seat.number}`).join(', ')}
            </p>
            {held && (
              <Input
                value={override}
                onChange={(event) => setOverride(event.target.value)}
                maxLength={POS_LIMITS.overrideReasonMax}
                placeholder="Lý do vẫn bán (bắt buộc)"
                aria-label="Lý do bán để lại ghế lẻ"
                className="h-9"
              />
            )}
          </div>
        )}

        <dl className="space-y-1 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Tạm tính</dt>
            <dd className="tabular-nums">{vnd(subtotal)}</dd>
          </div>
          {heldDiscount > 0 && (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Giảm</dt>
              <dd className="tabular-nums">−{vnd(heldDiscount)}</dd>
            </div>
          )}
          {specialAmount > 0 && (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Giảm đặc biệt (quản lý duyệt)</dt>
              <dd className="tabular-nums">−{vnd(specialAmount)}</dd>
            </div>
          )}
          <div className="flex justify-between text-xl font-semibold text-cream">
            <dt>Tổng</dt>
            <dd className="tabular-nums">{vnd(total)}</dd>
          </div>
        </dl>

        {!held ? (
          <div className="space-y-2">
            <Input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              inputMode="tel"
              placeholder="SĐT khách (không bắt buộc)"
              aria-label="Số điện thoại khách"
              className="h-10"
            />
            <Button
              className="h-12 w-full rounded-xl text-base"
              disabled={busy || selected.length === 0}
              onClick={() => void hold()}
            >
              Giữ ghế ({selected.length})
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <Countdown held={held} />
            <SpecialDiscountFields value={special} onChange={setSpecial} />
            <CashTender
              total={total}
              method={method}
              onMethod={setMethod}
              cash={cash}
              onCash={setCash}
            />
            <div className="grid grid-cols-[auto_1fr] gap-2">
              <Button
                variant="outline"
                className="h-12 rounded-xl"
                disabled={busy}
                onClick={() => void drop(held.booking.id)}
              >
                Hủy
              </Button>
              <Button
                className="h-12 rounded-xl text-base"
                disabled={busy || !canPay}
                onClick={() => void checkout()}
              >
                Chốt đơn
              </Button>
            </div>
          </div>
        )}

        {notice && (
          <div
            role="alert"
            className="space-y-2 rounded-lg border border-destructive/60 bg-destructive/10 p-3 text-sm text-cream"
          >
            <p>{notice.text}</p>
            {notice.pendingId && (
              <Button
                variant="outline"
                className="h-9 rounded-lg"
                disabled={busy}
                onClick={() => void drop(notice.pendingId!)}
              >
                Hủy đơn đang giữ
              </Button>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
