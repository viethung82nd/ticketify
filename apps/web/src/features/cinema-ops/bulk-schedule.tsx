/* eslint-disable react-refresh/only-export-components -- the draft helpers belong with the form and bar that make the draft */
import {
  BULK_SCHEDULE_LIMITS,
  type BulkIssueCode,
  type BulkPlannedShowtime,
  type BulkSchedulePlan,
  type BulkSchedulePreviewRequest,
  bulkSchedulePreviewRequestSchema,
  isBulkWarning,
  RoomStatus,
  ShowtimeAudio,
} from '@ticketify/shared';
import { Loader2, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { toast } from '@/components/ui/toast-store';
import { FormAlert } from '@/features/auth/auth-card';
import { useSchedulableMovies } from '@/features/catalog/use-catalog';
import { useRooms } from '@/features/rooms/use-rooms';
import { cinemaDate, cinemaIso, cinemaTime, longDayLabel } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';
import { applyBulkSchedule, previewBulkSchedule, useOpsMutation } from './ops-api';
import { opsErrorDetails, opsErrorMessage, useAction } from './ops-ui';
import { AUDIO_LABELS, type Block } from './schedule-grid';

export const ISSUE_LABELS: Record<BulkIssueCode, string> = {
  SHOWTIME_OVERLAP: 'Trùng lịch phòng',
  PAST: 'Giờ đã qua',
  ROOM_NOT_ACTIVE: 'Phòng đang tạm ngưng',
  OUTSIDE_RELEASE_WINDOW: 'Ngoài thời gian phát hành',
  TOO_CLOSE: `Lệch dưới ${BULK_SCHEDULE_LIMITS.staggerMinutes} phút với phòng khác`,
  AFTER_CLOSING: 'Phim kết thúc sau giờ đóng cửa',
};

const MINUTE_MS = 60_000;
const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export type Item = BulkPlannedShowtime & { key: number; edited: boolean };
export interface Draft {
  request: BulkSchedulePreviewRequest;
  plan: BulkSchedulePlan;
  items: Item[];
}

let nextKey = 0;
const keyed = (items: BulkPlannedShowtime[]): Item[] =>
  items.map((item) => ({ ...item, key: nextKey++, edited: false }));

/** A start moved by hand: times recomputed here, issues cleared (the server checks on save). */
export function retime(draft: Draft, key: number, time: string): Draft {
  const { adsMinutes, cleanupMinutes } = draft.request;
  const duration = draft.plan.movie.duration;
  return {
    ...draft,
    items: draft.items.map((item) => {
      const startsAt = item.key === key && cinemaIso(cinemaDate(item.startsAt), time);
      if (!startsAt) return item;
      const start = new Date(startsAt).getTime();
      const filmStart = start + adsMinutes * MINUTE_MS;
      const filmEnd = filmStart + duration * MINUTE_MS;
      return {
        ...item,
        startsAt: new Date(start).toISOString(),
        filmStartsAt: new Date(filmStart).toISOString(),
        filmEndsAt: new Date(filmEnd).toISOString(),
        endsAt: new Date(filmEnd + cleanupMinutes * MINUTE_MS).toISOString(),
        issues: [],
        edited: true,
      };
    }),
  };
}

export const hasError = (item: Item) => item.issues.some((issue) => !isBulkWarning(issue.code));

/** The preview drawn on the schedule grid as dashed blocks (key `plan-<n>`). */
export const draftBlocks = (draft: Draft): Block[] =>
  draft.items.map((item) => ({
    key: `plan-${item.key}`,
    roomId: item.roomId,
    movieId: draft.request.movieId,
    title: draft.plan.movie.title,
    audio: draft.request.audio,
    startsAt: item.startsAt,
    filmStartsAt: item.filmStartsAt,
    filmEndsAt: item.filmEndsAt,
    endsAt: item.endsAt,
    planned: true,
    error: hasError(item),
  }));

/**
 * Simple scheduling, step 1: the form. Its preview (nothing written) goes to the page, which draws
 * it on the grid; `DraftBar` saves it all at once.
 */
export function BulkForm({
  cinemaId,
  date,
  onDraft,
}: {
  cinemaId: string;
  date: string;
  onDraft: (draft: Draft) => void;
}) {
  const movies = useSchedulableMovies();
  const rooms = useRooms(`/manager/cinemas/${cinemaId}`);
  const [form, setForm] = useState<BulkSchedulePreviewRequest>({
    movieId: '',
    roomIds: [],
    fromDate: date,
    toDate: date,
    perDay: 5,
    firstStart: '09:00',
    audio: ShowtimeAudio.SUBTITLED,
    adsMinutes: 15,
    cleanupMinutes: 15,
  });
  const action = useAction();
  const set = (patch: Partial<BulkSchedulePreviewRequest>) => setForm((f) => ({ ...f, ...patch }));
  const num = (value: string) => (value === '' ? Number.NaN : Number(value));

  const preview = async () => {
    const parsed = bulkSchedulePreviewRequestSchema.safeParse(form);
    if (!parsed.success) {
      action.setError(parsed.error.issues[0]?.message ?? 'Kiểm tra lại các trường');
      return;
    }
    const plan = await action.run(() => previewBulkSchedule(cinemaId, parsed.data));
    if (plan) onDraft({ request: parsed.data, plan, items: keyed(plan.items) });
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className="block text-muted-foreground">Phim (chỉ phim đã mở xếp lịch)</span>
          <Select
            value={form.movieId}
            onChange={(e) => set({ movieId: e.target.value })}
            disabled={movies.isPending}
          >
            <option value="">{movies.isPending ? 'Đang tải…' : 'Chọn phim…'}</option>
            {movies.data?.map((movie) => (
              <option key={movie.id} value={movie.id}>
                {movie.title} ({movie.duration} phút)
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Từ ngày</span>
          <DateField
            label="Từ ngày"
            value={form.fromDate}
            onChange={(fromDate) => set({ fromDate })}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Đến ngày</span>
          <DateField label="Đến ngày" value={form.toDate} onChange={(toDate) => set({ toDate })} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Số suất mỗi ngày</span>
          <Input
            type="number"
            min={1}
            max={BULK_SCHEDULE_LIMITS.perDayMax}
            value={Number.isNaN(form.perDay) ? '' : form.perDay}
            onChange={(e) => set({ perDay: num(e.target.value) })}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Giờ suất đầu</span>
          <Input
            type="time"
            value={form.firstStart}
            onChange={(e) => set({ firstStart: e.target.value })}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Quảng cáo, trailer (phút)</span>
          <Input
            type="number"
            min={BULK_SCHEDULE_LIMITS.adsMin}
            max={BULK_SCHEDULE_LIMITS.adsMax}
            value={Number.isNaN(form.adsMinutes) ? '' : form.adsMinutes}
            onChange={(e) => set({ adsMinutes: num(e.target.value) })}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Dọn phòng (phút)</span>
          <Input
            type="number"
            min={BULK_SCHEDULE_LIMITS.cleanupMin}
            max={BULK_SCHEDULE_LIMITS.cleanupMax}
            value={Number.isNaN(form.cleanupMinutes) ? '' : form.cleanupMinutes}
            onChange={(e) => set({ cleanupMinutes: num(e.target.value) })}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Phụ đề / lồng tiếng</span>
          <Select
            value={form.audio}
            onChange={(e) => set({ audio: e.target.value as ShowtimeAudio })}
          >
            {Object.values(ShowtimeAudio).map((value) => (
              <option key={value} value={value}>
                {AUDIO_LABELS[value]}
              </option>
            ))}
          </Select>
        </label>
        <fieldset className="space-y-1 text-sm sm:col-span-2 lg:col-span-3">
          <legend className="mb-1 text-muted-foreground">
            Phòng (chọn nhiều phòng: suất chia xen kẽ, lệch nhau ít nhất{' '}
            {BULK_SCHEDULE_LIMITS.staggerMinutes} phút)
          </legend>
          <div className="flex flex-wrap gap-2">
            {rooms.data?.map((room) => {
              const checked = form.roomIds.includes(room.id);
              return (
                <label
                  key={room.id}
                  className={cn(
                    'flex h-10 cursor-pointer items-center gap-2 rounded-xl border px-3',
                    checked ? 'border-brand/60 bg-brand/10 text-cream' : 'border-line/15',
                  )}
                >
                  <input
                    type="checkbox"
                    className="accent-brand"
                    checked={checked}
                    onChange={() =>
                      set({
                        roomIds: checked
                          ? form.roomIds.filter((id) => id !== room.id)
                          : [...form.roomIds, room.id],
                      })
                    }
                  />
                  {room.name}
                  {room.status !== RoomStatus.ACTIVE && (
                    <span className="text-xs text-muted-foreground">(tạm ngưng)</span>
                  )}
                </label>
              );
            })}
          </div>
        </fieldset>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" disabled={action.busy} onClick={() => void preview()}>
          {action.busy && <Loader2 className="animate-spin" aria-hidden />}
          Xem trước trên lưới
        </Button>
        <p className="text-xs text-muted-foreground">
          Giờ in trên vé là giờ bắt đầu quảng cáo. Xem trước chưa lưu gì.
        </p>
      </div>
      <FormAlert message={action.error} />
    </div>
  );
}

/**
 * Simple scheduling, step 2: the preview's summary, its days, and saving it all at once. The
 * server checks everything again and creates nothing on an error; the items it checked come back
 * marked on the grid.
 */
export function DraftBar({
  cinemaId,
  draft,
  date,
  onDate,
  onChange,
}: {
  cinemaId: string;
  draft: Draft;
  date: string;
  onDate: (date: string) => void;
  onChange: (draft: Draft | null) => void;
}) {
  const action = useAction();
  const save = useOpsMutation(cinemaId, (body: Parameters<typeof applyBulkSchedule>[1]) =>
    applyBulkSchedule(cinemaId, body),
  );
  const apply = async () => {
    const { movieId, audio, adsMinutes, cleanupMinutes } = draft.request;
    action.setError(null);
    try {
      const result = await save.mutateAsync({
        movieId,
        audio,
        adsMinutes,
        cleanupMinutes,
        items: draft.items.map((item) => ({ roomId: item.roomId, startsAt: item.startsAt })),
      });
      toast({ tone: 'success', title: `Đã tạo ${result.created.length} suất chiếu` });
      onChange(null);
    } catch (e) {
      const checked = opsErrorDetails(e)?.items as BulkPlannedShowtime[] | undefined;
      if (checked?.length) onChange({ ...draft, items: keyed(checked) });
      action.setError(opsErrorMessage(e));
    }
  };
  const errorCount = draft.items.filter(hasError).length;
  const dates = [...new Set(draft.items.map((item) => item.date))].sort();

  return (
    <div className="space-y-3 rounded-2xl border border-dashed border-brand/50 bg-brand/5 p-4">
      <p className="text-sm text-cream">
        Bản xem trước · {draft.plan.movie.title}: chu kỳ {draft.plan.cycleMinutes} phút (quảng cáo{' '}
        {draft.request.adsMinutes} + phim {draft.plan.movie.duration} + dọn{' '}
        {draft.request.cleanupMinutes}) · {draft.items.length} suất · rạp đóng cửa{' '}
        {hhmm(draft.plan.closingMinutes)}
        {errorCount > 0 && <span className="text-destructive"> · {errorCount} suất có lỗi</span>}
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Ngày trong bản xem trước">
        {dates.map((day) => {
          const own = draft.items.filter((item) => item.date === day);
          const bad = own.filter(hasError).length;
          return (
            <Button
              key={day}
              size="sm"
              variant={day === date ? 'default' : 'outline'}
              aria-pressed={day === date}
              onClick={() => onDate(day)}
            >
              {longDayLabel(day)} · {own.length} suất
              {bad > 0 && (
                <span className={day === date ? undefined : 'text-destructive'}> ({bad} lỗi)</span>
              )}
            </Button>
          );
        })}
      </div>
      <FormAlert message={action.error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={save.isPending || draft.items.length === 0} onClick={() => void apply()}>
          {save.isPending && <Loader2 className="animate-spin" aria-hidden />}
          Lưu {draft.items.length} suất
        </Button>
        <Button variant="ghost" onClick={() => onChange(null)}>
          Bỏ bản xem trước
        </Button>
        <p className="text-xs text-muted-foreground">
          Bấm một khối nét đứt trên lưới để sửa giờ hoặc bỏ suất đó.
        </p>
      </div>
    </div>
  );
}

export function PlannedCard({
  item,
  onTime,
  onRemove,
}: {
  item: Item;
  onTime: (time: string) => void;
  onRemove: () => void;
}) {
  const hasError = item.issues.some((issue) => !isBulkWarning(issue.code));
  return (
    <div
      className={cn(
        'space-y-1 rounded-lg border p-2',
        hasError
          ? 'border-destructive/50 bg-destructive/5'
          : item.issues.length > 0
            ? 'border-amber-400/40 bg-amber-500/5'
            : 'border-line/10',
      )}
    >
      <div className="flex items-center gap-2">
        <Input
          type="time"
          aria-label={`Giờ bắt đầu suất ${cinemaTime(item.startsAt)} ${item.roomName}`}
          value={cinemaTime(item.startsAt)}
          onChange={(e) => e.target.value && onTime(e.target.value)}
          className="h-9 w-36"
        />
        <Button
          variant="ghost"
          size="icon-sm"
          className="ml-auto rounded-lg"
          aria-label={`Xóa suất ${cinemaTime(item.startsAt)} ${item.roomName}`}
          onClick={onRemove}
        >
          <X aria-hidden />
        </Button>
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">
        Phim {cinemaTime(item.filmStartsAt)}–{cinemaTime(item.filmEndsAt)} · phòng trống{' '}
        {cinemaTime(item.endsAt)}
      </p>
      {item.edited && <p className="text-xs text-muted-foreground">Đã sửa, kiểm tra khi lưu.</p>}
      {item.issues.map((issue) => (
        <p
          key={issue.code}
          className={cn(
            'text-xs',
            isBulkWarning(issue.code) ? 'text-amber-300' : 'text-destructive',
          )}
        >
          {ISSUE_LABELS[issue.code]}
          {issue.with.length > 0 &&
            `: ${issue.with
              .map((other) => `${other.roomName} ${cinemaTime(other.startsAt)} ${other.movieTitle}`)
              .join('; ')}`}
        </p>
      ))}
    </div>
  );
}
