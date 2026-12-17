import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast-store';
import { FormAlert } from '@/features/auth/auth-card';
import { cinemaTime } from '@/lib/cinema-time';
import { type ExtendableAssignment, extendedEnd, extendShift, useOpsMutation } from './ops-api';
import { useAction } from './ops-ui';

const CHOICES = [
  [30, '+30 phút'],
  [60, '+1 giờ'],
  [120, '+2 giờ'],
] as const;

/**
 * CINEMA_MANAGER: +30 phút, +1 giờ, +2 giờ on the cashier's assignment (`extendedEnd`), so the
 * till sells on. The API refuses an overlap with another of their shifts.
 */
export function ExtendShiftButtons({
  cinemaId,
  assignment,
  choices = CHOICES.length,
  onExtended,
}: {
  cinemaId: string;
  assignment: ExtendableAssignment;
  /** How many of +30 phút, +1 giờ, +2 giờ to offer. */
  choices?: number;
  onExtended?: () => void;
}) {
  const action = useAction();
  const extend = useOpsMutation(cinemaId, (endAt: string) =>
    extendShift(cinemaId, assignment.id, { endAt }),
  );
  const run = async (minutes: number) => {
    const endAt = extendedEnd(assignment.endAt, minutes);
    if (await action.run(() => extend.mutateAsync(endAt))) {
      toast({ tone: 'success', title: `Đã gia hạn ca đến ${cinemaTime(endAt)}` });
      onExtended?.();
    }
  };
  return (
    <div role="group" aria-label="Gia hạn ca" className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground">Gia hạn ca:</span>
      {CHOICES.slice(0, choices).map(([minutes, label]) => (
        <Button
          key={minutes}
          type="button"
          variant="outline"
          size="sm"
          disabled={action.busy}
          onClick={() => void run(minutes)}
        >
          {label}
        </Button>
      ))}
      {action.error && (
        <div className="w-full">
          <FormAlert message={action.error} />
        </div>
      )}
    </div>
  );
}
