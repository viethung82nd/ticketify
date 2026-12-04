import { formatVnd, PosPaymentMethod } from '@ticketify/shared';
import { Banknote, CreditCard } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cashOf } from '@/features/staff/cash';
import { cn } from '@/lib/utils';

const vnd = (amount: number) => `${formatVnd(amount)} ₫`;

/** Banknotes a customer usually hands over, for one-tap cash entry. */
const QUICK_CASH = [50_000, 100_000, 200_000, 500_000];

interface Props {
  total: number;
  method: PosPaymentMethod;
  onMethod: (method: PosPaymentMethod) => void;
  cash: string;
  onCash: (cash: string) => void;
}

/** Cash or card, what the customer hands over, and the change, in big type. */
export function CashTender({ total, method, onMethod, cash, onCash }: Props) {
  const received = cashOf(cash);
  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label="Phương thức thanh toán" className="grid grid-cols-2 gap-2">
        {[
          { value: PosPaymentMethod.CASH, label: 'Tiền mặt', icon: Banknote },
          { value: PosPaymentMethod.CARD_POS, label: 'Thẻ / CK', icon: CreditCard },
        ].map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={method === value}
            onClick={() => onMethod(value)}
            className={cn(
              'flex h-11 items-center justify-center gap-2 rounded-xl border text-sm font-medium',
              method === value ? 'border-brand bg-brand text-brand-foreground' : 'border-white/10',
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
            value={cash ? formatVnd(received) : ''}
            onChange={(event) => onCash(event.target.value)}
            inputMode="numeric"
            placeholder="Khách đưa"
            aria-label="Tiền khách đưa"
            className="h-12 text-lg tabular-nums"
          />
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => onCash(String(total))}
              className="h-9 rounded-lg border border-white/10 px-3 text-sm"
            >
              Đủ tiền
            </button>
            {QUICK_CASH.filter((note) => note > total).map((note) => (
              <button
                key={note}
                type="button"
                onClick={() => onCash(String(note))}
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
                received < total ? 'text-destructive' : 'text-brand',
              )}
            >
              {received < total ? `thiếu ${vnd(total - received)}` : vnd(received - total)}
            </span>
          </p>
        </div>
      )}
    </div>
  );
}
