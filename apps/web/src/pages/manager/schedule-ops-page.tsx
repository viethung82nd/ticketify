import {
  addDays,
  isIsoDate,
  type OccupancyItem,
  type ScheduleCopyResult,
  SCHEDULE_COPY_LIMITS,
  ShowtimeAudio,
  ShowtimeErrorCode,
  ShowtimeStatus,
} from '@ticketify/shared';
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Copy,
  Info,
  Lightbulb,
  Lock,
  Plus,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { toast } from '@/components/ui/toast-store';
import { FormAlert } from '@/features/auth/auth-card';
import {
  BulkForm,
  type Draft,
  DraftBar,
  draftBlocks,
  ISSUE_LABELS,
  PlannedCard,
  retime,
} from '@/features/cinema-ops/bulk-schedule';
import {
  copySchedule,
  reassignShowtime,
  updateShowtime,
  useOccupancy,
  useOpsMutation,
} from '@/features/cinema-ops/ops-api';
import {
  opsErrorDetails,
  opsErrorMessage,
  Panel,
  useAction,
  when,
} from '@/features/cinema-ops/ops-ui';
import {
  AUDIO_LABELS,
  type Block,
  blockOf,
  Legend,
  ScheduleGrid,
  ScheduleList,
  tooCloseOf,
} from '@/features/cinema-ops/schedule-grid';
import { useRooms } from '@/features/rooms/use-rooms';
import { CancelDialog } from '@/pages/admin/admin-showtimes-page';
import { cinemaDate, cinemaIso, cinemaTime, cinemaToday, longDayLabel } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

const pct = (rate: number) => `${Math.round(rate * 100)}%`;
const dmy = (iso: string) => iso.split('-').reverse().join('/');

interface Hint {
  key: string;
  text: string;
  /** Showtimes it is about, highlighted on the grid. */
  keys: Set<string>;
}

/**
 * Hints for the day (advisory): a movie with several upcoming showtimes and no ticket sold could
 * give up a slot or a room; a showtime over 80 % (UC-M02) could get another one or a bigger room.
 */
function hintsOf(shows: OccupancyItem[], now: number): Hint[] {
  const upcoming = shows.filter(
    (s) => s.status === ShowtimeStatus.SCHEDULED && new Date(s.startsAt).getTime() > now,
  );
  const empty = new Map<string, OccupancyItem[]>();
  for (const show of upcoming.filter((s) => s.soldCount === 0))
    empty.set(show.movie.id, [...(empty.get(show.movie.id) ?? []), show]);
  const hot = upcoming
    .filter((s) => s.highDemand)
    .map((s) => ({
      key: `hot-${s.id}`,
      text: `${cinemaTime(s.startsAt)} ${s.movie.title} lấp đầy ${pct(s.occupancyRate)}: ${
        s.additional
          ? `thêm suất ${cinemaTime(s.additional.startsAt)} ở ${s.additional.roomName}`
          : 'thêm suất'
      } hoặc chuyển phòng lớn hơn`,
      keys: new Set([s.id]),
    }));
  const slow = [...empty.values()]
    .filter((list) => list.length >= 2)
    .map((list) => ({
      key: `slow-${list[0]!.movie.id}`,
      text: `${list[0]!.movie.title}: ${list.length} suất chưa bán vé, cân nhắc giảm suất hoặc dồn phòng`,
      keys: new Set(list.map((s) => s.id)),
    }));
  return [...hot, ...slow];
}

/** "N gợi ý" button; the popover lists them in full, and a hint highlights its showtimes. */
function Hints({
  hints,
  active,
  onToggle,
}: {
  hints: Hint[];
  active: string | null;
  onToggle: (hint: Hint) => void;
}) {
  if (hints.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-9 border-amber-400/60">
          <Lightbulb aria-hidden className="text-amber-600 dark:text-amber-300" />
          {hints.length} gợi ý điều phối
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-96">
        <p className="mb-2 text-xs text-muted-foreground">
          Bấm một gợi ý để làm nổi bật các suất liên quan trên lưới.
        </p>
        <ul className="space-y-1">
          {hints.map((hint) => (
            <li key={hint.key}>
              <button
                type="button"
                aria-pressed={active === hint.key}
                onClick={() => onToggle(hint)}
                className={cn(
                  'min-h-11 w-full rounded-lg px-2 py-2 text-left text-cream hover:bg-line/8 focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none',
                  active === hint.key && 'bg-amber-400/20',
                )}
              >
                {hint.text}
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-3">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="text-right whitespace-nowrap text-cream tabular-nums">{value}</dd>
  </div>
);

/** UC-M01 / UC-M02 on one showtime: times, occupancy, change room, move or change audio, cancel. */
function ShowDetail({
  cinemaId,
  show,
  near,
  rooms,
  now,
  onCancel,
}: {
  cinemaId: string;
  show: OccupancyItem;
  near: Block[];
  rooms: { id: string; name: string }[];
  now: number;
  onCancel: () => void;
}) {
  const block = blockOf(show);
  const [time, setTime] = useState(cinemaTime(show.startsAt));
  const [audio, setAudio] = useState(show.audio);
  const [roomId, setRoomId] = useState('');
  const action = useAction();
  const save = useOpsMutation(cinemaId, () =>
    updateShowtime(cinemaId, show.id, {
      startsAt:
        time === cinemaTime(show.startsAt)
          ? undefined
          : (cinemaIso(cinemaDate(show.startsAt), time) ?? undefined),
      audio: audio === show.audio ? undefined : audio,
    }),
  );
  const reassign = useOpsMutation(cinemaId, (to: string) =>
    reassignShowtime(cinemaId, show.id, to),
  );
  const locked = block.booked;
  const started = new Date(show.startsAt).getTime() <= now;
  const cancelled = show.status === ShowtimeStatus.CANCELLED;

  const move = async () => {
    const result = await action.run(() => reassign.mutateAsync(roomId));
    if (result) {
      setRoomId('');
      toast({
        tone: 'success',
        title: 'Đã đổi phòng',
        description: `${result.remappedSeats} ghế giữ nguyên nhãn, ${result.notifiedBookings} khách được báo.`,
      });
    }
  };

  return (
    <div className="space-y-5 text-sm">
      {locked && !cancelled && (
        <p
          role="note"
          className="flex gap-2 rounded-lg border border-line/15 bg-line/5 p-3 text-cream"
        >
          <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            Đã có khách đặt ({show.soldCount} vé đã bán, {show.heldCount} ghế đang giữ): không sửa
            giờ hay ngôn ngữ được. Vẫn đổi phòng được; muốn dời giờ thì hoàn hoặc đổi vé cho khách
            trước.
          </span>
        </p>
      )}
      <dl className="space-y-1.5">
        <Row
          label={`Quảng cáo ${show.adsMinutes} phút (giờ in vé)`}
          value={cinemaTime(show.startsAt)}
        />
        <Row
          label="Phim chính"
          value={`${cinemaTime(block.filmStartsAt)}–${cinemaTime(block.filmEndsAt)}`}
        />
        <Row label="Kết thúc phim" value={cinemaTime(block.filmEndsAt)} />
        <Row label="Phòng sẵn sàng" value={cinemaTime(show.endsAt)} />
        <Row
          label="Lấp đầy"
          value={`${pct(show.occupancyRate)} (${show.soldCount}/${show.seatCount}${show.heldCount ? `, ${show.heldCount} đang giữ` : ''})`}
        />
      </dl>
      {near.length > 0 && (
        <p className="rounded-lg border border-amber-400/40 bg-amber-500/5 p-3 text-cream">
          Bắt đầu cách dưới 10 phút với:{' '}
          {near.map((b) => `${cinemaTime(b.startsAt)} ${b.title}`).join('; ')}. Quầy và cửa soát vé
          sẽ đông cùng lúc.
        </p>
      )}
      {show.highDemand && (
        <p className="text-cream">
          Lấp đầy trên 80%:{' '}
          {show.additional
            ? `có thể thêm suất ${cinemaTime(show.additional.startsAt)} ở ${show.additional.roomName}`
            : 'cân nhắc thêm suất'}{' '}
          hoặc chuyển sang phòng lớn hơn.
        </p>
      )}
      <FormAlert message={action.error} />

      {!cancelled && !started && (
        <>
          <fieldset className="space-y-2">
            <legend className="mb-2 font-medium text-cream">Đổi phòng</legend>
            <div className="flex gap-2">
              <Select
                aria-label="Phòng mới"
                value={roomId}
                onChange={(e) => setRoomId(e.target.value)}
              >
                <option value="">Chọn phòng…</option>
                {rooms
                  .filter((room) => room.id !== show.room.id)
                  .map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.name}
                    </option>
                  ))}
              </Select>
              <Button
                variant="outline"
                className="h-11"
                disabled={!roomId || action.busy}
                onClick={() => void move()}
              >
                Đổi
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Ghế đã bán giữ nguyên nhãn ở phòng mới, khách được báo.
            </p>
          </fieldset>

          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void action
                .run(() => save.mutateAsync(undefined))
                .then((ok) => ok && toast({ tone: 'success', title: 'Đã sửa suất chiếu' }));
            }}
          >
            <p className="font-medium text-cream">Giờ và ngôn ngữ</p>
            <div className="flex gap-2">
              <Input
                aria-label="Giờ bắt đầu mới"
                type="time"
                value={time}
                disabled={locked}
                onChange={(e) => setTime(e.target.value)}
                className="w-36 shrink-0"
              />
              <Select
                aria-label="Ngôn ngữ"
                value={audio}
                disabled={locked}
                onChange={(e) => setAudio(e.target.value as ShowtimeAudio)}
              >
                {Object.values(ShowtimeAudio).map((value) => (
                  <option key={value} value={value}>
                    {AUDIO_LABELS[value]}
                  </option>
                ))}
              </Select>
            </div>
            {!locked && (
              <Button
                type="submit"
                disabled={
                  action.busy || (time === cinemaTime(show.startsAt) && audio === show.audio)
                }
              >
                Lưu
              </Button>
            )}
          </form>

          {!locked && (
            <Button variant="destructive" onClick={onCancel}>
              Hủy suất chiếu
            </Button>
          )}
        </>
      )}
      {started && !cancelled && (
        <p className="text-muted-foreground">Suất đã bắt đầu: không đổi được nữa.</p>
      )}
    </div>
  );
}

const COPY_LABELS: Record<string, string> = {
  ...ISSUE_LABELS,
  [ShowtimeErrorCode.MOVIE_LOCKED]: 'Phim đang khóa xếp lịch',
  [ShowtimeErrorCode.MOVIE_ENDED]: 'Phim đã ngừng chiếu',
  [ShowtimeErrorCode.SHOWTIME_STARTED]: 'Giờ đã qua',
};

/** UC-M01 3a: copy one day's schedule onto following days, previewing conflicts first. */
function CopySchedule({ cinemaId, date }: { cinemaId: string; date: string }) {
  const [fromDate, setFromDate] = useState(date);
  const [days, setDays] = useState(1);
  const [preview, setPreview] = useState<ScheduleCopyResult | null>(null);
  const action = useAction();
  const copy = useOpsMutation(cinemaId, (body: Parameters<typeof copySchedule>[1]) =>
    copySchedule(cinemaId, body),
  );
  const toDates = Array.from({ length: days }, (_, i) => addDays(fromDate, i + 1));

  const run = async (dryRun: boolean) => {
    action.setError(null);
    try {
      const result = await copy.mutateAsync({
        fromDate,
        toDates,
        dryRun,
        skipConflicts: !dryRun,
      });
      setPreview(dryRun ? result : null);
      if (!dryRun) toast({ tone: 'success', title: `Đã tạo ${result.created.length} suất chiếu` });
    } catch (e) {
      const problems = opsErrorDetails(e)?.problems as ScheduleCopyResult['problems'] | undefined;
      if (problems) setPreview({ created: [], plannedCount: 0, problems });
      action.setError(opsErrorMessage(e));
    }
  };
  const changed = (fn: () => void) => {
    fn();
    setPreview(null);
  };
  const reason = !preview
    ? 'Bấm "Xem trước" để kiểm tra xung đột trước khi tạo.'
    : preview.plannedCount === 0
      ? 'Không có suất nào tạo được.'
      : null;

  return (
    <form
      className="space-y-5 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        void run(true);
      }}
    >
      <div className="grid gap-4">
        <label className="grid gap-1.5" htmlFor="copy-from">
          <span className="font-medium text-cream">Sao chép lịch của ngày</span>
          <DateField
            id="copy-from"
            value={fromDate}
            onChange={(next) => changed(() => setFromDate(next))}
          />
        </label>
        <label className="grid gap-1.5" htmlFor="copy-days">
          <span className="font-medium text-cream">Sang số ngày tiếp theo</span>
          <Input
            id="copy-days"
            type="number"
            min={1}
            max={SCHEDULE_COPY_LIMITS.toDatesMax}
            value={days}
            onChange={(e) =>
              changed(() =>
                setDays(
                  Math.min(
                    SCHEDULE_COPY_LIMITS.toDatesMax,
                    Math.max(1, Number(e.target.value) || 1),
                  ),
                ),
              )
            }
          />
          <span className="text-xs text-muted-foreground">
            Từ {dmy(toDates[0]!)} đến {dmy(toDates.at(-1)!)} (tối đa{' '}
            {SCHEDULE_COPY_LIMITS.toDatesMax} ngày).
          </span>
        </label>
      </div>
      <FormAlert message={action.error} />
      {preview && (
        <div className="space-y-2 rounded-lg border border-line/10 p-3">
          <p className="text-cream">
            Sẽ tạo {preview.plannedCount} suất · {preview.problems.length} suất không tạo được (bỏ
            qua khi tạo).
          </p>
          {preview.problems.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              {preview.problems.map((problem) => (
                <li key={`${problem.sourceShowtimeId}-${problem.date}`}>
                  {when(problem.startsAt)} · {problem.movieTitle} · {problem.roomName}:{' '}
                  {COPY_LABELS[problem.code] ?? problem.code}
                  {problem.suggestedStartsAt && ` (gợi ý ${cinemaTime(problem.suggestedStartsAt)})`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="outline" disabled={action.busy}>
          Xem trước
        </Button>
        <Button
          type="button"
          disabled={action.busy || reason !== null}
          aria-describedby={reason ? 'copy-reason' : undefined}
          onClick={() => void run(false)}
        >
          {preview && preview.plannedCount > 0 ? `Tạo ${preview.plannedCount} suất` : 'Tạo suất'}
        </Button>
      </div>
      {reason && (
        <p id="copy-reason" className="text-xs text-muted-foreground">
          {reason}
        </p>
      )}
    </form>
  );
}

/** Pixels a minute: roomy by default (every line of a block readable), compact on request. */
const ZOOM_PX = { roomy: 1.1, compact: 0.75 } as const;
/** The admin header above the page (sticky, 4rem). */
const HEADER_PX = 64;

/**
 * `/manager/cinemas/:cinemaId/schedule` (UC-M01, UC-M02): the one place a manager sees and changes
 * the cinema's schedule. Rooms are columns on a time grid; a showtime opens in a drawer.
 */
export function ManagerScheduleOpsPage() {
  const { cinemaId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const today = cinemaToday();
  const requested = params.get('date') ?? '';
  const date = isIsoDate(requested) ? requested : today;
  const setDate = (next: string) =>
    setParams(isIsoDate(next) && next !== today ? { date: next } : {}, { replace: true });

  const occupancy = useOccupancy(cinemaId, date);
  const rooms = useRooms(`/manager/cinemas/${cinemaId}`);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [zoom, setZoom] = useState<keyof typeof ZOOM_PX>('roomy');
  const [movieQuery, setMovieQuery] = useState('');
  const [roomFilter, setRoomFilter] = useState('');
  const [bulk, setBulk] = useState<'closed' | 'open' | 'folded'>('closed');
  const [copyOpen, setCopyOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [hint, setHint] = useState<Hint | null>(null);
  const [toCancel, setToCancel] = useState<OccupancyItem | null>(null);
  const [now, setNow] = useState(Date.now);
  const [toolbarPx, setToolbarPx] = useState(96);
  const toolbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(tick);
  }, []);
  // The room header sticks right under the (sticky) toolbar, whose height depends on wrapping.
  useEffect(() => {
    const el = toolbarRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setToolbarPx(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const shows = occupancy.data ?? [];
  const planned = draft ? draftBlocks(draft).filter((b) => cinemaDate(b.startsAt) === date) : [];
  const allBlocks = [...shows.map(blockOf), ...planned];
  const close = tooCloseOf(allBlocks);
  const query = movieQuery.trim().toLowerCase();
  const blocks = allBlocks.filter((b) => !query || b.title.toLowerCase().includes(query));
  const columns = (rooms.data ?? [])
    .filter((r) => !roomFilter || r.id === roomFilter)
    .map((r) => ({ id: r.id, name: r.name, seats: r.activeSeatCount }));
  const titles = [...new Set(shows.map((s) => s.movie.title))].sort();
  const hints = hintsOf(shows, now);
  const highlight = hint && hints.some((h) => h.key === hint.key) ? hint.keys : null;

  const selectedShow = shows.find((s) => s.id === selected);
  const selectedPlan = draft?.items.find((item) => `plan-${item.key}` === selected);

  const showDraft = (next: Draft) => {
    setDraft(next);
    setSelected(null);
    setBulk('folded');
    const first = next.items[0]?.date;
    if (first) setDate(first);
  };
  const viewProps = {
    rooms: columns,
    blocks,
    close,
    selected,
    highlight,
    now,
    onSelect: (b: Block) => setSelected(b.key),
  };

  return (
    <AdminShell title="Điều phối lịch chiếu" compact>
      <div className="space-y-3">
        <div ref={toolbarRef} className="z-40 space-y-2 bg-background py-2 lg:sticky lg:top-16">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="size-9"
                aria-label="Ngày trước"
                onClick={() => setDate(addDays(date, -1))}
              >
                <ChevronLeft aria-hidden />
              </Button>
              <DateField
                small
                label="Ngày"
                value={date}
                onChange={setDate}
                className="w-[9.5rem]"
              />
              <Button
                variant="outline"
                size="icon"
                className="size-9"
                aria-label="Ngày sau"
                onClick={() => setDate(addDays(date, 1))}
              >
                <ChevronRight aria-hidden />
              </Button>
            </div>
            <Input
              type="search"
              aria-label="Lọc theo phim"
              placeholder="Tìm phim…"
              list="schedule-movies"
              value={movieQuery}
              onChange={(e) => setMovieQuery(e.target.value)}
              className="h-9 min-w-0 grow basis-[40%] sm:w-52 sm:grow-0 sm:basis-auto"
            />
            <datalist id="schedule-movies">
              {titles.map((title) => (
                <option key={title} value={title} />
              ))}
            </datalist>
            <Select
              aria-label="Lọc theo phòng"
              value={roomFilter}
              onChange={(e) => setRoomFilter(e.target.value)}
              className="h-9 min-w-0 grow basis-[40%] sm:w-40 sm:grow-0 sm:basis-auto"
            >
              <option value="">Tất cả phòng</option>
              {rooms.data?.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
            <div
              className="hidden overflow-hidden rounded-lg border border-line/15 lg:flex"
              role="group"
              aria-label="Cách xem"
            >
              {(
                [
                  ['grid', 'Lưới'],
                  ['list', 'Danh sách'],
                ] as const
              ).map(([value, label]) => (
                <Button
                  key={value}
                  size="sm"
                  variant={view === value ? 'default' : 'ghost'}
                  aria-pressed={view === value}
                  className="h-9 rounded-none px-3"
                  onClick={() => setView(value)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-2 text-sm font-semibold text-cream">{longDayLabel(date)}</h2>
            <Hints
              hints={hints}
              active={highlight ? (hint?.key ?? null) : null}
              onToggle={(h) => setHint((cur) => (cur?.key === h.key ? null : h))}
            />
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="sm" className="h-9">
                  <Info aria-hidden /> Chú thích
                </Button>
              </PopoverTrigger>
              <PopoverContent>
                <Legend />
              </PopoverContent>
            </Popover>
            {view === 'grid' && (
              <div
                className="hidden overflow-hidden rounded-lg border border-line/15 lg:flex"
                role="group"
                aria-label="Mật độ lưới"
              >
                {(
                  [
                    ['roomy', 'Thoáng'],
                    ['compact', 'Gọn'],
                  ] as const
                ).map(([value, label]) => (
                  <Button
                    key={value}
                    size="sm"
                    variant={zoom === value ? 'default' : 'ghost'}
                    aria-pressed={zoom === value}
                    className="h-9 rounded-none px-3"
                    onClick={() => setZoom(value)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            )}
            <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto">
              <Button
                className="h-9"
                aria-expanded={bulk === 'open'}
                onClick={() => setBulk((b) => (b === 'open' ? 'folded' : 'open'))}
              >
                <CalendarPlus aria-hidden /> Tạo hàng loạt
              </Button>
              <Button variant="outline" className="h-9" asChild>
                <Link to={`/manager/cinemas/${cinemaId}/schedule/new?date=${date}`}>
                  <Plus aria-hidden /> Tạo suất lẻ
                </Link>
              </Button>
              <Button variant="outline" className="h-9" onClick={() => setCopyOpen(true)}>
                <Copy aria-hidden /> Sao chép lịch
              </Button>
            </div>
          </div>
        </div>

        {bulk !== 'closed' && (
          <div hidden={bulk !== 'open'}>
            <Panel
              title="Tạo suất hàng loạt"
              actions={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Đóng"
                  onClick={() => setBulk('folded')}
                >
                  <X aria-hidden />
                </Button>
              }
            >
              <BulkForm cinemaId={cinemaId} date={date} onDraft={showDraft} />
            </Panel>
          </div>
        )}
        {draft && (
          <DraftBar
            cinemaId={cinemaId}
            draft={draft}
            date={date}
            onDate={setDate}
            onChange={(next) => {
              setDraft(next);
              if (!next) setSelected(null);
            }}
          />
        )}

        {occupancy.error ? (
          <ErrorState error={occupancy.error} onRetry={() => void occupancy.refetch()} />
        ) : (
          <div aria-busy={occupancy.isFetching}>
            <div className={cn(view === 'grid' ? 'hidden lg:block' : 'hidden')}>
              <ScheduleGrid
                date={date}
                pxPerMin={ZOOM_PX[zoom]}
                stickyTop={HEADER_PX + toolbarPx}
                {...viewProps}
              />
            </div>
            <div className={cn(view === 'grid' && 'lg:hidden')}>
              <ScheduleList {...viewProps} />
            </div>
          </div>
        )}
      </div>

      <Sheet open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        {selectedShow ? (
          <SheetContent
            title={selectedShow.movie.title}
            description={`${selectedShow.room.name} · ${AUDIO_LABELS[selectedShow.audio]} · ${selectedShow.movie.duration} phút · ${dmy(cinemaDate(selectedShow.startsAt))}${selectedShow.status === ShowtimeStatus.CANCELLED ? ' · đã hủy' : ''}`}
          >
            <ShowDetail
              key={`${selectedShow.id}-${selectedShow.startsAt}-${selectedShow.room.id}-${selectedShow.audio}`}
              cinemaId={cinemaId}
              show={selectedShow}
              near={close.get(selectedShow.id) ?? []}
              rooms={rooms.data ?? []}
              now={now}
              onCancel={() => {
                setSelected(null);
                setToCancel(selectedShow);
              }}
            />
          </SheetContent>
        ) : selectedPlan && draft ? (
          <SheetContent
            title={`Suất dự kiến · ${draft.plan.movie.title}`}
            description={selectedPlan.roomName}
          >
            <PlannedCard
              item={selectedPlan}
              onTime={(time) => setDraft(retime(draft, selectedPlan.key, time))}
              onRemove={() => {
                setDraft({
                  ...draft,
                  items: draft.items.filter((i) => i.key !== selectedPlan.key),
                });
                setSelected(null);
              }}
            />
          </SheetContent>
        ) : null}
      </Sheet>

      <Sheet open={copyOpen} onOpenChange={setCopyOpen}>
        <SheetContent
          title="Sao chép lịch"
          description="Chép các suất của một ngày sang những ngày tiếp theo, cùng phòng và cùng giờ."
        >
          <CopySchedule key={date} cinemaId={cinemaId} date={date} />
        </SheetContent>
      </Sheet>

      <CancelDialog
        showtime={toCancel}
        onClose={() => {
          setToCancel(null);
          void occupancy.refetch();
        }}
      />
    </AdminShell>
  );
}
