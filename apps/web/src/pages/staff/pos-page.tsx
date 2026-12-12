import { type AdminShowtime, formatVnd, type PosCheckoutResult } from '@ticketify/shared';
import { CircleCheck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { PosConcessions } from '@/components/staff/pos-concessions';
import { PosLookup, PrintTicketsButton } from '@/components/staff/pos-lookup';
import { PosTill } from '@/components/staff/pos-till';
import { PosShowtimePicker } from '@/components/staff/pos-showtime-picker';
import { PosTicketSale } from '@/components/staff/pos-ticket-sale';
import { Button } from '@/components/ui/button';
import { cinemaToday } from '@/lib/cinema-time';
import { useFocusOnMount } from '@/lib/focus';
import { usePageTitle } from '@/lib/page-title';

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

/** Tickets for one showtime, from picking it to the change handed back (UC-S01, S04). */
function TicketsTab() {
  const today = cinemaToday();
  const [date, setDate] = useState(today);
  const [showtime, setShowtime] = useState<AdminShowtime | null>(null);
  const [sold, setSold] = useState<PosCheckoutResult | null>(null);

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
        onSold={setSold}
      />
    );
  }
  return (
    <div className="p-4">
      <PosShowtimePicker
        today={today}
        date={date}
        onDate={setDate}
        selectedId={null}
        onSelect={setShowtime}
      />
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
  const panels: Record<Tab, ReactNode> = {
    tickets: <TicketsTab />,
    snacks: <PosConcessions />,
    lookup: <PosLookup />,
    till: <PosTill />,
  };
  return (
    <div>
      <h1 className="sr-only">Bán vé tại quầy</h1>
      <div role="tablist" aria-label="Quầy" className="flex gap-1 border-b border-line/8 px-4 pt-3">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            id={`tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            onClick={() => setTab(id)}
            className={
              tab === id
                ? '-mb-px rounded-t-lg border border-b-0 border-line/8 bg-background px-4 py-2.5 text-sm font-medium text-brand'
                : 'px-4 py-2.5 text-sm text-muted-foreground hover:text-cream'
            }
          >
            {label}
          </button>
        ))}
      </div>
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
