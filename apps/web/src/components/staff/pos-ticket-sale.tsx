import {
  type AdminShowtime,
  Audience,
  audienceDiscount,
  BookingErrorCode,
  formatVnd,
  orphanSeats,
  POS_LIMITS,
  type PosCheckoutResult,
  PosPaymentMethod,
  PublicSeatStatus,
  type ShowtimeSeat,
  StaffErrorCode,
} from '@ticketify/shared';
import { ArrowLeft, Banknote, CreditCard, Minus, Plus, TriangleAlert } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { holdErrorMessage } from '@/features/bookings/booking-errors';
import { pendingBookingOf, type TimedBooking } from '@/features/bookings/bookings-api';
import { formatCountdown, useCountdown } from '@/features/bookings/use-countdown';
import { useCombos } from '@/features/combos/combos-api';
import { SeatLegend, SeatMap } from '@/features/seats/seat-map';
import { dropTaken, takenMessage, toggleSeat } from '@/features/seats/seat-selection';
import { useSeatMap } from '@/features/seats/use-seat-map';
import { AUDIENCE_LABELS } from '@/features/staff/audience-labels';
import { posCancel, posCheckout, posHold } from '@/features/staff/pos-api';
import { apiErrorOf, isNetworkError } from '@/lib/api-error';
import { cinemaTime } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

const vnd = (amount: number) => `${formatVnd(amount)} ₫`;

/** Banknotes a customer usually hands over, for one-tap cash entry. */
const QUICK_CASH = [50_000, 100_000, 200_000, 500_000];

interface SeatChoice {
  audience: Audience;
  verified: boolean;
}

/** Vietnamese message for a refused counter request. */
function posErrorMessage(error: unknown): string {
  if (isNetworkError(error)) return 'Mất kết nối máy chủ. Bấm lại: đơn sẽ không bị ghi hai lần.';
  const apiError = apiErrorOf(error);
  switch (apiError?.code) {
    case StaffErrorCode.CASH_NOT_ENOUGH:
      return 'Tiền khách đưa chưa đủ.';
    case StaffErrorCode.AUDIENCE_NOT_VERIFIED:
      return 'Hãy xác nhận đã kiểm tra giấy tờ cho mọi vé giảm giá.';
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
    <section className="space-y-2 border-b border-white/8 pb-4">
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
        left < 60_000 ? 'bg-destructive/15 text-destructive' : 'bg-white/5 text-cream',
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
 * Selling tickets for one showtime at the counter (UC-S01, S04): live seat map on the left, the
 * cart on the right. Two steps, as at any till: hold the seats (they are the customer's while
 * they pay; an online customer gets them only if the counter did not), then take the money.
 */
export function PosTicketSale({ showtime, onBack, onSold }: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [choices, setChoices] = useState<Record<string, SeatChoice>>({});
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [held, setHeld] = useState<TimedBooking | null>(null);
  const [method, setMethod] = useState<PosPaymentMethod>(PosPaymentMethod.CASH);
  const [cash, setCash] = useState('');
  const [phone, setPhone] = useState('');
  const [override, setOverride] = useState('');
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
  const combos = useCombos();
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
  const choiceOf = (id: string): SeatChoice =>
    choices[id] ?? { audience: Audience.ADULT, verified: false };
  const seatsTotal = lines.reduce((sum, line) => sum + line.price, 0);
  const discount = lines.reduce(
    (sum, line) => sum + audienceDiscount(line.price, choiceOf(line.id).audience),
    0,
  );
  const combosTotal = held
    ? held.booking.combos.reduce((sum, line) => sum + line.amount, 0)
    : (combos.data ?? []).reduce((sum, c) => sum + c.price * (quantities[c.id] ?? 0), 0);
  const total = seatsTotal + combosTotal - discount;
  const cashValue = Number(cash.replace(/\D/g, '')) || 0;
  const unchecked = lines.some((line) => {
    const choice = choiceOf(line.id);
    return choice.audience !== Audience.ADULT && !choice.verified;
  });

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
        text: posErrorMessage(error),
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
        seats: lines.map((line) => ({ seatId: line.id, ...choiceOf(line.id) })),
        method,
        ...(method === PosPaymentMethod.CASH ? { cashReceived: cashValue } : {}),
        ...(override.trim() ? { orphanOverrideReason: override.trim() } : {}),
      });
      onSold(result);
    });

  const canPay =
    held !== null &&
    !unchecked &&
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
          <div className="space-y-3 rounded-xl border border-white/8 bg-surface p-4">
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
            className="h-80 animate-pulse rounded-xl bg-white/5"
          />
        )}
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </div>

      <aside
        aria-label="Giỏ hàng"
        className="space-y-4 rounded-xl border border-white/8 bg-surface p-4 lg:sticky lg:top-0 lg:self-start"
      >
        <Section title={`Vé (${lines.length}/${POS_LIMITS.seatsMax})`}>
          {lines.length === 0 && (
            <p className="text-sm text-muted-foreground">Bấm ghế trên sơ đồ để thêm vé.</p>
          )}
          <ul className="space-y-2">
            {lines.map((line) => {
              const choice = choiceOf(line.id);
              const off = audienceDiscount(line.price, choice.audience);
              const set = (patch: Partial<SeatChoice>) =>
                setChoices((current) => ({ ...current, [line.id]: { ...choice, ...patch } }));
              return (
                <li key={line.id} className="space-y-1.5 rounded-lg bg-white/4 p-2">
                  <div className="flex items-center gap-2">
                    <span className="w-10 font-semibold text-cream">{line.label}</span>
                    <Select
                      aria-label={`Đối tượng ghế ${line.label}`}
                      value={choice.audience}
                      onChange={(event) =>
                        set({ audience: event.target.value as Audience, verified: false })
                      }
                      className="h-9 flex-1"
                    >
                      {Object.values(Audience).map((audience) => (
                        <option key={audience} value={audience}>
                          {AUDIENCE_LABELS[audience]}
                        </option>
                      ))}
                    </Select>
                    <span className="w-24 text-right text-sm tabular-nums">
                      {vnd(line.price - off)}
                    </span>
                  </div>
                  {choice.audience !== Audience.ADULT && (
                    <label className="flex items-center gap-2 pl-12 text-sm">
                      <input
                        type="checkbox"
                        checked={choice.verified}
                        onChange={(event) => set({ verified: event.target.checked })}
                        className="size-4 accent-brand"
                      />
                      Đã kiểm tra thẻ HSSV / giấy tờ
                    </label>
                  )}
                </li>
              );
            })}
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
                      className="flex size-8 items-center justify-center rounded-md border border-white/10 disabled:opacity-30"
                    >
                      <Minus className="size-3.5" aria-hidden />
                    </button>
                    <span className="w-5 text-center tabular-nums">{n}</span>
                    <button
                      type="button"
                      aria-label={`Thêm ${combo.name}`}
                      disabled={!combo.inStock || n >= 10}
                      onClick={() => set(n + 1)}
                      className="flex size-8 items-center justify-center rounded-md border border-white/10 disabled:opacity-30"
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
            <p className="flex items-center gap-2 text-amber-200">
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
            <dd className="tabular-nums">{vnd(seatsTotal + combosTotal)}</dd>
          </div>
          {discount > 0 && (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Giảm theo đối tượng</dt>
              <dd className="tabular-nums">−{vnd(discount)}</dd>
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
            <div
              role="radiogroup"
              aria-label="Phương thức thanh toán"
              className="grid grid-cols-2 gap-2"
            >
              {[
                { value: PosPaymentMethod.CASH, label: 'Tiền mặt', icon: Banknote },
                { value: PosPaymentMethod.CARD_POS, label: 'Thẻ / CK', icon: CreditCard },
              ].map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={method === value}
                  onClick={() => setMethod(value)}
                  className={cn(
                    'flex h-11 items-center justify-center gap-2 rounded-xl border text-sm font-medium',
                    method === value
                      ? 'border-brand bg-brand text-brand-foreground'
                      : 'border-white/10',
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                  {label}
                </button>
              ))}
            </div>
            {method === PosPaymentMethod.CASH && (
              <div className="space-y-2">
                <Input
                  value={cash ? formatVnd(cashValue) : ''}
                  onChange={(event) => setCash(event.target.value)}
                  inputMode="numeric"
                  placeholder="Khách đưa"
                  aria-label="Tiền khách đưa"
                  className="h-12 text-lg tabular-nums"
                />
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCash(String(total))}
                    className="h-9 rounded-lg border border-white/10 px-3 text-sm"
                  >
                    Đủ tiền
                  </button>
                  {QUICK_CASH.filter((note) => note >= total || note >= 100_000).map((note) => (
                    <button
                      key={note}
                      type="button"
                      onClick={() => setCash(String(note))}
                      className="h-9 rounded-lg border border-white/10 px-3 text-sm tabular-nums"
                    >
                      {formatVnd(note)}
                    </button>
                  ))}
                </div>
                <p className="flex justify-between text-lg">
                  <span className="text-muted-foreground">Tiền thừa</span>
                  <span
                    className={cn(
                      'font-semibold tabular-nums',
                      cashValue < total ? 'text-destructive' : 'text-brand',
                    )}
                  >
                    {cashValue < total ? `thiếu ${vnd(total - cashValue)}` : vnd(cashValue - total)}
                  </span>
                </p>
              </div>
            )}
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
