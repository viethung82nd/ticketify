import { PublicSeatStatus, rowLabel, SeatType, type ShowtimeSeat } from '@ticketify/shared';
import { Clock, Lock } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { groupOf, isSelectable, seatAriaLabel } from './seat-selection';

/**
 * Seat looks: a dark auditorium where the seats are muted (graphite, dark gold for VIP, velvet for
 * couple seats) and the seats you pick are the only bright ones in the room. A free seat shows its
 * label ("C4"); a type is told by more than colour (VIP has a thick gold cap, couple seats are a
 * joined pair) and a taken seat by its icon.
 */
const TYPE_CLASSES: Record<SeatType, string> = {
  [SeatType.STANDARD]: 'bg-[#3b3d44] text-cream/80 border-t border-line/15',
  [SeatType.VIP]: 'bg-[#5b5232] text-[#f6efc4] border-t-[3px] border-[#e2c766]',
  [SeatType.COUPLE]: 'bg-[#5c3438] text-[#f7dfe0] border-t border-line/15',
};
const HELD_CLASSES = 'bg-transparent text-line/55 border border-dashed border-line/35';
const SOLD_CLASSES = 'bg-line/[0.04] text-line/40 border border-line/8';
const OFF_CLASSES =
  'bg-transparent text-line/30 border border-line/8 overflow-hidden after:pointer-events-none after:absolute after:top-1/2 after:left-[-3px] after:h-[2px] after:w-[calc(100%+6px)] after:-rotate-45 after:bg-line/25';
const SELECTED_CLASSES = 'bg-brand text-brand-foreground border-transparent';

type Look = 'free' | 'held' | 'sold' | 'off';

const lookOf = (seat: ShowtimeSeat): Look => {
  if (seat.status === PublicSeatStatus.UNAVAILABLE || seat.price === null) return 'off';
  if (seat.status === PublicSeatStatus.HELD) return 'held';
  if (seat.status === PublicSeatStatus.SOLD) return 'sold';
  return 'free';
};

function SeatFace({ seat }: { seat: ShowtimeSeat }) {
  const look = lookOf(seat);
  if (look === 'held') return <Clock className="size-3.5" aria-hidden />;
  if (look === 'sold') return <Lock className="size-3.5" aria-hidden />;
  return <>{look === 'off' ? '' : seat.label}</>;
}

const seatClasses = (seat: ShowtimeSeat): string => {
  switch (lookOf(seat)) {
    case 'held':
      return HELD_CLASSES;
    case 'sold':
      return SOLD_CLASSES;
    case 'off':
      return OFF_CLASSES;
    default:
      return TYPE_CLASSES[seat.type];
  }
};

interface SeatMapProps {
  rows: number;
  cols: number;
  seats: readonly ShowtimeSeat[];
  selected: readonly string[];
  onToggle: (seat: ShowtimeSeat) => void;
  label: string;
}

/**
 * Interactive seat grid (ROADMAP 2.12): screen on top, rows labelled on the left, couple seats
 * drawn as one joined pair.
 *
 * Keyboard: the grid is ONE tab stop (roving tabindex); arrows move between seats (gaps are
 * skipped), Home/End jump to the ends of the row, Enter or Space toggles the seat. Every seat says
 * "Hàng B, ghế 5, VIP, còn trống, chưa chọn"; seats that cannot be picked stay focusable
 * (`aria-disabled`) so their state can still be read.
 */
export function SeatMap({ rows, cols, seats, selected, onToggle, label }: SeatMapProps) {
  const rowLabels = useMemo(() => Array.from({ length: rows }, (_, i) => rowLabel(i)), [rows]);
  const byPosition = useMemo(
    () => new Map(seats.map((seat) => [`${seat.row}-${seat.number}`, seat])),
    [seats],
  );
  const seatAt = (r: number, c: number) => byPosition.get(`${rowLabels[r] ?? ''}-${c + 1}`);
  const first = useMemo(() => {
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        if (byPosition.has(`${rowLabels[r] ?? ''}-${c + 1}`)) return { r, c };
    return { r: 0, c: 0 };
  }, [rows, cols, rowLabels, byPosition]);
  const [focus, setFocus] = useState<{ r: number; c: number } | null>(null);
  const current = focus && seatAt(focus.r, focus.c) ? focus : first;
  const cellRefs = useRef(new Map<string, HTMLButtonElement>());
  const chosen = new Set(selected);

  /** Next seat from the current cell in direction (dr, dc), skipping gaps; stays put at an edge. */
  const step = (dr: number, dc: number) => {
    let { r, c } = current;
    for (;;) {
      r += dr;
      c += dc;
      if (r < 0 || r >= rows || c < 0 || c >= cols) return current;
      if (seatAt(r, c)) return { r, c };
    }
  };
  const edge = (toEnd: boolean) => {
    const order = Array.from({ length: cols }, (_, i) => (toEnd ? cols - 1 - i : i));
    const c = order.find((col) => seatAt(current.r, col));
    return c === undefined ? current : { r: current.r, c };
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, () => { r: number; c: number }> = {
      ArrowUp: () => step(-1, 0),
      ArrowDown: () => step(1, 0),
      ArrowLeft: () => step(0, -1),
      ArrowRight: () => step(0, 1),
      Home: () => edge(false),
      End: () => edge(true),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    const target = move();
    setFocus(target);
    cellRefs.current.get(`${target.r}-${target.c}`)?.focus();
  };

  return (
    <div className="mx-auto w-fit">
      {/* The screen: a curved line of light, its glow falling faintly over the front rows. */}
      <div aria-hidden className="relative mx-auto mb-10 w-4/5">
        <svg viewBox="0 0 400 20" preserveAspectRatio="none" className="h-5 w-full">
          <path
            d="M2 18 Q200 -6 398 18"
            fill="none"
            stroke="var(--cream)"
            strokeOpacity="0.85"
            strokeWidth="2"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="pointer-events-none absolute inset-x-0 top-3 h-32 bg-gradient-to-b from-line/[0.06] to-line/0 [mask-image:linear-gradient(to_right,transparent,black_25%,black_75%,transparent)]" />
        <p aria-hidden className="mt-1 text-center text-xs text-muted-foreground">
          Màn hình
        </p>
      </div>
      <div
        role="grid"
        aria-label={label}
        aria-rowcount={rows}
        aria-colcount={cols + 1}
        onKeyDown={onKeyDown}
        className="relative space-y-2"
      >
        {rowLabels.map((row, r) => (
          <div key={row} role="row" className="flex items-center gap-1.5">
            <span
              role="rowheader"
              className="flex w-6 items-center justify-center text-xs text-muted-foreground tabular-nums"
            >
              {row}
            </span>
            {Array.from({ length: cols }, (_, c) => {
              const seat = seatAt(r, c);
              if (!seat) return <span key={c} role="gridcell" className="size-8" />;
              const group = groupOf(seats, seat);
              const partner = group.find((item) => item.id !== seat.id);
              const joinsRight = partner?.row === seat.row && partner.number === seat.number + 1;
              const joinsLeft = partner?.row === seat.row && partner.number === seat.number - 1;
              const isSelected = chosen.has(seat.id);
              const isFocus = current.r === r && current.c === c;
              return (
                <span key={seat.id} role="gridcell" className="relative">
                  <button
                    ref={(el) => {
                      if (el) cellRefs.current.set(`${r}-${c}`, el);
                      else cellRefs.current.delete(`${r}-${c}`);
                    }}
                    type="button"
                    tabIndex={isFocus ? 0 : -1}
                    aria-label={seatAriaLabel(seats, seat, isSelected)}
                    aria-pressed={isSelected}
                    aria-disabled={!isSelectable(seat) && !isSelected ? true : undefined}
                    data-seat={seat.label}
                    data-status={seat.status}
                    onFocus={() => setFocus({ r, c })}
                    onClick={() => onToggle(seat)}
                    className={cn(
                      'relative flex size-8 items-center justify-center rounded-t-lg rounded-b-[4px] text-[10px] leading-none font-semibold tracking-tight tabular-nums transition-[box-shadow,background-color,color] duration-150 ease-(--ease-out) outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cream',
                      seatClasses(seat),
                      joinsRight && 'rounded-r-none border-r-0',
                      joinsLeft && 'rounded-l-none border-l-0',
                      isSelected && SELECTED_CLASSES,
                      isSelectable(seat) || isSelected
                        ? 'cursor-pointer hover:ring-1 hover:ring-line/60'
                        : 'cursor-not-allowed',
                    )}
                  >
                    <SeatFace seat={seat} />
                  </button>
                  {joinsRight && (
                    <span
                      aria-hidden
                      className={cn(
                        'absolute inset-y-0 -right-1.5 z-10 w-1.5 border-y',
                        isSelected
                          ? 'border-transparent bg-brand'
                          : lookOf(seat) === 'free'
                            ? 'border-transparent bg-[#5c3438]'
                            : 'border-line/8 bg-line/[0.04]',
                      )}
                    />
                  )}
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function LegendItem({ swatch, children }: { swatch: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      {swatch}
      <span>{children}</span>
    </li>
  );
}

const SWATCH =
  'relative flex size-6 items-center justify-center rounded-t-md rounded-b-[3px] text-[11px] font-medium';

export function SeatLegend() {
  return (
    <ul
      aria-label="Chú thích sơ đồ ghế"
      className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm text-muted-foreground"
    >
      <LegendItem swatch={<span aria-hidden className={cn(SWATCH, TYPE_CLASSES.STANDARD)} />}>
        Thường
      </LegendItem>
      <LegendItem swatch={<span aria-hidden className={cn(SWATCH, TYPE_CLASSES.VIP)} />}>
        VIP
      </LegendItem>
      <LegendItem
        swatch={
          <span aria-hidden className="flex">
            <span className={cn(SWATCH, TYPE_CLASSES.COUPLE, 'rounded-r-none')} />
            <span className={cn(SWATCH, TYPE_CLASSES.COUPLE, 'rounded-l-none')} />
          </span>
        }
      >
        Đôi
      </LegendItem>
      <LegendItem
        swatch={
          <span aria-hidden className={cn(SWATCH, TYPE_CLASSES.STANDARD, SELECTED_CLASSES)} />
        }
      >
        Đang chọn
      </LegendItem>
      <LegendItem
        swatch={
          <span aria-hidden className={cn(SWATCH, HELD_CLASSES)}>
            <Clock className="size-3" />
          </span>
        }
      >
        Đang giữ
      </LegendItem>
      <LegendItem
        swatch={
          <span aria-hidden className={cn(SWATCH, SOLD_CLASSES)}>
            <Lock className="size-3" />
          </span>
        }
      >
        Đã bán
      </LegendItem>
      <LegendItem swatch={<span aria-hidden className={cn(SWATCH, OFF_CLASSES)} />}>
        Không bán
      </LegendItem>
    </ul>
  );
}
