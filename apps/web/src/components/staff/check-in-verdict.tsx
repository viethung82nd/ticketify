import { type CheckInResponse, CheckInResult } from '@ticketify/shared';
import {
  CircleCheck,
  CircleX,
  LoaderCircle,
  Lock,
  ScanLine,
  TriangleAlert,
  Undo2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { SEAT_TYPE_NAMES } from '@/features/seats/seat-selection';
import { verdictText, verdictTone } from '@/features/tickets/verdict-text';
import { cinemaTime } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

/** The door UI offers undo this long; the API allows a little more for a slow request. */
const UNDO_SECONDS = 10;

const TONES = {
  ok: { box: 'border-success bg-success/10', ink: 'text-success', Icon: CircleCheck },
  warn: { box: 'border-amber-300 bg-amber-300/12', ink: 'text-amber-300', Icon: TriangleAlert },
  stop: { box: 'border-destructive bg-destructive/10', ink: 'text-destructive', Icon: CircleX },
} as const;

interface Props {
  response: CheckInResponse | null;
  /** A request that got no verdict (network, too many typed codes). */
  failure: string | null;
  busy: boolean;
  /** Why the door cannot scan now; shown while there is no verdict to show. */
  locked: string | null;
  /** The showtime being watched, to tell a wrong room from a wrong showtime. */
  door: { roomName: string } | null;
  /** Takes back the tickets that went in; offered for UNDO_SECONDS. */
  onUndo: (codes: string[]) => void;
}

/**
 * The fixed result area of the door, readable from a step away: an icon and a word as well as the
 * colour, the seat in very large type when the customer may go in. Render it with a new `key` per
 * scan so the undo countdown starts over.
 */
export function CheckInVerdict({ response, failure, busy, locked, door, onUndo }: Props) {
  const [left, setLeft] = useState(UNDO_SECONDS);
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setLeft(left - 1), 1_000);
    return () => clearTimeout(timer);
  }, [left]);

  const frame = 'flex min-h-56 flex-col justify-center rounded-2xl border-2 p-5';

  if (!response && !failure) {
    return (
      <div className={cn(frame, 'items-center gap-2 border-dashed border-line/15 text-center')}>
        {busy ? (
          <LoaderCircle className="size-8 animate-spin text-brand" aria-hidden />
        ) : locked ? (
          <Lock className="size-8 text-muted-foreground" aria-hidden />
        ) : (
          <ScanLine className="size-8 text-muted-foreground" aria-hidden />
        )}
        <p className="text-xl font-medium text-cream">
          {busy ? 'Đang kiểm tra vé…' : locked ? 'Đang khóa soát vé' : 'Sẵn sàng quét vé'}
        </p>
        <p className="text-base text-muted-foreground">
          {busy ? 'Giữ nguyên vé' : (locked ?? 'Kết quả hiện ở đây sau mỗi lần quét')}
        </p>
      </div>
    );
  }

  if (!response) {
    return (
      <div className={cn(frame, 'gap-2', TONES.stop.box)}>
        <p className="flex items-center gap-3 text-3xl font-semibold text-destructive">
          <CircleX className="size-9 shrink-0" aria-hidden />
          CHƯA SOÁT ĐƯỢC
        </p>
        <p className="text-lg text-cream">{failure}</p>
      </div>
    );
  }

  const tone = verdictTone(response.result);
  const { Icon, box, ink } = TONES[tone];
  const text = verdictText(response, door);
  const verdicts = response.batch ?? [response];
  const admitted = verdicts.filter((one) => one.result === CheckInResult.OK && one.ticket);
  // A group where some went in: the others are listed with their reason.
  const refused =
    response.batch && tone === 'ok'
      ? verdicts.filter((one) => one.result !== CheckInResult.OK)
      : [];
  const shown = tone === 'ok' ? admitted : verdicts;
  const seats = shown
    .map((one) => one.ticket?.seatLabel)
    .filter(Boolean)
    .join(', ');
  const ticket = response.ticket;

  return (
    <div
      data-testid="check-in-verdict"
      data-result={response.result}
      className={cn(frame, 'gap-3', box)}
    >
      <div className="flex items-start justify-between gap-3">
        <p className={cn('flex items-center gap-3 text-3xl font-semibold', ink)}>
          <Icon className="size-9 shrink-0" aria-hidden />
          {text.title}
        </p>
        {admitted.length > 0 && left > 0 && (
          <Button
            variant="outline"
            className="h-11 shrink-0 rounded-xl"
            onClick={() => onUndo(admitted.map((one) => one.ticket!.code))}
          >
            <Undo2 className="size-4" aria-hidden />
            Hoàn tác lần soát này ({left}s)
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
        {seats && (
          <p className="text-7xl leading-none font-semibold text-cream tabular-nums">
            <span className="sr-only">Ghế </span>
            {seats}
          </p>
        )}
        {ticket && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-base">
            <dt className="text-muted-foreground">Mã vé</dt>
            <dd className="font-mono text-cream">{ticket.code}</dd>
            <dt className="text-muted-foreground">Số vé</dt>
            <dd className="text-cream tabular-nums">
              {shown.length} · Ghế {SEAT_TYPE_NAMES[ticket.seatType]}
            </dd>
            {tone === 'ok' && ticket.checkedInAt && (
              <>
                <dt className="text-muted-foreground">Giờ soát</dt>
                <dd className="text-cream tabular-nums">{cinemaTime(ticket.checkedInAt)}</dd>
              </>
            )}
          </dl>
        )}
      </div>

      {text.detail && <p className="text-lg font-medium text-cream">{text.detail}</p>}
      {text.hint && <p className="text-base text-cream">{text.hint}</p>}
      {refused.length > 0 && (
        <ul className="flex flex-wrap gap-2 text-sm">
          {refused.map((one) => (
            <li
              key={one.ticket?.code}
              className="rounded-lg bg-destructive/15 px-2.5 py-1 text-cream"
            >
              {one.ticket?.seatLabel}: {verdictText(one, door).title.toLowerCase()}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
