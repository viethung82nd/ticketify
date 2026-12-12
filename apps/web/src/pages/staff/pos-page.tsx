import {
  formatVnd,
  type PosCheckoutResult,
  PosShiftStatus,
  type StaffShowtime,
} from '@ticketify/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CircleCheck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { PosConcessions } from '@/components/staff/pos-concessions';
import { PosLookup, PrintTicketsButton } from '@/components/staff/pos-lookup';
import { PosTill } from '@/components/staff/pos-till';
import { PosShowtimePicker } from '@/components/staff/pos-showtime-picker';
import { PosTicketSale } from '@/components/staff/pos-ticket-sale';
import { Button } from '@/components/ui/button';
import { useMyTills } from '@/features/cinema-ops/ops-api';
import { cinemaToday } from '@/lib/cinema-time';
import { useFocusOnMount } from '@/lib/focus';
import { usePageTitle } from '@/lib/page-title';
import { cn } from '@/lib/utils';

const vnd = (amount: number) => `${formatVnd(amount)} ₫`;

/** The sale went through: the change to hand back, in big type, and the way to the next one. */
function Sold({ result, onNext }: { result: PosCheckoutResult; onNext: () => void }) {
  const ref = useFocusOnMount<HTMLHeadingElement>();
  return (
    <section className="mx-auto max-w-lg space-y-5 p-6 text-center">
      <CircleCheck className="mx-auto size-14 text-brand" aria-hidden />
      <h2 ref={ref} tabIndex={-1} className="text-2xl font-medium text-cream outline-none">
        Đã chốt đơn {result.booking.code}
      </h2>
      <p className="text-muted-foreground">
        {result.booking.seats.map((seat) => seat.label).join(', ')} · {result.booking.movie.title}
      </p>
      {result.change !== null && (
        <p className="rounded-xl bg-brand/10 p-4 text-3xl font-semibold text-brand tabular-nums">
          Trả lại {vnd(result.change)}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <PrintTicketsButton bookingId={result.booking.id} />
        <Button className="h-12 rounded-xl text-base" onClick={onNext}>
          Đơn mới
        </Button>
      </div>
    </section>
  );
}

type Tab = 'tickets' | 'snacks' | 'lookup' | 'till';

const TABS: { id: Tab; label: string }[] = [
  { id: 'tickets', label: 'Vé & suất chiếu' },
  { id: 'snacks', label: 'Bắp nước' },
  { id: 'lookup', label: 'Tra cứu / In lại' },
  { id: 'till', label: 'Ca quầy' },
];

/** Tickets for one showtime, from picking it to the change handed back (UC-S01). */
function TicketsTab() {
  const today = cinemaToday();
  const [date, setDate] = useState(today);
  const [showtime, setShowtime] = useState<StaffShowtime | null>(null);
  const [sold, setSold] = useState<PosCheckoutResult | null>(null);
  const client = useQueryClient();

  if (sold) {
    return (
      <Sold
        result={sold}
        onNext={() => {
          setSold(null);
          setShowtime(null);
        }}
      />
    );
  }
  if (showtime) {
    return (
      <PosTicketSale
        key={showtime.id}
        showtime={showtime}
        onBack={() => setShowtime(null)}
        onSold={(result) => {
          setSold(result);
          void client.invalidateQueries({ queryKey: ['staff'] });
        }}
      />
    );
  }
  return (
    <div className="mx-auto max-w-5xl p-4">
      <PosShowtimePicker today={today} date={date} onDate={setDate} onSelect={setShowtime} />
    </div>
  );
}

/** Nothing is sold outside an open shift (the API refuses it): say so before the cashier tries. */
function ShiftNotice({ onOpen }: { onOpen: () => void }) {
  const { data } = useMyTills();
  if (!data || data.some((till) => till.status === PosShiftStatus.OPEN)) return null;
  return (
    <div
      role="status"
      className="mx-4 mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-destructive/60 bg-destructive/10 p-3 text-sm text-cream"
    >
      <p className="flex-1">Chưa mở ca quầy. Mở ca trước khi bán vé hoặc bắp nước.</p>
      <Button className="h-11 rounded-xl" onClick={onOpen}>
        Mở ca
      </Button>
    </div>
  );
}

/**
 * `/staff/pos`: the counter. Every tab stays mounted, so a cart in progress survives a quick
 * look-up in another tab.
 */
export function PosPage() {
  usePageTitle('Bán vé tại quầy');
  const [tab, setTab] = useState<Tab>('tickets');
  const tills = useMyTills();
  const noShift = tills.data?.every((till) => till.status !== PosShiftStatus.OPEN) ?? false;
  const panels: Record<Tab, ReactNode> = {
    tickets: <TicketsTab />,
    snacks: <PosConcessions />,
    lookup: <PosLookup />,
    till: <PosTill />,
  };
  return (
    <div>
      <h1 className="sr-only">Bán vé tại quầy</h1>
      <div role="tablist" aria-label="Quầy" className="flex gap-1 border-b border-line/10 px-4">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            id={`tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            onClick={() => setTab(id)}
            className={cn(
              '-mb-px flex min-h-12 items-center gap-2 border-b-2 px-4 text-base transition-colors',
              tab === id
                ? 'border-brand bg-brand/10 font-semibold text-brand'
                : 'border-transparent text-muted-foreground hover:bg-line/5 hover:text-cream',
            )}
          >
            {label}
            {id === 'till' && noShift && (
              <span
                className="size-2 rounded-full bg-amber-300"
                role="img"
                aria-label="chưa mở ca"
              />
            )}
          </button>
        ))}
      </div>
      {tab !== 'till' && tab !== 'lookup' && <ShiftNotice onOpen={() => setTab('till')} />}
      {TABS.map(({ id }) => (
        <div
          key={id}
          id={`panel-${id}`}
          role="tabpanel"
          aria-labelledby={`tab-${id}`}
          hidden={tab !== id}
        >
          {panels[id]}
        </div>
      ))}
    </div>
  );
}
