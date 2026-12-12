import {
  addDays,
  type OccupancyItem,
  type ScheduleCopyResult,
  ShowtimeAudio,
} from '@ticketify/shared';
import { useState } from 'react';
import { useParams } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import { toast } from '@/components/ui/toast-store';
import { FormAlert } from '@/features/auth/auth-card';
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
  td,
  th,
  useAction,
  when,
} from '@/features/cinema-ops/ops-ui';
import { useRooms } from '@/features/rooms/use-rooms';
import { cinemaIso, cinemaTime, cinemaToday } from '@/lib/cinema-time';

const pct = (rate: number) => `${Math.round(rate * 100)}%`;

/** UC-M02: the day's occupancy, high-demand proposals, and moving a showtime to another room. */
function Occupancy({ cinemaId }: { cinemaId: string }) {
  const [date, setDate] = useState(cinemaToday());
  const { data, error, refetch, isFetching } = useOccupancy(cinemaId, date);
  const { data: rooms } = useRooms(`/manager/cinemas/${cinemaId}`);
  const action = useAction();
  const reassign = useOpsMutation(cinemaId, (args: { id: string; roomId: string }) =>
    reassignShowtime(cinemaId, args.id, args.roomId),
  );
  const move = async (id: string, roomId: string) => {
    const result = await action.run(() => reassign.mutateAsync({ id, roomId }));
    if (result)
      toast({
        tone: 'success',
        title: 'Đã đổi phòng',
        description: `${result.remappedSeats} ghế giữ nguyên nhãn, ${result.notifiedBookings} khách được báo.`,
      });
  };

  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm">
        <span className="text-muted-foreground">Ngày</span>
        <Input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="w-44"
        />
      </label>
      <FormAlert message={action.error} />
      <TableScroll label="Tỷ lệ lấp đầy" busy={isFetching}>
        <table className="w-full min-w-[860px] text-left text-sm">
          <thead>
            <tr>
              <th className={th}>Giờ</th>
              <th className={th}>Phim</th>
              <th className={th}>Phòng</th>
              <th className={th}>Lấp đầy</th>
              <th className={th}>Đề xuất</th>
              <th className={th}>Đổi phòng</th>
              <th className={th}>Sửa giờ / ngôn ngữ</th>
            </tr>
          </thead>
          <tbody>
            {data?.length === 0 && (
              <tr>
                <td colSpan={7} className={`${td} text-muted-foreground`}>
                  Không có suất chiếu trong ngày.
                </td>
              </tr>
            )}
            {data?.map((show) => (
              <tr key={show.id} className="border-t border-line/10">
                <td className={`${td} tabular-nums`}>{cinemaTime(show.startsAt)}</td>
                <td className={`${td} text-cream`}>{show.movie.title}</td>
                <td className={td}>{show.room.name}</td>
                <td className={`${td} tabular-nums`}>
                  <span className={show.highDemand ? 'font-semibold text-brand' : undefined}>
                    {pct(show.occupancyRate)}
                  </span>{' '}
                  <span className="text-xs text-muted-foreground">
                    ({show.soldCount}/{show.seatCount})
                  </span>
                </td>
                <td className={td}>
                  {show.additional
                    ? `Thêm suất ${cinemaTime(show.additional.startsAt)} ở ${show.additional.roomName}`
                    : '—'}
                </td>
                <td className={td}>
                  <Select
                    aria-label={`Đổi phòng suất ${cinemaTime(show.startsAt)} ${show.movie.title}`}
                    value=""
                    disabled={action.busy}
                    onChange={(e) => e.target.value && void move(show.id, e.target.value)}
                    className="h-9 w-40"
                  >
                    <option value="">Chọn phòng…</option>
                    {rooms
                      ?.filter((room) => room.id !== show.room.id)
                      .map((room) => (
                        <option key={room.id} value={room.id}>
                          {room.name}
                        </option>
                      ))}
                  </Select>
                </td>
                <td className={td}>
                  {show.soldCount + show.heldCount === 0 ? (
                    <EditShowtime cinemaId={cinemaId} show={show} date={date} />
                  ) : (
                    <span className="text-xs text-muted-foreground">Đã có khách đặt</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}

const AUDIO_LABELS: Record<ShowtimeAudio, string> = {
  [ShowtimeAudio.SUBTITLED]: 'Phụ đề',
  [ShowtimeAudio.DUBBED]: 'Lồng tiếng',
  [ShowtimeAudio.ORIGINAL]: 'Nguyên bản',
};

/** UC-M01: move the start or change the audio of a showtime nobody has booked yet. */
function EditShowtime({
  cinemaId,
  show,
  date,
}: {
  cinemaId: string;
  show: OccupancyItem;
  date: string;
}) {
  const [time, setTime] = useState(cinemaTime(show.startsAt));
  const [audio, setAudio] = useState(show.audio);
  const action = useAction();
  const save = useOpsMutation(cinemaId, () =>
    updateShowtime(cinemaId, show.id, { startsAt: cinemaIso(date, time) ?? undefined, audio }),
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void action
          .run(() => save.mutateAsync(undefined))
          .then((ok) => ok && toast({ tone: 'success', title: 'Đã sửa suất chiếu' }));
      }}
      className="space-y-1"
    >
      <div className="flex gap-1">
        <Input
          aria-label="Giờ bắt đầu mới"
          type="time"
          value={time}
          onChange={(e) => setTime(e.target.value)}
          className="h-9 w-28"
        />
        <Select
          aria-label="Ngôn ngữ"
          value={audio}
          onChange={(e) => setAudio(e.target.value as ShowtimeAudio)}
          className="h-9 w-32"
        >
          {Object.values(ShowtimeAudio).map((value) => (
            <option key={value} value={value}>
              {AUDIO_LABELS[value]}
            </option>
          ))}
        </Select>
        <Button type="submit" size="sm" variant="outline" disabled={action.busy}>
          Lưu
        </Button>
      </div>
      {action.error && (
        <p role="alert" className="text-xs text-destructive">
          {action.error}
        </p>
      )}
    </form>
  );
}

/** UC-M01 3a: copy one day's schedule onto following days, previewing conflicts first. */
function CopySchedule({ cinemaId }: { cinemaId: string }) {
  const [fromDate, setFromDate] = useState(cinemaToday());
  const [days, setDays] = useState(1);
  const [preview, setPreview] = useState<ScheduleCopyResult | null>(null);
  const action = useAction();
  const copy = useOpsMutation(cinemaId, (body: Parameters<typeof copySchedule>[1]) =>
    copySchedule(cinemaId, body),
  );
  const toDates = Array.from({ length: days }, (_, i) => addDays(fromDate, i + 1));

  const run = async (dryRun: boolean, skipConflicts = false) => {
    action.setError(null);
    try {
      const result = await copy.mutateAsync({ fromDate, toDates, dryRun, skipConflicts });
      setPreview(dryRun ? result : null);
      if (!dryRun) toast({ tone: 'success', title: `Đã tạo ${result.created.length} suất chiếu` });
    } catch (e) {
      const problems = opsErrorDetails(e)?.problems as ScheduleCopyResult['problems'] | undefined;
      if (problems) setPreview({ created: [], plannedCount: 0, problems });
      action.setError(opsErrorMessage(e));
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Sao chép lịch ngày</span>
          <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Sang bao nhiêu ngày sau</span>
          <Input
            type="number"
            min={1}
            max={14}
            value={days}
            onChange={(e) => setDays(Math.min(14, Math.max(1, Number(e.target.value) || 1)))}
            className="w-24"
          />
        </label>
        <Button variant="outline" disabled={action.busy} onClick={() => void run(true)}>
          Xem trước
        </Button>
        <Button disabled={action.busy || !preview} onClick={() => void run(false, true)}>
          Tạo (bỏ qua suất xung đột)
        </Button>
      </div>
      <FormAlert message={action.error} />
      {preview && (
        <div className="space-y-2 text-sm">
          <p>
            Sẽ tạo {preview.plannedCount} suất · {preview.problems.length} suất không tạo được.
          </p>
          {preview.problems.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              {preview.problems.map((problem) => (
                <li key={`${problem.sourceShowtimeId}-${problem.date}`}>
                  {when(problem.startsAt)} · {problem.movieTitle} · {problem.roomName}:{' '}
                  {problem.code}
                  {problem.suggestedStartsAt && ` (gợi ý ${cinemaTime(problem.suggestedStartsAt)})`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** `/manager/cinemas/:cinemaId/schedule` (UC-M01, UC-M02). */
export function ManagerScheduleOpsPage() {
  const { cinemaId = '' } = useParams();
  return (
    <AdminShell
      title="Điều phối lịch chiếu"
      description="Sao chép lịch sang ngày khác, theo dõi lấp đầy và đổi phòng khi cần."
    >
      <div className="space-y-6 pb-10">
        <Panel title="Lấp đầy theo ngày">
          <Occupancy cinemaId={cinemaId} />
        </Panel>
        <Panel title="Sao chép lịch">
          <CopySchedule cinemaId={cinemaId} />
        </Panel>
      </div>
    </AdminShell>
  );
}
