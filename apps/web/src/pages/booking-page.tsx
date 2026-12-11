import {
  BOOKING_LIMITS,
  BookingErrorCode,
  type ComboItem,
  formatVnd,
  normalizeVoucherCode,
  onlinePriceOf,
  onlineSalesCloseAt,
  type ShowtimeSeat,
  voucherCodeSchema,
} from '@ticketify/shared';
import { useMutation } from '@tanstack/react-query';
import { AlertTriangle, ChevronLeft, Loader2, Minus, Plus, WifiOff, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import type { FromState } from '@/features/auth/route-guards';
import { AgeBadge } from '@/components/catalog/movie-card';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { type PriceLine, PriceSummary } from '@/components/booking/price-summary';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import {
  holdErrorMessage,
  ONLINE_SALES_CLOSED_MESSAGE,
  voucherErrorMessage,
} from '@/features/bookings/booking-errors';
import { ageNotices } from '@/features/bookings/age-notices';
import { holdBooking, pendingBookingOf, seatIdsOf } from '@/features/bookings/bookings-api';
import { errorCodeOf } from '@/features/catalog/catalog-errors';
import { useCombos } from '@/features/combos/combos-api';
import { CATEGORY_LABELS, groupByCategory } from '@/features/combos/categories';
import { ComboArt } from '@/features/combos/combo-art';
import { SeatLegend, SeatMap } from '@/features/seats/seat-map';
import {
  dropTaken,
  isSelectable,
  SEAT_TYPE_NAMES,
  SEATS_MAX,
  takenMessage,
  toggleSeat,
} from '@/features/seats/seat-selection';
import { type LiveState, useSeatMap } from '@/features/seats/use-seat-map';
import { cinemaDate, cinemaTime, longDayLabel } from '@/lib/cinema-time';
import { usePageTitle } from '@/lib/page-title';
import { scrollBehavior } from '@/lib/motion';
import { cn } from '@/lib/utils';

/**
 * Router state handed to the booking detail page, to compare the server's subtotal with the one
 * shown here. The subtotal, not the total: the discount is the API's alone to compute.
 */
export interface BookingPageState {
  localSubtotal?: number;
}

interface Notice {
  text: string;
  /** Existing PENDING booking to open (BOOKING_ALREADY_PENDING). */
  bookingId?: string;
  /** When it was raised: the alert is drawn anew each time, so the same text is read again. */
  at: number;
}

const vnd = (amount: number) => `${formatVnd(amount)} ₫`;

function LiveBand({ live }: { live: LiveState }) {
  if (live.phase === 'live' || live.phase === 'guest') return null;
  const failed = live.phase === 'failed';
  const text = {
    connecting: 'Đang kết nối…',
    reconnecting: 'Đang kết nối lại…',
    syncing: 'Đang làm mới sơ đồ ghế…',
    failed: live.message ?? 'Mất kết nối.',
  }[live.phase];
  return (
    <div
      role="status"
      data-live-phase={live.phase}
      className={cn(
        'flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm',
        failed
          ? 'border-destructive/40 bg-destructive/10 text-destructive'
          : 'border-line/8 bg-surface text-cream',
      )}
    >
      {failed ? (
        <WifiOff className="size-4" aria-hidden />
      ) : (
        <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
      )}
      {text}
      {live.phase === 'reconnecting' && (
        <span className="text-muted-foreground">
          Ghế hiển thị theo trạng thái cuối cùng đã biết; chưa thể đặt vé lúc này.
        </span>
      )}
    </div>
  );
}

function QuantityStepper({
  label,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label={`Số lượng ${label}`}>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label={`Bớt một ${label}`}
        disabled={value <= 0}
        onClick={() => onChange(value - 1)}
      >
        <Minus aria-hidden />
      </Button>
      <span className="w-6 text-center text-sm font-semibold tabular-nums" aria-live="polite">
        {value}
      </span>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label={`Thêm một ${label}`}
        disabled={disabled || value >= BOOKING_LIMITS.comboQuantityMax}
        onClick={() => onChange(value + 1)}
      >
        <Plus aria-hidden />
      </Button>
    </div>
  );
}

/** How long the picking must pause before the page moves on to the next part. */
const SCROLL_PAUSE_MS = 1500;

/**
 * Brings the food and drinks into view once seat picking pauses: each call restarts the wait, so
 * a run of clicks moves the page once, at the end. Left alone when already in the top half of the
 * screen (scrolled to by hand).
 */
function useScrollAfterPause() {
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return useCallback((target: HTMLElement | null) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (!target || target.getBoundingClientRect().top < window.innerHeight / 2) return;
      target.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    }, SCROLL_PAUSE_MS);
  }, []);
}

/** Names the tab; a component of its own so only the standalone page renders it. */
function PageTitle({ title }: { title: string }) {
  usePageTitle(title);
  return null;
}

/**
 * Choosing seats for one showtime (ROADMAP 2.12–2.13): realtime seat map, food and drinks, the
 * order summary and a bar stuck to the bottom with the total and "Tiếp tục", which holds the
 * seats (`POST /bookings`) and opens the booking with its countdown. Shown under the schedule of
 * the movie page (`?showtime=`), and alone on `/showtimes/:id/book` (`standalone`).
 */
export function BookingPanel({
  showtimeId,
  standalone = false,
}: {
  showtimeId: string;
  standalone?: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [selected, setSelected] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  /** The voucher code as typed; blank = no voucher. */
  const [voucherInput, setVoucherInput] = useState('');
  /** Why the code was refused, by the format check here or by the API. */
  const [voucherError, setVoucherError] = useState<string | null>(null);
  const voucherRef = useRef<HTMLInputElement>(null);
  /** Seats of the request in flight: their own `seat:held` must not read as "someone took it". */
  const submitting = useRef<Set<string> | null>(null);
  /** One Idempotency-Key per attempt: kept for a retry of the same selection, new once it changes. */
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const seatsRef = useRef<readonly ShowtimeSeat[]>([]);
  /** When the page opened: past the online cutoff the page says so up front (the API refuses too). */
  const [openedAt] = useState(() => Date.now());

  const onSeatsTaken = useCallback((seatIds: string[]) => {
    const theirs = seatIds.filter((id) => !submitting.current?.has(id));
    if (theirs.length === 0) return;
    setSelected((current) => {
      const { selected: next, dropped } = dropTaken(seatsRef.current, current, theirs);
      // The notice is role="alert": it is read out on its own, so the seat announcer stays quiet.
      if (dropped.length > 0) setNotice({ text: takenMessage(dropped), at: Date.now() });
      return next;
    });
  }, []);

  const { query, live, reload } = useSeatMap(showtimeId, onSeatsTaken);
  const map = query.data;
  const combos = useCombos(map?.showtime.cinema.id);
  const seats = useMemo(() => map?.seats ?? [], [map]);
  useEffect(() => {
    seatsRef.current = seats;
  }, [seats]);

  const byId = useMemo(() => new Map(seats.map((seat) => [seat.id, seat])), [seats]);
  const chosenSeats = selected.flatMap((id) => byId.get(id) ?? []);
  const comboItems: ComboItem[] = (combos.data ?? [])
    .filter((combo) => (quantities[combo.id] ?? 0) > 0)
    .map((combo) => ({ comboId: combo.id, quantity: quantities[combo.id] ?? 0 }));
  const seatsTotal = chosenSeats.reduce((sum, seat) => sum + (onlinePriceOf(seat) ?? 0), 0);
  const combosTotal = (combos.data ?? []).reduce(
    (sum, combo) => sum + combo.price * (quantities[combo.id] ?? 0),
    0,
  );
  const localTotal = seatsTotal + combosTotal;
  /** What is typed, checked for format: `undefined` when the field is blank. */
  const voucherParsed =
    voucherInput.trim() === '' ? undefined : voucherCodeSchema.safeParse(voucherInput);
  /** The code to send, normalized; `undefined` for none or while what is typed is not a code. */
  const voucherCode = voucherParsed?.success ? voucherParsed.data : undefined;

  const refuseVoucher = (text: string) => {
    // Focus moves to the field, whose error is its aria-describedby: no second copy elsewhere.
    setVoucherError(text);
    voucherRef.current?.focus();
  };

  const hold = useMutation({
    mutationFn: () => {
      const seatIds = [...selected].sort();
      // The voucher is part of the request hash: another code needs another key.
      const signature = JSON.stringify({ seatIds, comboItems, voucherCode });
      if (attempt.current?.signature !== signature) {
        attempt.current = { signature, key: crypto.randomUUID() };
      }
      submitting.current = new Set(seatIds);
      return holdBooking(
        { showtimeId, seatIds, comboItems, ...(voucherCode ? { voucherCode } : {}) },
        attempt.current.key,
      );
    },
    onSuccess: (booking) => {
      const state: BookingPageState = { localSubtotal: localTotal };
      void navigate(`/bookings/${booking.id}`, { state });
    },
    onError: async (error) => {
      // A voucher refusal held nothing: the seats stay chosen, the message goes under the code.
      const voucherText = voucherErrorMessage(error);
      if (voucherText) {
        setNotice(null);
        refuseVoucher(voucherText);
        return;
      }
      const code = errorCodeOf(error);
      if (code === BookingErrorCode.SEAT_UNAVAILABLE || code === BookingErrorCode.SEAT_LOCKED) {
        // Seats lost to someone else: drop exactly those, reload the map, name them.
        let taken = seatIdsOf(error);
        await reload();
        if (taken.length === 0) {
          // SEAT_LOCKED names no seat: whichever selected seat is no longer free after the reload.
          taken = selected.filter((id) => {
            const seat = seatsRef.current.find((item) => item.id === id);
            return !seat || !isSelectable(seat);
          });
        }
        const { selected: next, dropped } = dropTaken(seatsRef.current, selected, taken);
        setSelected(next);
        const text =
          dropped.length > 0
            ? takenMessage(dropped)
            : 'Ghế bạn chọn đang được người khác đặt cùng lúc. Vui lòng bấm “Tiếp tục” lại sau giây lát.';
        setNotice({ text, at: Date.now() });
        return;
      }
      if (
        code === BookingErrorCode.COMBO_NOT_AVAILABLE ||
        code === BookingErrorCode.COMBO_OUT_OF_STOCK
      ) {
        const refreshed = await combos.refetch();
        const onSale = new Set(
          (refreshed.data ?? []).filter((combo) => combo.inStock).map((combo) => combo.id),
        );
        setQuantities((current) =>
          Object.fromEntries(Object.entries(current).filter(([id]) => onSale.has(id))),
        );
      }
      if (code === BookingErrorCode.SEAT_NOT_FOUND || code === BookingErrorCode.COUPLE_INCOMPLETE) {
        await reload();
      }
      const text = holdErrorMessage(error);
      setNotice({ text, bookingId: pendingBookingOf(error)?.existingBookingId, at: Date.now() });
    },
    onSettled: () => {
      submitting.current = null;
    },
  });

  const foodRef = useRef<HTMLElement>(null);
  /** The page moves on by itself only for mouse and touch: a keyboard user keeps their place. */
  const byKeyboard = useRef(false);
  const scrollSoon = useScrollAfterPause();

  const toggle = (seat: ShowtimeSeat) => {
    if (hold.isPending) return;
    const result = toggleSeat(seats, selected, seat);
    setSelected(result.selected);
    setAnnouncement(result.message);
    if (!result.refused) setNotice(null);
    if (result.selected.length > selected.length && !byKeyboard.current) {
      scrollSoon(foodRef.current);
    }
  };

  const setQuantity = (comboId: string, quantity: number) => {
    const lines = Object.entries(quantities).filter(([id, n]) => id !== comboId && n > 0).length;
    if (quantity > 0 && lines >= BOOKING_LIMITS.comboLinesMax) {
      setAnnouncement(`Mỗi đơn tối đa ${BOOKING_LIMITS.comboLinesMax} loại combo.`);
      return;
    }
    setQuantities((current) => ({ ...current, [comboId]: quantity }));
  };

  const submit = () => {
    if (live.phase === 'guest') {
      // The seat map is open to everyone; holding seats needs an account.
      const state: FromState = { from: `${location.pathname}${location.search}` };
      void navigate('/login', { state });
      return;
    }
    if (voucherParsed && !voucherParsed.success) {
      refuseVoucher(voucherParsed.error.issues[0]?.message ?? 'Mã giảm giá không hợp lệ.');
      return;
    }
    hold.mutate();
  };

  if (query.isPending) {
    return (
      <div
        role="status"
        aria-label="Đang tải sơ đồ ghế"
        className="h-96 animate-pulse rounded-3xl bg-line/5"
      />
    );
  }
  if (!map) {
    return (
      <div>
        {errorCodeOf(query.error) === 'SHOWTIME_NOT_FOUND' ? (
          <EmptyState title="Không tìm thấy suất chiếu">
            <p>Suất chiếu không tồn tại hoặc đã bị hủy.</p>
            <Button asChild variant="outline" className="mt-4 rounded-xl">
              <Link to="/movies">Xem danh sách phim</Link>
            </Button>
          </EmptyState>
        ) : (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        )}
      </div>
    );
  }

  const { showtime } = map;
  const priceLines: PriceLine[] = [
    { key: 'seats', label: `Vé · ${chosenSeats.length} ghế`, amount: seatsTotal },
    ...(comboItems.length === 0
      ? [{ key: 'combos', label: 'Combo', amount: 0 }]
      : (combos.data ?? [])
          .filter((combo) => (quantities[combo.id] ?? 0) > 0)
          .map((combo) => {
            const quantity = quantities[combo.id] ?? 0;
            return {
              key: combo.id,
              label: `${combo.name} × ${quantity}`,
              amount: combo.price * quantity,
            };
          })),
  ];
  const salesClosed = onlineSalesCloseAt(new Date(showtime.startsAt)).getTime() <= openedAt;
  const canContinue =
    !salesClosed &&
    selected.length > 0 &&
    (live.phase === 'live' || live.phase === 'guest') &&
    !hold.isPending;
  const blockedReason = salesClosed
    ? ONLINE_SALES_CLOSED_MESSAGE
    : selected.length === 0
      ? 'Chọn ít nhất một ghế để tiếp tục.'
      : live.phase !== 'live' && live.phase !== 'guest'
        ? 'Đang chờ kết nối lại và làm mới sơ đồ ghế.'
        : null;

  const when = `${cinemaTime(showtime.startsAt)}, ${longDayLabel(cinemaDate(showtime.startsAt))}`;
  const notices = ageNotices(showtime.movie.ageRating, showtime);
  const sectionTitle = 'text-3xl font-semibold tracking-[-0.02em] text-cream sm:text-4xl';

  return (
    <div
      className="space-y-12"
      onKeyDownCapture={() => {
        byKeyboard.current = true;
      }}
      onPointerDownCapture={() => {
        byKeyboard.current = false;
      }}
    >
      {standalone && (
        <header className="space-y-3">
          <PageTitle title={`Chọn ghế – ${showtime.movie.title}`} />
          <Link
            to={`/movies/${showtime.movie.slug}`}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-cream"
          >
            <ChevronLeft className="size-4" aria-hidden />
            Thông tin phim và lịch chiếu
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <AgeBadge rating={showtime.movie.ageRating} />
            <h1 className={sectionTitle}>{showtime.movie.title}</h1>
          </div>
        </header>
      )}

      <section aria-labelledby="chon-ghe" className="space-y-5">
        <div className="space-y-1 text-center">
          <h2 id="chon-ghe" className={sectionTitle}>
            Chọn ghế · {showtime.room.name}
          </h2>
          <p className="text-sm text-muted-foreground">
            {showtime.cinema.name} · {when}
          </p>
        </div>
        {live.phase === 'guest' && (
          <p
            role="status"
            className="panel mx-auto max-w-3xl rounded-2xl px-4 py-2.5 text-center text-sm text-cream"
          >
            Bạn có thể xem sơ đồ ghế và chọn ghế. Đăng nhập khi bấm “Tiếp tục” để giữ ghế.
          </p>
        )}
        {notices.length > 0 && (
          <ul aria-label="Lưu ý về độ tuổi" className="space-y-2">
            {notices.map((text) => (
              <li
                key={text}
                className="panel flex gap-2 rounded-2xl px-4 py-2.5 text-sm text-cream"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
                {text}
              </li>
            ))}
          </ul>
        )}
        <LiveBand live={live} />
        <div className="theme-ink space-y-8 overflow-x-auto rounded-3xl bg-background p-5 sm:p-8">
          <SeatMap
            rows={showtime.room.rows}
            cols={showtime.room.cols}
            seats={seats}
            selected={selected}
            onToggle={toggle}
            label={`Sơ đồ ghế ${showtime.room.name}`}
          />
          <SeatLegend />
          <p
            role="status"
            aria-live="polite"
            data-testid="seat-announcer"
            className="min-h-5 text-center text-sm text-cream"
          >
            {announcement}
          </p>
        </div>
      </section>

      <section ref={foodRef} aria-labelledby="food-heading" className="scroll-mt-24 space-y-6">
        <div className="space-y-1 text-center">
          <h2 id="food-heading" className={sectionTitle}>
            Chọn bắp nước
          </h2>
          <p className="text-sm text-muted-foreground">Không bắt buộc. Nhận tại quầy rạp.</p>
        </div>
        {combos.isPending ? (
          <p className="text-center text-sm text-muted-foreground">Đang tải combo…</p>
        ) : combos.error ? (
          <p className="text-center text-sm text-destructive">Không tải được danh sách combo.</p>
        ) : combos.data.length === 0 ? (
          <p className="text-center text-sm text-muted-foreground">Hiện chưa có combo.</p>
        ) : (
          groupByCategory(combos.data).map(([category, list]) => (
            <section
              key={category}
              aria-labelledby={`combo-group-${category}`}
              className="space-y-3"
            >
              <h3
                id={`combo-group-${category}`}
                className="text-center text-lg font-semibold text-brand"
              >
                {CATEGORY_LABELS[category]}
              </h3>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {list.map((combo) => (
                  <li key={combo.id} className="panel flex gap-4 rounded-3xl p-3 pr-4">
                    <div
                      className={cn(
                        'flex size-24 shrink-0 items-center justify-center rounded-2xl',
                        combo.category === 'DRINK' ? 'bg-sky/30' : 'bg-peach/30',
                        !combo.inStock && 'opacity-50 grayscale',
                      )}
                    >
                      <ComboArt combo={combo} className="size-20" />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col justify-between gap-2 py-1 text-sm">
                      <div>
                        <p className="font-semibold text-cream">{combo.name}</p>
                        {combo.description && (
                          <p className="text-xs text-muted-foreground">{combo.description}</p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-cream tabular-nums">
                          {vnd(combo.price)}
                          {combo.inStock ? null : (
                            <span className="ml-2 font-medium text-destructive">Hết hàng</span>
                          )}
                        </p>
                        <QuantityStepper
                          label={combo.name}
                          disabled={!combo.inStock}
                          value={quantities[combo.id] ?? 0}
                          onChange={(next) => setQuantity(combo.id, next)}
                        />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </section>

      <section
        aria-labelledby="tom-tat-don"
        className="panel relative mx-auto flex max-w-2xl flex-col gap-5 rounded-3xl p-5 sm:p-6"
      >
        <div>
          <h2
            id="tom-tat-don"
            className="flex items-baseline justify-between text-xl font-semibold text-cream"
          >
            Tóm tắt đơn
            <span className="text-sm font-normal text-muted-foreground tabular-nums">
              {selected.length}/{SEATS_MAX} ghế
            </span>
          </h2>
          {chosenSeats.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">Chưa chọn ghế nào.</p>
          ) : (
            <ul className="mt-2 space-y-1.5 text-sm" aria-label="Danh sách ghế đã chọn">
              {chosenSeats.map((seat) => (
                <li key={seat.id} className="flex justify-between gap-3">
                  <span className="text-cream">
                    <span className="font-semibold">{seat.label}</span>{' '}
                    <span className="text-muted-foreground">{SEAT_TYPE_NAMES[seat.type]}</span>
                  </span>
                  <span className="tabular-nums">{vnd(onlinePriceOf(seat) ?? 0)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-line/10 pt-4">
          <FormField
            label="Mã giảm giá"
            error={voucherError ? { type: 'voucher', message: voucherError } : undefined}
            hint={
              showtime.isSpecial
                ? 'Suất chiếu đặc biệt không áp dụng mã giảm giá và giá thành viên.'
                : 'Không bắt buộc. Số tiền giảm được tính khi giữ ghế.'
            }
          >
            <Input
              ref={voucherRef}
              value={voucherInput}
              placeholder="Nhập mã nếu có"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              disabled={hold.isPending || showtime.isSpecial}
              className="uppercase placeholder:normal-case"
              data-testid="voucher-input"
              onChange={(event) => {
                setVoucherInput(event.target.value);
                setVoucherError(null);
              }}
              onBlur={() => setVoucherInput((value) => normalizeVoucherCode(value))}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && canContinue) submit();
              }}
            />
          </FormField>
          {voucherInput !== '' && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-1 h-8 px-2 text-muted-foreground"
              disabled={hold.isPending}
              onClick={() => {
                setVoucherInput('');
                setVoucherError(null);
                voucherRef.current?.focus();
              }}
            >
              <X aria-hidden />
              Bỏ mã
            </Button>
          )}
        </div>

        {/* Signature: the total sits below a ticket tear line. */}
        <div className="ticket-perforation pt-5">
          <PriceSummary
            lines={priceLines}
            subtotal={localTotal}
            voucher={voucherCode ? { code: voucherCode, discount: null } : null}
            total={localTotal}
            totalLabel="Tổng cộng"
            totalTestId="local-total"
            note={
              voucherCode
                ? 'Tạm tính, chưa trừ giảm giá. Máy chủ tính giảm giá và tổng tiền khi giữ ghế.'
                : 'Tạm tính. Máy chủ tính lại tổng tiền khi tạo đơn.'
            }
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            className="h-10 rounded-full px-5"
            disabled={selected.length === 0 || hold.isPending}
            onClick={() => {
              setSelected([]);
              setAnnouncement('Đã bỏ chọn tất cả ghế.');
            }}
          >
            Bỏ chọn tất cả
          </Button>
          {blockedReason && (
            <p id="continue-hint" className="text-xs text-muted-foreground">
              {blockedReason}
            </p>
          )}
        </div>
      </section>

      {/* Stuck to the bottom of the screen while the booking part is on it, like a till. */}
      <div className="sticky bottom-3 z-30 space-y-2">
        {notice && (
          <div
            key={notice.at}
            role="alert"
            className="mx-auto flex max-w-3xl gap-2 rounded-2xl border border-destructive/30 bg-surface-raised px-4 py-3 text-sm text-destructive shadow-card"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="space-y-2">
              <p>{notice.text}</p>
              {notice.bookingId && (
                <Button asChild variant="outline" size="sm" className="rounded-full text-cream">
                  <Link to={`/bookings/${notice.bookingId}`}>Xem đơn đang chờ</Link>
                </Button>
              )}
            </div>
          </div>
        )}
        <div
          role="group"
          aria-label="Đặt vé"
          className="flex flex-wrap items-center gap-x-4 border border-white/80 bg-surface-raised/95 shadow-card backdrop-blur-xl gap-y-3 rounded-3xl px-5 py-3 sm:flex-nowrap sm:rounded-full sm:py-2.5 sm:pr-2.5 sm:gap-x-6 sm:pl-7"
        >
          <div className="min-w-0 flex-1 basis-full sm:basis-auto">
            <p className="truncate font-semibold text-cream">{showtime.movie.title}</p>
            <p className="truncate text-sm text-muted-foreground">
              {showtime.cinema.name} · {showtime.room.name} · {when}
            </p>
          </div>
          <p className="min-w-0 text-sm">
            <span className="block text-xs text-muted-foreground">Ghế</span>
            <span className="block max-w-40 truncate font-semibold text-cream">
              {chosenSeats.length > 0 ? chosenSeats.map((seat) => seat.label).join(', ') : '—'}
            </span>
          </p>
          <p className="ml-auto text-right sm:ml-0">
            <span className="block text-xs text-muted-foreground">Tạm tính</span>
            <span className="block text-lg font-semibold text-cream tabular-nums">
              {vnd(localTotal)}
            </span>
          </p>
          <Button
            type="button"
            className="h-12 rounded-full px-6 text-base font-semibold sm:px-8 disabled:bg-line/10 disabled:text-muted-foreground disabled:opacity-100"
            disabled={!canContinue}
            aria-describedby={blockedReason ? 'continue-hint' : undefined}
            onClick={submit}
          >
            {hold.isPending && <Loader2 className="animate-spin" aria-hidden />}
            Tiếp tục
          </Button>
        </div>
      </div>
    </div>
  );
}

/** `/showtimes/:id/book`: the booking panel on a page of its own, for links from other pages. */
export function BookingPage() {
  const { id = '' } = useParams();
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <BookingPanel key={id} showtimeId={id} standalone />
    </div>
  );
}
