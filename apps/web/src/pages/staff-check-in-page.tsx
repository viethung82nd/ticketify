import {
  type AdminShowtime,
  type CheckedTicket,
  type CheckInResponse,
  CheckInResult,
  can,
  Permission,
} from '@ticketify/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, CameraOff, CircleCheck, CircleX, ScanLine, X } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { PosShowtimePicker } from '@/components/staff/pos-showtime-picker';
import { SeatIncidentPanel } from '@/components/staff/seat-incident-panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuthStore } from '@/features/auth/auth-store';
import { useCheckInProgress } from '@/features/staff/staff-api';
import { checkInFailureMessage } from '@/features/tickets/check-in-errors';
import { checkInTicket } from '@/features/tickets/tickets-api';
import { useQrScanner } from '@/features/tickets/use-qr-scanner';
import { cinemaDate, cinemaTime, cinemaToday } from '@/lib/cinema-time';
import { usePageTitle } from '@/lib/page-title';
import { cn } from '@/lib/utils';

/** One sentence per verdict. Only OK is green: everything else stops the customer at the door. */
const VERDICTS: Record<CheckInResult, string> = {
  [CheckInResult.OK]: 'Hợp lệ, mời vào',
  [CheckInResult.ALREADY_USED]: 'Vé đã được soát',
  [CheckInResult.WRONG_SHOWTIME]: 'Sai suất chiếu',
  [CheckInResult.VOID]: 'Vé đã bị hủy',
  [CheckInResult.SHOWTIME_ENDED]: 'Suất chiếu đã kết thúc',
  [CheckInResult.NOT_FOUND]: 'Không tìm thấy vé',
};

const day = (iso: string) => cinemaDate(iso).split('-').reverse().join('/');

/** "Đã soát lúc 19:02 05/12 bởi Lan": what settles a dispute at the door (S11). */
function checkedLine(ticket: CheckedTicket): string | null {
  if (!ticket.checkedInAt) return null;
  const by = ticket.checkedInByName ? ` bởi ${ticket.checkedInByName}` : '';
  return `Đã soát lúc ${cinemaTime(ticket.checkedInAt)} ${day(ticket.checkedInAt)}${by}`;
}

function Verdict({ response }: { response: CheckInResponse }) {
  const ok = response.result === CheckInResult.OK;
  const ticket = response.ticket;
  const others = response.batch && response.batch.length > 1 ? response.batch : null;
  return (
    <div
      role="status"
      aria-live="assertive"
      data-testid="check-in-verdict"
      data-result={response.result}
      className={cn(
        'rounded-2xl border-2 p-5',
        ok ? 'border-emerald-500 bg-emerald-500/15' : 'border-destructive bg-destructive/15',
      )}
    >
      <p className="flex items-center gap-3 text-3xl font-semibold text-cream">
        {ok ? (
          <CircleCheck className="size-9 shrink-0 text-emerald-400" aria-hidden />
        ) : (
          <CircleX className="size-9 shrink-0 text-destructive" aria-hidden />
        )}
        {VERDICTS[response.result]}
      </p>
      {ticket && (
        <div className="mt-4 space-y-1 text-lg">
          <p className="font-medium text-cream">
            {ticket.movieTitle} · {cinemaTime(ticket.showtimeStartsAt)}{' '}
            {day(ticket.showtimeStartsAt)}
          </p>
          <p>
            {ticket.roomName} · ghế{' '}
            <span className="text-2xl font-semibold text-cream">
              {others ? others.map((one) => one.ticket?.seatLabel).join(', ') : ticket.seatLabel}
            </span>
          </p>
          <p className="font-mono text-sm text-muted-foreground">
            Vé {ticket.code} · Đơn {ticket.bookingCode}
          </p>
          {!ok && checkedLine(ticket) && (
            <p className="font-medium text-cream">{checkedLine(ticket)}</p>
          )}
        </div>
      )}
      {others && (
        <ul className="mt-3 flex flex-wrap gap-2 text-sm">
          {others.map((one) => (
            <li
              key={one.ticket?.code}
              className={cn(
                'rounded-lg px-2.5 py-1',
                one.result === CheckInResult.OK
                  ? 'bg-emerald-500/25 text-cream'
                  : 'bg-destructive/25 text-cream',
              )}
            >
              {one.ticket?.seatLabel}: {VERDICTS[one.result]}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Progress({ showtimeId }: { showtimeId: string }) {
  const { data } = useCheckInProgress(showtimeId);
  if (!data) return null;
  const percent = data.tickets === 0 ? 0 : Math.round((data.checkedIn / data.tickets) * 100);
  return (
    <div className="space-y-1.5">
      <p className="flex justify-between text-sm">
        <span className="text-muted-foreground">Đã vào phòng</span>
        <span className="font-semibold text-cream tabular-nums">
          {data.checkedIn} / {data.tickets} vé
        </span>
      </p>
      <div
        role="progressbar"
        aria-label="Khách đã vào phòng"
        aria-valuemin={0}
        aria-valuemax={data.tickets}
        aria-valuenow={data.checkedIn}
        className="h-2.5 overflow-hidden rounded-full bg-white/10"
      >
        <div className="h-full rounded-full bg-brand" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/**
 * `/staff/check-in` (UC-S05): pick the showtime of the door, then scan. Three ways in, one
 * request: the camera, a USB scanner (it types the QR payload and Enter into the always-focused
 * field) and a ticket or booking code typed by hand. A booking code lets the whole group in.
 */
export function StaffCheckInPage() {
  usePageTitle('Soát vé');
  const queryClient = useQueryClient();
  const today = cinemaToday();
  const [date, setDate] = useState(today);
  const [showtime, setShowtime] = useState<AdminShowtime | null>(null);
  const [response, setResponse] = useState<CheckInResponse | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const showtimeId = showtime?.id;
  const mayBlock = can(
    useAuthStore((state) => state.user?.role),
    Permission.SEAT_INCIDENT,
  );
  const [view, setView] = useState<'scan' | 'seats'>('scan');
  const seatsView = view === 'seats' && showtime !== null && mayBlock;

  const submit = useCallback(
    async (body: { token?: string; code?: string }) => {
      setBusy(true);
      setFailure(null);
      try {
        setResponse(await checkInTicket({ ...body, showtimeId }));
        void queryClient.invalidateQueries({ queryKey: ['staff', 'check-in'] });
      } catch (error) {
        setResponse(null);
        setFailure(checkInFailureMessage(error));
      } finally {
        setBusy(false);
        field.current?.focus();
      }
    },
    [showtimeId, queryClient],
  );

  const onScan = useCallback((value: string) => void submit({ token: value }), [submit]);
  const { phase, error: scanError, attachVideo, start, stop } = useQrScanner(onScan);

  const submitTyped = (event: React.FormEvent) => {
    event.preventDefault();
    const typed = code.trim();
    if (!typed) return;
    setCode('');
    // A USB scanner types the whole QR payload, `{code}.{signature}`; a person types a code.
    void submit(typed.includes('.') ? { token: typed } : { code: typed });
  };

  return (
    <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,420px)_1fr]">
      <h1 className="sr-only">Soát vé</h1>
      <section aria-label="Suất chiếu đang soát" className="space-y-3">
        <PosShowtimePicker
          today={today}
          date={date}
          onDate={setDate}
          selectedId={showtimeId ?? null}
          onSelect={setShowtime}
          allowStarted
        />
      </section>

      <section aria-label="Quét vé" className="space-y-4 lg:sticky lg:top-4 lg:self-start">
        <div className="space-y-3 rounded-2xl border border-white/8 bg-surface p-4">
          {showtime ? (
            <div className="flex items-start justify-between gap-3">
              <p className="text-lg text-cream">
                <span className="font-semibold">{showtime.movie.title}</span> ·{' '}
                {cinemaTime(showtime.startsAt)} · {showtime.room.name}
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowtime(null)}
                aria-label="Bỏ chọn suất"
              >
                <X className="size-4" aria-hidden />
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Chưa chọn suất: vé của mọi suất đều được nhận. Chọn suất bên trái để chặn vé sai suất.
            </p>
          )}
          {showtime && <Progress showtimeId={showtime.id} />}
          {showtime && mayBlock && (
            <div role="group" aria-label="Việc ở cửa" className="flex rounded-xl bg-sunken p-1">
              {(
                [
                  ['scan', 'Soát vé'],
                  ['seats', 'Ghế hỏng'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={view === id}
                  onClick={() => setView(id)}
                  className={cn(
                    'h-9 flex-1 rounded-lg text-sm font-medium',
                    view === id ? 'bg-brand text-brand-foreground' : 'text-muted-foreground',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        {seatsView ? (
          <SeatIncidentPanel key={showtime.id} showtime={showtime} />
        ) : (
          <>
            <form onSubmit={submitTyped} className="flex gap-2">
              <Input
                ref={field}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="Quét QR hoặc nhập mã vé / mã đơn"
                aria-label="Mã vé hoặc mã đơn"
                autoFocus
                autoComplete="off"
                spellCheck={false}
                className="h-14 font-mono text-lg uppercase placeholder:font-sans placeholder:normal-case"
              />
              <Button
                type="submit"
                disabled={busy || code.trim() === ''}
                className="h-14 rounded-xl px-6 text-base"
              >
                <ScanLine className="size-5" aria-hidden />
                Soát
              </Button>
            </form>

            {failure && (
              <p
                role="alert"
                className="rounded-2xl border-2 border-destructive bg-destructive/15 p-4 text-cream"
              >
                {failure}
              </p>
            )}
            {response && <Verdict response={response} />}

            <div className="space-y-3 rounded-2xl border border-white/8 bg-surface p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">Không có máy quét? Dùng camera.</p>
                {phase === 'scanning' ? (
                  <Button variant="outline" className="rounded-xl" onClick={stop}>
                    <CameraOff className="size-4" aria-hidden />
                    Tắt camera
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    className="rounded-xl"
                    onClick={start}
                    disabled={phase === 'unsupported' || phase === 'starting'}
                  >
                    <Camera className="size-4" aria-hidden />
                    {phase === 'starting' ? 'Đang mở…' : 'Mở camera'}
                  </Button>
                )}
              </div>
              {phase === 'unsupported' && (
                <p className="text-sm text-muted-foreground">
                  Trình duyệt này không giải mã được QR. Hãy dùng Chrome hoặc Edge, hoặc nhập mã.
                </p>
              )}
              {scanError && <p className="text-sm text-destructive">{scanError}</p>}
              <div
                className={
                  phase === 'scanning'
                    ? 'overflow-hidden rounded-xl border border-brand/40'
                    : 'hidden'
                }
              >
                <video
                  ref={attachVideo}
                  muted
                  playsInline
                  aria-label="Hình ảnh từ camera để quét mã QR"
                  className="aspect-video w-full bg-black object-cover"
                />
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
