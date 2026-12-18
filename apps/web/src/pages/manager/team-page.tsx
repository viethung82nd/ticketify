import { useQueryClient } from '@tanstack/react-query';
import {
  addDays,
  type CinemaEmployee,
  cinemaDateOf,
  type CreateEmployeeRequest,
  createEmployeeRequestSchema,
  MANAGEABLE_STAFF_ROLES,
  type ManageableStaffRole,
  Role,
  type SaveWeekShiftsRequest,
  type ShiftChange,
  type ShiftChangeIssue,
  type ShiftTemplate,
  shiftWindowOf,
  type StaffShiftEntry,
  type TimeWindow,
  windowsOverlap,
} from '@ticketify/shared';
import { CheckCheck, Lock, PlayCircle } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { useBlocker, useParams } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import { toast } from '@/components/ui/toast-store';
import { ROLE_LABELS } from '@/features/admin-users/role-labels';
import { useAuthStore } from '@/features/auth/auth-store';
import { FormAlert } from '@/features/auth/auth-card';
import {
  createEmployee,
  getWeek,
  lockEmployee,
  opsKeys,
  saveWeek,
  setEmployeeRooms,
  unlockEmployee,
  updateEmployee,
  useEmployees,
  useOpsMutation,
  useWeek,
} from '@/features/cinema-ops/ops-api';
import { opsErrorDetails, Panel, td, th, useAction } from '@/features/cinema-ops/ops-ui';
import { useRooms } from '@/features/rooms/use-rooms';
import { CINEMA_TZ, cinemaToday } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

/** The Monday of the cinema week holding `date` (YYYY-MM-DD). */
function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((day + 6) % 7));
}

function NewEmployeeForm({ cinemaId }: { cinemaId: string }) {
  const empty = {
    email: '',
    fullName: '',
    phone: '',
    role: MANAGEABLE_STAFF_ROLES[0] as ManageableStaffRole,
    password: '',
  };
  const [draft, setDraft] = useState(empty);
  const { error, busy, run, setError } = useAction();
  const create = useOpsMutation(cinemaId, (body: CreateEmployeeRequest) =>
    createEmployee(cinemaId, body),
  );
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = createEmployeeRequestSchema.safeParse({
      ...draft,
      phone: draft.phone || undefined,
    });
    if (!parsed.success)
      return setError(parsed.error.issues[0]?.message ?? 'Thông tin chưa hợp lệ');
    const done = await run(() => create.mutateAsync(parsed.data));
    if (done) {
      setDraft(empty);
      toast({ tone: 'success', title: 'Đã tạo tài khoản nhân viên' });
    }
  };
  const field = (key: keyof typeof empty, label: string, type = 'text') => (
    <label className="space-y-1 text-sm">
      <span className="block text-muted-foreground">{label}</span>
      <Input
        type={type}
        value={draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        autoComplete={type === 'password' ? 'new-password' : 'off'}
      />
    </label>
  );
  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6 lg:items-end"
    >
      {field('fullName', 'Họ tên')}
      {field('email', 'Email', 'email')}
      {field('phone', 'Điện thoại')}
      <label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">Vai trò</span>
        <Select
          value={draft.role}
          onChange={(e) => setDraft({ ...draft, role: e.target.value as ManageableStaffRole })}
        >
          {MANAGEABLE_STAFF_ROLES.map((role) => (
            <option key={role} value={role}>
              {ROLE_LABELS[role]}
            </option>
          ))}
        </Select>
      </label>
      {field('password', 'Mật khẩu ban đầu', 'password')}
      <Button type="submit" disabled={busy} className="h-11">
        Thêm nhân viên
      </Button>
      <div className="sm:col-span-3 lg:col-span-6">
        <FormAlert message={error} />
      </div>
    </form>
  );
}

/**
 * Rooms a ticket checker works in, picked by the cinema's manager only (the admin only assigns the
 * cinema). None ticked = every room of the cinema. A counter seller always works at the whole
 * cinema (S14): nothing to pick.
 */
function EmployeeRooms({ cinemaId, person }: { cinemaId: string; person: CinemaEmployee }) {
  const canEdit = useAuthStore((state) => state.user?.role === Role.CINEMA_MANAGER);
  const rooms = useRooms(`/manager/cinemas/${cinemaId}`);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const { error, busy, run } = useAction();
  const save = useOpsMutation(cinemaId, (roomIds: string[]) =>
    setEmployeeRooms(cinemaId, person.id, roomIds),
  );
  const current = person.rooms.map((room) => room.name).join(', ') || 'Toàn bộ rạp';
  if (person.role !== Role.TICKET_CHECKER) return <p className="text-cream">Toàn bộ rạp</p>;
  if (!selected) {
    return (
      <div className="space-y-0.5">
        <p className="text-cream">{current}</p>
        {canEdit && (
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0"
            onClick={() => setSelected(new Set(person.rooms.map((room) => room.id)))}
          >
            Chọn phòng
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <fieldset className="flex flex-wrap gap-x-3 gap-y-1">
        <legend className="sr-only">Phòng phụ trách của {person.fullName}</legend>
        {rooms.data?.map((room) => (
          <label key={room.id} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={selected.has(room.id)}
              onChange={(e) => {
                const next = new Set(selected);
                if (e.target.checked) next.add(room.id);
                else next.delete(room.id);
                setSelected(next);
              }}
            />
            {room.name}
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-muted-foreground">Không chọn phòng nào = toàn bộ rạp.</p>
      <div className="flex gap-1">
        <Button
          size="sm"
          disabled={busy}
          onClick={() =>
            void run(() => save.mutateAsync([...selected])).then((done) => {
              if (done) setSelected(null);
            })
          }
        >
          Lưu phòng
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>
          Hủy
        </Button>
      </div>
      <FormAlert message={error} />
    </div>
  );
}

function Employees({ cinemaId }: { cinemaId: string }) {
  const { data, error, refetch } = useEmployees(cinemaId);
  const action = useAction();
  const mutate = useOpsMutation(cinemaId, (fn: () => Promise<unknown>) => fn());
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  return (
    <div className="space-y-2">
      <FormAlert message={action.error} />
      <TableScroll label="Nhân viên của rạp" busy={!data}>
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead>
            <tr>
              <th className={th}>Nhân viên</th>
              <th className={th}>Vai trò</th>
              <th className={th}>Phòng phụ trách</th>
              <th className={th}>Trạng thái</th>
              <th className={th}>
                <span className="sr-only">Thao tác</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {data?.map((person) => (
              <tr key={person.id} className="border-t border-line/10">
                <td className={td}>
                  <span className="block font-medium text-cream">{person.fullName}</span>
                  <span className="text-xs text-muted-foreground">{person.email}</span>
                </td>
                <td className={td}>
                  <Select
                    aria-label={`Vai trò của ${person.fullName}`}
                    value={person.role}
                    disabled={action.busy}
                    onChange={(e) =>
                      void action.run(() =>
                        mutate.mutateAsync(() =>
                          updateEmployee(cinemaId, person.id, {
                            role: e.target.value as ManageableStaffRole,
                          }),
                        ),
                      )
                    }
                    className="h-9 w-40"
                  >
                    {MANAGEABLE_STAFF_ROLES.map((role) => (
                      <option key={role} value={role}>
                        {ROLE_LABELS[role]}
                      </option>
                    ))}
                  </Select>
                </td>
                <td className={td}>
                  <EmployeeRooms cinemaId={cinemaId} person={person} />
                </td>
                <td className={td}>
                  {person.lockedAt ? `Đã khóa: ${person.lockedReason ?? ''}` : 'Đang làm'}
                </td>
                <td className={`${td} text-right`}>
                  <Button
                    size="sm"
                    variant={person.lockedAt ? 'outline' : 'destructive'}
                    disabled={action.busy}
                    onClick={() => {
                      if (person.lockedAt) {
                        void action.run(() =>
                          mutate.mutateAsync(() => unlockEmployee(cinemaId, person.id)),
                        );
                        return;
                      }
                      const reason = window.prompt(`Lý do khóa tài khoản ${person.fullName}?`);
                      if (reason?.trim())
                        void action.run(() =>
                          mutate.mutateAsync(() =>
                            lockEmployee(cinemaId, person.id, reason.trim()),
                          ),
                        );
                    }}
                  >
                    {person.lockedAt ? 'Mở khóa' : 'Khóa'}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}

type Cell = Pick<ShiftChange, 'userId' | 'date' | 'shiftId'>;

const keyOf = (cell: Cell) => `${cell.userId}|${cell.date}|${cell.shiftId}`;
const cellOf = (key: string): Cell => {
  const [userId = '', date = '', shiftId = ''] = key.split('|');
  return { userId, date, shiftId };
};
const dayLabel = (date: string) => `${date.slice(8)}/${date.slice(5, 7)}`;
const weekdayOf = (date: string) => WEEKDAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7];
/** `08:00–14:00`, `18:00–01:00 (+1 ngày)` when the shift ends the next day. */
const hoursOf = (shift: Pick<ShiftTemplate, 'startTime' | 'endTime'>) =>
  `${shift.startTime}–${shift.endTime}${shift.endTime > shift.startTime ? '' : ' (+1 ngày)'}`;
/** Lower case without Vietnamese marks: "Lan" finds "Lân". */
const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd');

/** From this many hours in one day, the grid shows the day's total as a warning. */
const LONG_DAY_HOURS = 8;
const hoursIn = (w: TimeWindow) => (w.endAt.getTime() - w.startAt.getTime()) / 3_600_000;
/** "12 giờ", "6,5 giờ". */
const hoursLabel = (hours: number) =>
  `${String(Math.round(hours * 10) / 10).replace('.', ',')} giờ`;

const LEAVE_MESSAGE = 'Lịch ca có thay đổi chưa lưu. Rời đi và bỏ các thay đổi này?';

/** Asks before leaving with unsaved changes: another page of the app, or closing/reloading the tab. */
function useLeaveGuard(dirty: boolean) {
  const blocker = useBlocker(dirty);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (window.confirm(LEAVE_MESSAGE)) blocker.proceed();
    else blocker.reset();
  }, [blocker]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
}

interface CopyReport {
  added: number;
  skipped: string[];
}

/**
 * The week's roster (UC-M10): one chip per shift template in each day of each employee. Edits
 * stay local (a set of toggled cells) until "Lưu lịch tuần" sends only them; the server checks
 * every rule again. A chip is locked when the shift has started, a till was opened from it, the
 * employee is suspended, or it would overlap another chosen shift of the same person.
 */
function WeekRoster({ cinemaId }: { cinemaId: string }) {
  const canEdit = useAuthStore((state) => state.user?.role === Role.CINEMA_MANAGER);
  const client = useQueryClient();
  const [weekStart, setWeekStart] = useState(() => mondayOf(cinemaToday()));
  const { data: staff } = useEmployees(cinemaId);
  const { data: week, error, refetch } = useWeek(cinemaId, weekStart);
  /** Cells flipped against what is saved: an unsaved add, or an unsaved cancel. */
  const [toggled, setToggled] = useState<Set<string>>(new Set());
  const [issues, setIssues] = useState<Map<string, string>>(new Map());
  const [report, setReport] = useState<CopyReport | null>(null);
  const [roleFilter, setRoleFilter] = useState<ManageableStaffRole | ''>('');
  const [search, setSearch] = useState('');
  const action = useAction();
  const save = useOpsMutation(cinemaId, (body: SaveWeekShiftsRequest) => saveWeek(cinemaId, body));
  const dirty = toggled.size > 0;
  useLeaveGuard(dirty);

  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  // Server time: a shift that started at or before it is locked (the server refuses it anyway).
  const now = week ? new Date(week.now) : null;
  const today = now ? cinemaDateOf(now, CINEMA_TZ) : cinemaToday();
  const shifts = week?.shifts ?? [];
  const shiftById = new Map(shifts.map((shift) => [shift.id, shift]));
  const saved = new Map(week?.entries.map((entry) => [keyOf(entry), entry]));
  const people = new Map(staff?.map((person) => [person.id, person]));
  const templateWindows = new Map(
    days.flatMap((date) =>
      shifts.map((shift) => [
        `${date}|${shift.id}`,
        shiftWindowOf(date, shift.startTime, shift.endTime, CINEMA_TZ),
      ]),
    ),
  );
  const windowOf = (cell: Cell): TimeWindow => {
    const entry = saved.get(keyOf(cell));
    if (entry) return { startAt: new Date(entry.startAt), endAt: new Date(entry.endAt) };
    // Every cell drawn or copied is of a template listed for this week.
    return templateWindows.get(`${cell.date}|${cell.shiftId}`)!;
  };
  const cellsOf = (userId: string) =>
    days.flatMap((date) => shifts.map((shift) => ({ userId, date, shiftId: shift.id })));
  const isOn = (cell: Cell, flips: Set<string> = toggled) =>
    saved.has(keyOf(cell)) !== flips.has(keyOf(cell));
  /** Another chosen shift of the same person this one would overlap (all days of the week). */
  const clashOf = (cell: Cell, flips: Set<string> = toggled) => {
    const window = windowOf(cell);
    return cellsOf(cell.userId).find(
      (other) =>
        keyOf(other) !== keyOf(cell) &&
        isOn(other, flips) &&
        windowsOverlap(windowOf(other), window),
    );
  };
  /** Hours of the person's chosen shifts on `date` (a shift across midnight counts on its date). */
  const hoursOn = (userId: string, date: string, flips: Set<string> = toggled) =>
    shifts.reduce((sum, shift) => {
      const cell = { userId, date, shiftId: shift.id };
      return isOn(cell, flips) ? sum + hoursIn(windowOf(cell)) : sum;
    }, 0);
  const maxHours = week?.maxDailyShiftHours ?? Infinity;
  /** Adding `cell` would take its day over the cinema's limit (the server refuses it too). */
  const tooLong = (cell: Cell, flips: Set<string> = toggled) =>
    hoursOn(cell.userId, cell.date, flips) + hoursIn(windowOf(cell)) > maxHours;
  const tooLongText = `Vượt quá ${maxHours} giờ làm trong ngày`;
  const clashText = (cell: Cell, clash: Cell) => {
    const shift = shiftById.get(clash.shiftId);
    return (
      `Trùng giờ với ca ${shift?.name ?? ''} (${shift?.startTime}–${shift?.endTime})` +
      (clash.date === cell.date ? '' : ` ngày ${dayLabel(clash.date)}`)
    );
  };
  /** Why the cell cannot change, whatever else is chosen; null when it can. */
  const fixedReason = (person: CinemaEmployee, cell: Cell): string | null => {
    const entry = saved.get(keyOf(cell));
    if (!canEdit) return 'Chỉ quản lý rạp được xếp ca';
    if (person.lockedAt) return 'Nhân viên đã bị khóa: chỉ xem';
    if (entry?.till === 'OPEN') return 'Đang làm: đã mở ca thu ngân từ phân công này';
    if (entry?.till === 'DONE') return 'Đã làm: ca thu ngân từ phân công này đã kết thúc';
    if (!now || windowOf(cell).startAt <= now) return 'Ca đã bắt đầu hoặc đã qua';
    if (!isOn(cell) && !shiftById.get(cell.shiftId)?.isActive) return 'Ca này đã ngừng sử dụng';
    return null;
  };
  const reasonOf = (person: CinemaEmployee, cell: Cell): string | null => {
    const fixed = fixedReason(person, cell);
    if (fixed || isOn(cell)) return fixed;
    const clash = clashOf(cell);
    if (clash) return clashText(cell, clash);
    return tooLong(cell) ? tooLongText : null;
  };

  // Suspended employees only show when the week still has shifts of theirs (read-only).
  const withShifts = new Set(week?.entries.map((entry) => entry.userId));
  const rows = (staff ?? []).filter((person) => !person.lockedAt || withShifts.has(person.id));
  const needle = fold(search.trim());
  const shown = rows.filter(
    (person) =>
      (!roleFilter || person.role === roleFilter) && fold(person.fullName).includes(needle),
  );
  const working = rows.filter((person) => !person.lockedAt);

  const reset = () => {
    setToggled(new Set());
    setIssues(new Map());
    setReport(null);
    action.setError(null);
  };
  const flip = (key: string) => {
    const next = new Set(toggled);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setToggled(next);
    if (issues.has(key)) setIssues(new Map([...issues].filter(([k]) => k !== key)));
  };
  const move = (weeks: number) => {
    if (dirty && !window.confirm(LEAVE_MESSAGE)) return;
    reset();
    setWeekStart(addDays(weekStart, weeks * 7));
  };

  /** Last week's ACTIVE shifts on the same weekday and template, as unsaved changes. */
  const copyPreviousWeek = async () => {
    const previous = addDays(weekStart, -7);
    const last = await action.run(() =>
      client.fetchQuery({
        queryKey: opsKeys.week(cinemaId, previous),
        queryFn: () => getWeek(cinemaId, previous),
      }),
    );
    if (!last) return;
    const next = new Set(toggled);
    let added = 0;
    const skipped: string[] = [];
    for (const entry of last.entries) {
      const cell = { userId: entry.userId, date: addDays(entry.date, 7), shiftId: entry.shiftId };
      const person = people.get(cell.userId);
      const shift = shiftById.get(cell.shiftId);
      const what = `${entry.fullName}, ${weekdayOf(cell.date)} ${dayLabel(cell.date)}, ca ${shift?.name ?? 'đã xóa'}`;
      if (isOn(cell, next)) continue;
      if (!person || person.lockedAt) {
        skipped.push(`${what}: nhân viên đã bị khóa hoặc không còn ở rạp`);
      } else if (!shift?.isActive) {
        skipped.push(`${what}: ca đã ngừng sử dụng`);
      } else if (!now || windowOf(cell).startAt <= now) {
        skipped.push(`${what}: ca đã bắt đầu hoặc đã qua`);
      } else {
        const clash = clashOf(cell, next);
        const text = clash ? clashText(cell, clash) : tooLong(cell, next) ? tooLongText : null;
        if (text) {
          skipped.push(`${what}: ${text.charAt(0).toLowerCase()}${text.slice(1)}`);
        } else {
          next.add(keyOf(cell));
          added += 1;
        }
      }
    }
    setToggled(next);
    setReport({ added, skipped });
  };

  /** Unticks every shift still editable: not started, no till opened from it, employee unlocked. */
  const clearWeek = () => {
    if (
      !window.confirm(
        'Bỏ chọn mọi ca còn sửa được trong tuần này? Ca đã bắt đầu hoặc đang làm được giữ nguyên. Thay đổi chỉ áp dụng khi bấm "Lưu lịch tuần".',
      )
    ) {
      return;
    }
    const next = new Set(toggled);
    for (const person of working) {
      for (const cell of cellsOf(person.id)) {
        if (!isOn(cell, next) || fixedReason(person, cell)) continue;
        if (next.has(keyOf(cell))) next.delete(keyOf(cell));
        else next.add(keyOf(cell));
      }
    }
    setToggled(next);
  };

  const submit = async () => {
    const changes = [...toggled].map(cellOf);
    const body = {
      weekStart,
      add: changes.filter((cell) => !saved.has(keyOf(cell))),
      cancel: changes.filter((cell) => saved.has(keyOf(cell))),
    };
    const result = await action.run(async () => {
      try {
        return await save.mutateAsync(body);
      } catch (e) {
        const refused = (opsErrorDetails(e)?.errors ?? []) as ShiftChangeIssue[];
        setIssues(new Map(refused.map((issue) => [keyOf(issue), issue.message])));
        throw e;
      }
    });
    if (result) {
      client.setQueryData(opsKeys.week(cinemaId, weekStart), result);
      reset();
      toast({ tone: 'success', title: 'Đã lưu lịch ca tuần' });
    }
  };

  /** Per day and template: everyone chosen (unsaved included), by role. */
  const total = (date: string, shiftId: string) => {
    const chosen = working.filter((person) => isOn({ userId: person.id, date, shiftId }));
    const counter = chosen.filter((person) => person.role === Role.POS_STAFF).length;
    return { all: chosen.length, counter, checker: chosen.length - counter };
  };
  /** A shift of a past day, or of today that has ended (server time): no staffing warning. */
  const ended = (date: string, shiftId: string) =>
    date < today || (now !== null && templateWindows.get(`${date}|${shiftId}`)!.endAt <= now);
  // Opaque (the row is sticky) with the same tint as today's cells above it.
  const todayTint = 'bg-linear-to-b from-primary/5 to-primary/5';
  const stickyHead = 'sticky top-0 z-20 bg-surface';
  const stickyName = 'sticky left-0 z-10 bg-surface group-hover:bg-muted';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => move(-1)}>
          Tuần trước
        </Button>
        <span className="text-sm text-cream tabular-nums">
          {dayLabel(weekStart)} → {dayLabel(days[6]!)}/{days[6]!.slice(0, 4)}
        </span>
        <Button size="sm" variant="outline" onClick={() => move(1)}>
          Tuần sau
        </Button>
        {canEdit && (
          <div className="ml-auto flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!week || action.busy}
              onClick={() => void copyPreviousWeek()}
            >
              Sao chép tuần trước
            </Button>
            <Button size="sm" variant="outline" disabled={!week} onClick={clearWeek}>
              Xóa lịch tuần
            </Button>
            <Button size="sm" variant="ghost" disabled={!dirty} onClick={reset}>
              Hủy thay đổi
            </Button>
            <Button size="sm" disabled={!dirty || action.busy} onClick={() => void submit()}>
              Lưu lịch tuần{dirty ? ` (${toggled.size})` : ''}
            </Button>
          </div>
        )}
      </div>

      {shifts.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {shifts.map((shift) => `${shift.name} ${hoursOf(shift)}`).join(' · ')}
        </p>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Vai trò</span>
          <Select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as ManageableStaffRole | '')}
            className="h-9 w-44"
          >
            <option value="">Tất cả vai trò</option>
            {MANAGEABLE_STAFF_ROLES.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Tìm theo tên</span>
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-56"
          />
        </label>
      </div>

      <FormAlert message={action.error} />
      {issues.size > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-destructive">
          {[...issues.values()].map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
      {report && (
        <div role="status" className="rounded-xl border border-line/10 p-3 text-sm">
          <div className="flex items-start justify-between gap-2">
            <p className="text-cream">
              Đã thêm {report.added}, bỏ qua {report.skipped.length}
              {report.added > 0 ? '. Xem lại rồi bấm "Lưu lịch tuần".' : '.'}
            </p>
            <Button size="sm" variant="ghost" onClick={() => setReport(null)}>
              Đóng
            </Button>
          </div>
          {report.skipped.length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
              {report.skipped.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <TableScroll
        label="Lịch ca tuần"
        busy={!week || !staff}
        className="max-h-[70vh] overflow-y-auto"
      >
        {/* One column set for the header, the employees and the totals: they cannot drift apart. */}
        <table className="w-full min-w-[1000px] table-fixed border-separate border-spacing-0 text-left text-sm">
          <colgroup>
            <col className="w-48" />
            {days.map((day) => (
              <col key={day} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className={cn(th, stickyHead, 'left-0 z-30')}>Nhân viên</th>
              {days.map((day) => (
                <th
                  key={day}
                  id={`roster-day-${day}`}
                  aria-current={day === today ? 'date' : undefined}
                  className={cn(th, stickyHead, day === today && 'text-cream')}
                >
                  <span
                    className={cn(
                      day === today && 'inline-block rounded-md bg-primary/10 px-1.5 py-0.5',
                    )}
                  >
                    {weekdayOf(day)} {dayLabel(day)}
                    {/* Own line: the columns share the width equally (table-fixed). */}
                    {day === today && <span className="block text-xs">Hôm nay</span>}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((person) => (
              <tr key={person.id} className={cn('group', person.lockedAt && 'opacity-60')}>
                <th
                  scope="row"
                  className={cn(td, stickyName, 'border-t border-line/10 font-normal')}
                >
                  <span className="block font-medium text-cream">{person.fullName}</span>
                  <span className="text-xs text-muted-foreground">
                    {ROLE_LABELS[person.role]}
                    {person.lockedAt ? ' · đã khóa' : ''}
                  </span>
                </th>
                {days.map((date) => {
                  const hours = hoursOn(person.id, date);
                  return (
                    <td
                      key={date}
                      className={cn(
                        td,
                        'border-t border-line/10 group-hover:bg-muted',
                        date === today && 'bg-primary/5',
                      )}
                    >
                      <div className="flex flex-col gap-1">
                        {hours > LONG_DAY_HOURS && (
                          <span className="text-xs font-medium text-amber-300">
                            {hoursLabel(hours)}
                          </span>
                        )}
                        {shifts.map((shift) => {
                          const cell = { userId: person.id, date, shiftId: shift.id };
                          const key = keyOf(cell);
                          return (
                            <ShiftChip
                              key={shift.id}
                              name={shift.name}
                              label={`${person.fullName}, ${weekdayOf(date)} ${dayLabel(date)}, ca ${shift.name} ${hoursOf(shift)}`}
                              on={isOn(cell)}
                              changed={toggled.has(key)}
                              reason={reasonOf(person, cell)}
                              till={saved.get(key)?.till ?? null}
                              issue={issues.get(key) ?? null}
                              onToggle={() => flip(key)}
                            />
                          );
                        })}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
            {week && staff && shown.length === 0 && (
              <tr>
                <td colSpan={8} className={cn(td, 'text-muted-foreground')}>
                  Không có nhân viên nào khớp bộ lọc.
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <th
                scope="row"
                className={cn(
                  td,
                  'sticky bottom-0 left-0 z-30 border-t border-line/20 bg-surface font-medium',
                )}
              >
                Nhân viên quầy / ca
                <span className="block text-xs font-normal text-muted-foreground">
                  rê chuột để xem tổng số người
                </span>
              </th>
              {days.map((date) => (
                <td
                  key={date}
                  headers={`roster-day-${date}`}
                  className={cn(
                    td,
                    'sticky bottom-0 z-20 border-t border-line/20 bg-surface text-xs tabular-nums',
                    date === today && todayTint,
                  )}
                >
                  <ul className="space-y-0.5">
                    {shifts.map((shift) => {
                      const { all, counter, checker } = total(date, shift.id);
                      const min = shift.minCounterStaff;
                      const over = ended(date, shift.id);
                      const missing = over ? 0 : Math.max(0, min - counter);
                      const tip =
                        `Ca ${shift.name} ${shift.startTime}–${shift.endTime}: ${all} người ` +
                        `(${counter} nhân viên quầy, ${checker} soát vé). ` +
                        (over
                          ? 'Ca đã kết thúc.'
                          : min === 0
                            ? 'Ca này không yêu cầu nhân viên quầy.'
                            : `Cần tối thiểu ${min} nhân viên quầy.`);
                      return (
                        <li
                          key={shift.id}
                          title={tip}
                          className={cn(
                            'flex flex-wrap gap-x-2',
                            missing > 0
                              ? 'font-medium text-destructive'
                              : (over || (min === 0 && counter === 0)) && 'text-muted-foreground',
                          )}
                        >
                          {/* Narrow columns wrap between whole words, the count kept on the right. */}
                          <span className="whitespace-nowrap">{shift.name}</span>
                          <span className="ml-auto text-right">
                            <span className="whitespace-nowrap">
                              {missing > 0 ? `${counter}/${min} quầy` : `${counter} quầy`}
                            </span>
                            {missing > 0 && (
                              <span className="whitespace-nowrap"> · thiếu {missing}</span>
                            )}
                          </span>
                          <span className="sr-only">. {tip}</span>
                        </li>
                      );
                    })}
                  </ul>
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </TableScroll>
    </div>
  );
}

/**
 * One shift of one day of one employee, as a toggle button. Locked chips stay focusable
 * (aria-disabled) so the reason is read out and shown on hover.
 */
function ShiftChip({
  name,
  label,
  on,
  changed,
  reason,
  till,
  issue,
  onToggle,
}: {
  name: string;
  label: string;
  on: boolean;
  changed: boolean;
  reason: string | null;
  till: StaffShiftEntry['till'];
  issue: string | null;
  onToggle: () => void;
}) {
  const Icon =
    till === 'OPEN' ? PlayCircle : till === 'DONE' ? CheckCheck : reason && on ? Lock : null;
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-disabled={reason ? true : undefined}
      aria-label={`${label}${changed ? ', chưa lưu' : ''}${reason ? `. ${reason}` : ''}${issue ? `. ${issue}` : ''}`}
      title={issue ?? reason ?? undefined}
      onClick={() => {
        if (!reason) onToggle();
      }}
      className={cn(
        'flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
        on
          ? 'border-transparent bg-primary text-primary-foreground'
          : 'border-line/20 text-muted-foreground hover:border-line/40 hover:text-cream',
        reason && 'cursor-not-allowed',
        reason && on && 'bg-line/20 text-cream',
        reason &&
          !on &&
          'border-dashed opacity-60 hover:border-line/20 hover:text-muted-foreground',
        changed && !issue && 'ring-2 ring-ring/60',
        issue && 'ring-2 ring-destructive',
      )}
    >
      {Icon && <Icon aria-hidden className="size-3.5" />}
      {name}
      {till && <span className="font-normal">· {till === 'OPEN' ? 'Đang làm' : 'Đã làm'}</span>}
    </button>
  );
}

/** `/manager/cinemas/:cinemaId/team` (UC-M10): the cinema's employees and their weekly shifts. */
export function ManagerTeamPage() {
  const { cinemaId = '' } = useParams();
  return (
    <AdminShell title="Nhân sự" description="Tài khoản nhân viên của rạp và lịch ca theo tuần.">
      <div className="space-y-6 pb-10">
        <Panel title="Thêm nhân viên">
          <NewEmployeeForm cinemaId={cinemaId} />
        </Panel>
        <Panel title="Nhân viên">
          <Employees cinemaId={cinemaId} />
        </Panel>
        <Panel title="Lịch ca">
          <WeekRoster cinemaId={cinemaId} />
        </Panel>
      </div>
    </AdminShell>
  );
}
