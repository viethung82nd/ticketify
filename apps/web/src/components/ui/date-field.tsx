import { isIsoDate } from '@ticketify/shared';
import { CalendarDays } from 'lucide-react';
import { useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Input } from './input';

const DMY = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const toDmy = (iso: string) => (isIsoDate(iso) ? iso.split('-').reverse().join('/') : '');

/**
 * A date written dd/MM/yyyy whatever the browser's language (a native date input follows the
 * browser's locale). Typing works; the button opens the browser's own calendar.
 */
export function DateField({
  value,
  onChange,
  label,
  id,
  className,
  small,
}: {
  value: string;
  onChange: (iso: string) => void;
  label?: string;
  id?: string;
  className?: string;
  /** 36 px high, for a toolbar. */
  small?: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const type = (text: string) => {
    setDraft(text);
    const m = DMY.exec(text.trim());
    const iso = m && `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
    if (iso && isIsoDate(iso)) onChange(iso);
  };
  return (
    <div className={cn('relative', className)}>
      <Input
        id={id}
        aria-label={label}
        inputMode="numeric"
        placeholder="dd/mm/yyyy"
        value={draft ?? toDmy(value)}
        onChange={(e) => type(e.target.value)}
        onBlur={() => setDraft(null)}
        className={cn('pr-10 tabular-nums', small && 'h-9')}
      />
      <button
        type="button"
        aria-label={label ? `Mở lịch: ${label}` : 'Mở lịch'}
        onClick={() => picker.current?.showPicker?.()}
        className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-lg text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <CalendarDays className="size-4" aria-hidden />
      </button>
      <input
        ref={picker}
        type="date"
        tabIndex={-1}
        aria-hidden
        value={value}
        onChange={(e) => e.target.value && onChange(e.target.value)}
        className="pointer-events-none absolute bottom-0 left-0 h-px w-full opacity-0"
      />
    </div>
  );
}
