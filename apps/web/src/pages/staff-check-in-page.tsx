import {
  type AdminShowtime,
  type CheckInResponse,
  CheckInResult,
  can,
  Permission,
  type ShowtimeTicket,
} from '@ticketify/shared';
import { useQueryClient } from '@tanstack/react-query';
import {
  Camera,
  CameraOff,
  DoorOpen,
  Lock,
  RotateCw,
  ScanLine,
  TriangleAlert,
  Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckInVerdict } from '@/components/staff/check-in-verdict';
import { DoorShowtimeList } from '@/components/staff/door-showtime-list';
import { type DoorGroup, DoorTicketSearch, GroupCheckIn } from '@/components/staff/door-tickets';
import { SeatIncidentPanel } from '@/components/staff/seat-incident-panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast-store';
import { useAuthStore } from '@/features/auth/auth-store';
import {
  DOOR_BADGE_CLASSES,
  DOOR_STATUS_LABELS,
  type DoorStatus,
  doorStatus,
  doorsOpenAt,
  followDoor,
  scannable,
  waitLabel,
} from '@/features/staff/door-status';
import { useDutyRoom } from '@/features/staff/duty-room';
import { useShowtimeTickets, useStaffShowtimes } from '@/features/staff/staff-api';
import { checkInFailureMessage } from '@/features/tickets/check-in-errors';
import { doorSound } from '@/features/tickets/door-sound';
import { checkInTicket, undoCheckIn } from '@/features/tickets/tickets-api';
import { useQrScanner } from '@/features/tickets/use-qr-scanner';
import { VERDICT_SHORT, verdictTone } from '@/features/tickets/verdict-text';
import { cinemaTime, cinemaToday } from '@/lib/cinema-time';
import { usePageTitle } from '@/lib/page-title';
import { cn } from '@/lib/utils';

/** The door re-reads the clock this often: statuses and the auto-picked showtime move on. */
const TICK_MS = 30_000;
const RECENT_MAX = 5;

const timeOf = (ms: number) => cinemaTime(new Date(ms).toISOString());

/** Not yet in, of one booking, except `code`. */
const restOf = (tickets: ShowtimeTicket[] | undefined, bookingCode: string, code?: string) =>
  (tickets ?? []).filter(
    (ticket) =>
      ticket.bookingCode === bookingCode && ticket.status === 'ISSUED' && ticket.code !== code,
  );

/**
 * Why the door cannot scan now, or null when it can. `choosing`: several rooms are open at once
 * and none was picked, which is the staff's choice to make.
 */
function lockReason(
  showtime: AdminShowtime | null,
  status: DoorStatus | null,
  now: number,
  choosing: boolean,
) {
  if (!showtime || !status)
    return choosing
      ? 'Nhiều phòng đang mở cửa: chọn suất của cửa này ở danh sách bên trái'
      : 'Hôm nay không còn suất nào để soát';
  const opens = doorsOpenAt(showtime);
  switch (status) {
    case 'soon':
      return `Chưa mở soát. Mở cửa lúc ${timeOf(opens)}, còn ${waitLabel(opens - now)}`;
    case 'ended':
      return `Suất đã kết thúc lúc ${cinemaTime(showtime.endsAt)}`;
    default:
      return null;
  }
}

interface RecentScan {
  id: number;
  at: string;
  seats: string;
  result: CheckInResult | null;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-base text-muted-foreground">{label}</dt>
      <dd className="text-4xl leading-tight font-semibold text-cream tabular-nums sm:text-5xl">
        {value}
        {hint && (
          <span className="block text-base font-normal text-muted-foreground sm:ml-1 sm:inline sm:text-xl">
            {hint}
          </span>
        )}
      </dd>
    </div>
  );
}

/**
 * `/staff/check-in` (UC-S05): the door of one room. It watches the showtime whose doors are open
 * (TICKET_LIMITS.doorsOpenMinutes before the start) and, once it plays, latecomers until it
 * ends. A showtime not open yet or ended can be looked at, never scanned. Three ways in, one
 * request: the camera, a USB scanner (it types the QR payload and Enter into the field, which
 * keeps the focus) and a code typed by hand.
 */
export function StaffCheckInPage() {
  usePageTitle('Soát vé');
  const queryClient = useQueryClient();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const showtimes = useStaffShowtimes(cinemaToday());
  const dutyRoomId = useDutyRoom((state) => state.roomId);
  const all = showtimes.data ?? [];
  // The room on duty, unless it is no longer among the staff's rooms.
  const inRoom = all.some((one) => one.room.id === dutyRoomId)
    ? all.filter((one) => one.room.id === dutyRoomId)
    : all;
  const showRoom = new Set(inRoom.map((one) => one.room.id)).size > 1;

  // The showtime the door watches: it stays until it ends (latecomers), then moves on by itself.
  const [followId, setFollowId] = useState<string | null>(null);
  const follow = followDoor(inRoom.find((one) => one.id === followId) ?? null, inRoom, now);
  // A showtime not open or ended, picked only to look at.
  const [previewId, setPreviewId] = useState<string | null>(null);
  const showtime = inRoom.find((one) => one.id === previewId) ?? follow.showtime;
  const showtimeId = showtime?.id;
  const status = showtime ? doorStatus(showtime, now) : null;
  const choosing = !follow.showtime && inRoom.some((one) => scannable(doorStatus(one, now)));
  const locked = lockReason(showtime, status, now, choosing);
  const back =
    follow.showtime &&
    follow.showtime.id !== showtimeId &&
    scannable(doorStatus(follow.showtime, now))
      ? follow.showtime
      : null;
  const suggest = showtimeId === follow.showtime?.id ? follow.suggest : null;

  const followed = follow.showtime;
  if ((followed?.id ?? null) !== followId) setFollowId(followed?.id ?? null);
  // Moved on by the clock (the watched showtime ended), not by a press: say so, the door may be
  // looking away.
  const byHand = useRef(false);
  const lastFollowed = useRef(followed?.id);
  useEffect(() => {
    const before = lastFollowed.current;
    lastFollowed.current = followed?.id;
    const manual = byHand.current;
    byHand.current = false;
    if (!before || !followed || before === followed.id || manual) return;
    toast({
      tone: 'info',
      title: `Suất trước đã kết thúc, chuyển sang suất ${cinemaTime(followed.startsAt)} · ${followed.movie.title}`,
    });
  }, [followed]);
  const followTo = (id: string) => {
    byHand.current = true;
    setFollowId(id);
  };

  const pick = (one: AdminShowtime) => {
    if (scannable(doorStatus(one, now))) {
      if (one.id !== followId) followTo(one.id);
      setPreviewId(null);
    } else setPreviewId(one.id);
  };

  const tickets = useShowtimeTickets(showtimeId ?? null);
  const mayBlock = can(
    useAuthStore((state) => state.user?.role),
    Permission.SEAT_INCIDENT,
  );

  const [response, setResponse] = useState<CheckInResponse | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [scanId, setScanId] = useState(0);
  const [group, setGroup] = useState<DoorGroup | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState<RecentScan[]>([]);
  const [incidents, setIncidents] = useState(false);
  // A scanner can send two Enters before React re-renders: the ref blocks the second at once.
  const inFlight = useRef(false);
  const field = useRef<HTMLInputElement>(null);

  // A new showtime at the door starts with a clean result area.
  const previous = useRef(showtimeId);
  useEffect(() => {
    if (previous.current === showtimeId) return;
    previous.current = showtimeId;
    setResponse(null);
    setFailure(null);
    setGroup(null);
    setIncidents(false);
  }, [showtimeId]);

  // The field takes the focus back whenever the door unlocks.
  useEffect(() => {
    if (!locked) field.current?.focus();
  }, [locked]);

  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: ['staff', 'check-in'] }),
    [queryClient],
  );

  const remember = (result: CheckInResult | null, seats: string) =>
    setRecent((list) =>
      [{ id: Date.now(), at: new Date().toISOString(), seats, result }, ...list].slice(
        0,
        RECENT_MAX,
      ),
    );

  const show = (result: CheckInResponse) => {
    setResponse(result);
    setScanId((id) => id + 1);
    doorSound(result.result === CheckInResult.OK);
    const verdicts = result.batch ?? [result];
    remember(
      result.result,
      verdicts
        .filter((one) => result.result !== CheckInResult.OK || one.result === CheckInResult.OK)
        .map((one) => one.ticket?.seatLabel)
        .filter(Boolean)
        .join(', '),
    );
    refresh();
    // One ticket of a group went in: offer the rest of the booking in one press.
    if (result.result === CheckInResult.OK && !result.batch && result.ticket) {
      const rest = restOf(tickets.data, result.ticket.bookingCode, result.ticket.code);
      if (rest.length > 0) {
        setGroup({ bookingCode: result.ticket.bookingCode, tickets: rest, afterScan: true });
      }
    }
  };

  /** Every request at the door goes through here: one at a time, only while the door is open. */
  const run = async (work: () => Promise<void>) => {
    if (locked || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    setResponse(null);
    setGroup(null);
    try {
      await work();
    } catch (error) {
      setFailure(checkInFailureMessage(error));
      setScanId((id) => id + 1);
      remember(null, '');
      doorSound(false);
    } finally {
      inFlight.current = false;
      setBusy(false);
      field.current?.focus();
    }
  };

  const submit = (body: { token?: string; code?: string }) =>
    run(async () => show(await checkInTicket({ ...body, showtimeId })));

  /** The ticked seats of a group, one request each (a booking has a handful). */
  const admitGroup = (codes: string[]) =>
    run(async () => {
      const batch: CheckInResponse[] = [];
      for (const one of codes) batch.push(await checkInTicket({ code: one, showtimeId }));
      const summary = batch.find((one) => one.result === CheckInResult.OK) ?? batch[0]!;
      show({ result: summary.result, ticket: summary.ticket, batch });
    });

  const undo = (codes: string[]) =>
    run(async () => {
      const undone = await undoCheckIn(codes);
      refresh();
      setRecent((list) => list.slice(1));
      toast(
        undone.length > 0
          ? { tone: 'info', title: `Đã hoàn tác ${undone.length} vé` }
          : { tone: 'warning', title: 'Đã quá thời gian hoàn tác' },
      );
    });

  // The camera calls back from its own loop: read the latest `submit` through a ref.
  const latestSubmit = useRef(submit);
  useEffect(() => {
    latestSubmit.current = submit;
  });
  const onScan = useCallback((value: string) => void latestSubmit.current({ token: value }), []);
  const { phase, error: scanError, attachVideo, start, stop } = useQrScanner(onScan);
  // A locked door turns the camera off: nothing it reads could be checked in.
  useEffect(() => {
    if (locked && phase === 'scanning') stop();
  }, [locked, phase, stop]);

  const submitTyped = (event: React.FormEvent) => {
    event.preventDefault();
    const typed = code.trim();
    if (!typed || locked) return;
    setCode('');
    // A USB scanner types the whole QR payload, `{code}.{signature}`; a person types a code.
    if (typed.includes('.')) return void submit({ token: typed });
    // A booking code with several seats still out: let the staff tick who is here.
    const mates = restOf(tickets.data, typed.toUpperCase());
    if (mates.length > 1) {
      setResponse(null);
      setFailure(null);
      setGroup({ bookingCode: typed.toUpperCase(), tickets: mates, afterScan: false });
      return;
    }
    void submit({ code: typed });
  };

  const sold = tickets.data?.length ?? 0;
  const inside = tickets.data?.filter((one) => one.status === 'CHECKED_IN').length ?? 0;
  const percent = sold === 0 ? 0 : Math.round((inside / sold) * 100);
  const statValue = (value: number) => (tickets.data ? String(value) : '–');

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 p-4 lg:h-full lg:grid-cols-[360px_minmax(0,1fr)] lg:overflow-hidden">
      <h1 className="sr-only">Soát vé</h1>

      <section
        aria-label="Suất chiếu hôm nay"
        className="order-last min-h-0 space-y-3 lg:order-none lg:overflow-y-auto lg:pr-1"
      >
        <h2 className="text-lg font-medium text-cream">Suất hôm nay</h2>
        {showtimes.isPending && <p className="text-base text-muted-foreground">Đang tải suất…</p>}
        {showtimes.isError && !showtimes.data && (
          <div className="space-y-2 rounded-xl border border-destructive/40 p-3">
            <p className="text-base text-destructive">Không tải được suất chiếu</p>
            <Button variant="outline" className="h-11" onClick={() => void showtimes.refetch()}>
              <RotateCw className="size-4" aria-hidden />
              Thử lại
            </Button>
          </div>
        )}
        {showtimes.data && inRoom.length === 0 && (
          <p className="text-base text-muted-foreground">
            Hôm nay phòng bạn trực không có suất nào
          </p>
        )}
        <DoorShowtimeList
          showtimes={inRoom}
          now={now}
          selectedId={showtimeId ?? null}
          showRoom={showRoom}
          onSelect={pick}
        />
      </section>

      <section aria-label="Soát vé" className="min-h-0 space-y-4 lg:overflow-y-auto">
        {showtime && status && (
          <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
            <div className="min-w-0">
              <span
                className={cn(
                  'inline-block rounded-md px-2 py-1 text-sm font-medium',
                  DOOR_BADGE_CLASSES[status],
                )}
              >
                {status === 'playing'
                  ? 'Đang chiếu — vẫn soát khách đến muộn'
                  : DOOR_STATUS_LABELS[status]}
              </span>
              <h2 className="mt-1 truncate text-3xl font-semibold text-cream">
                <span className="tabular-nums">{cinemaTime(showtime.startsAt)}</span> ·{' '}
                {showtime.movie.title}
              </h2>
            </div>
            <p className="text-base text-muted-foreground tabular-nums">
              {showtime.room.name} · Mở soát {timeOf(doorsOpenAt(showtime))} · Bắt đầu{' '}
              {cinemaTime(showtime.startsAt)} · Ngừng soát lúc {cinemaTime(showtime.endsAt)}
            </p>
          </header>
        )}

        {suggest && showtime && (
          <div
            role="status"
            className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-brand bg-brand-soft p-4"
          >
            <DoorOpen className="size-6 shrink-0 text-brand" aria-hidden />
            <p className="min-w-0 flex-1 text-lg font-medium text-cream">
              Suất {cinemaTime(suggest.startsAt)} · {suggest.movie.title} đã mở cửa. Suất đang soát
              vẫn nhận khách đến muộn tới {cinemaTime(showtime.endsAt)}
            </p>
            <Button className="h-11 rounded-xl" onClick={() => followTo(suggest.id)}>
              Chuyển sang suất {cinemaTime(suggest.startsAt)}
            </Button>
          </div>
        )}

        {locked && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-amber-300 bg-amber-300/12 p-4"
          >
            <Lock className="size-6 shrink-0 text-amber-300" aria-hidden />
            <p className="min-w-0 flex-1 text-lg font-medium text-cream">
              {showtime ? `Chỉ xem, không soát được vé. ${locked}` : locked}
            </p>
            {back && (
              <Button className="h-11 rounded-xl" onClick={() => setPreviewId(null)}>
                Quay lại suất đang soát · {cinemaTime(back.startsAt)}
              </Button>
            )}
          </div>
        )}

        {showtime && (
          <div className="rounded-2xl border border-line/8 bg-surface p-4">
            {tickets.isError && !tickets.data ? (
              <div className="flex flex-wrap items-center gap-3">
                <TriangleAlert className="size-5 text-destructive" aria-hidden />
                <p className="flex-1 text-base text-destructive">Lỗi tải số liệu vé của suất này</p>
                <Button variant="outline" className="h-11" onClick={() => void tickets.refetch()}>
                  <RotateCw className="size-4" aria-hidden />
                  Thử lại
                </Button>
              </div>
            ) : (
              <>
                <dl className="grid grid-cols-3 gap-4">
                  <Stat label="Đã vào" value={statValue(inside)} />
                  <Stat label="Còn chờ vào" value={statValue(sold - inside)} />
                  <Stat
                    label="Đã bán"
                    value={statValue(sold)}
                    hint={`/ ${showtime.seatCount} ghế`}
                  />
                </dl>
                {tickets.data && sold === 0 ? (
                  <p className="mt-3 text-base text-muted-foreground">Suất này chưa bán vé nào</p>
                ) : (
                  <div className="mt-3 flex items-center gap-3">
                    <div
                      role="progressbar"
                      aria-label="Khách đã vào phòng"
                      aria-valuemin={0}
                      aria-valuemax={sold}
                      aria-valuenow={inside}
                      className="h-3 flex-1 overflow-hidden rounded-full bg-sunken"
                    >
                      <div
                        className="h-full rounded-full bg-brand transition-[width]"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                    <p className="text-base text-cream tabular-nums">
                      {inside}/{sold} đã vào · {percent}%
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <form
          onSubmit={submitTyped}
          className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]"
        >
          <Input
            ref={field}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder={locked ? 'Đang khóa soát vé' : 'Quét QR hoặc nhập mã vé, mã đơn'}
            aria-label="Mã vé hoặc mã đơn"
            disabled={Boolean(locked)}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            className="col-span-2 h-15 font-mono text-xl uppercase sm:col-span-1 placeholder:font-sans placeholder:normal-case md:text-xl"
          />
          <Button
            type="submit"
            disabled={Boolean(locked) || busy || code.trim() === ''}
            className="h-15 rounded-xl px-6 text-lg"
          >
            <ScanLine className="size-5" aria-hidden />
            {busy ? 'Đang soát…' : 'Soát vé'}
          </Button>
          {phase === 'scanning' ? (
            <Button
              type="button"
              className="h-15 rounded-xl bg-cream px-6 text-lg text-background hover:bg-cream/90"
              onClick={() => {
                stop();
                field.current?.focus();
              }}
            >
              <CameraOff className="size-5" aria-hidden />
              Tắt camera
            </Button>
          ) : (
            <Button
              type="button"
              className="h-15 rounded-xl bg-cream px-6 text-lg text-background hover:bg-cream/90"
              onClick={() => {
                start();
                field.current?.focus();
              }}
              disabled={Boolean(locked) || phase === 'unsupported' || phase === 'starting'}
            >
              <Camera className="size-5" aria-hidden />
              {phase === 'starting' ? 'Đang mở…' : 'Mở camera'}
            </Button>
          )}
        </form>
        {phase === 'unsupported' && (
          <p className="text-base text-muted-foreground">
            Không mở được camera: trang cần chạy qua HTTPS. Vẫn quét bằng máy quét hoặc nhập mã được
          </p>
        )}
        {scanError && <p className="text-base text-destructive">{scanError}</p>}

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="space-y-4" aria-live="assertive" aria-atomic="true">
            <CheckInVerdict
              key={scanId}
              response={response}
              failure={failure}
              busy={busy}
              locked={locked}
              door={showtime ? { roomName: showtime.room.name } : null}
              onUndo={(codes) => void undo(codes)}
            />
          </div>
          <div className="space-y-4">
            <div
              className={
                phase === 'scanning' ? 'overflow-hidden rounded-xl border-2 border-brand' : 'hidden'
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
            <section aria-label="Lần soát gần đây" className="space-y-2">
              <h3 className="text-sm font-medium text-muted-foreground">Lần soát gần đây</h3>
              {recent.length === 0 ? (
                <p className="text-base text-muted-foreground">Chưa soát vé nào</p>
              ) : (
                <ol className="divide-y divide-line/8 rounded-xl border border-line/8 bg-surface">
                  {recent.map((one) => {
                    const tone = one.result ? verdictTone(one.result) : 'stop';
                    return (
                      <li key={one.id} className="flex h-11 items-center gap-3 px-3 text-base">
                        <span className="text-muted-foreground tabular-nums">
                          {cinemaTime(one.at)}
                        </span>
                        <span className="w-16 truncate font-medium text-cream tabular-nums">
                          {one.seats || '–'}
                        </span>
                        <span
                          className={cn(
                            'ml-auto truncate font-medium',
                            tone === 'ok'
                              ? 'text-success'
                              : tone === 'warn'
                                ? 'text-amber-300'
                                : 'text-destructive',
                          )}
                        >
                          {one.result ? VERDICT_SHORT[one.result] : 'Lỗi gửi'}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </div>
        </div>

        {group && (
          <GroupCheckIn
            key={`${group.bookingCode}-${scanId}`}
            group={group}
            busy={busy || Boolean(locked)}
            onConfirm={(codes) => void admitGroup(codes)}
            onDismiss={() => {
              setGroup(null);
              field.current?.focus();
            }}
          />
        )}

        {showtime && (
          <section
            aria-label="Xử lý sự cố"
            className="space-y-3 rounded-2xl border border-line/8 bg-surface p-4"
          >
            <div className="flex flex-wrap items-start gap-3">
              <div className="min-w-64 flex-1">
                <DoorTicketSearch
                  key={showtime.id}
                  showtimeId={showtime.id}
                  busy={busy}
                  locked={Boolean(locked)}
                  onCheckIn={(one) => void submit({ code: one })}
                />
              </div>
              {mayBlock && (
                <Button
                  variant="outline"
                  className="h-11 rounded-xl"
                  aria-expanded={incidents}
                  onClick={() => setIncidents(!incidents)}
                >
                  <Wrench className="size-4" aria-hidden />
                  {incidents ? 'Đóng báo ghế hỏng' : 'Báo ghế hỏng'}
                </Button>
              )}
            </div>
            {incidents && mayBlock && (
              <SeatIncidentPanel
                key={showtime.id}
                showtime={showtime}
                tickets={tickets.data ?? []}
              />
            )}
          </section>
        )}
      </section>
    </div>
  );
}
