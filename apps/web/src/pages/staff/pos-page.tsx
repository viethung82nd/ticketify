import { type AdminShowtime, formatVnd, type PosCheckoutResult } from '@ticketify/shared';
import { CircleCheck } from 'lucide-react';
import { useState } from 'react';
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
      <Button className="h-12 w-full rounded-xl text-base" onClick={onNext}>
        Đơn mới
      </Button>
    </section>
  );
}

/** `/staff/pos`: the counter (UC-S01, S04). */
export function PosPage() {
  usePageTitle('Bán vé tại quầy');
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
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-medium text-cream">Chọn suất chiếu</h1>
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
