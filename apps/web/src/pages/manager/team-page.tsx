import {
  addDays,
  type CreateEmployeeRequest,
  createEmployeeRequestSchema,
  MANAGEABLE_STAFF_ROLES,
  type ManageableStaffRole,
  ShiftSlot,
  type StaffShiftEntry,
} from '@ticketify/shared';
import { type FormEvent, useState } from 'react';
import { useParams } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import { toast } from '@/components/ui/toast-store';
import { ROLE_LABELS } from '@/features/admin-users/role-labels';
import { FormAlert } from '@/features/auth/auth-card';
import {
  createEmployee,
  lockEmployee,
  setWeek,
  unlockEmployee,
  updateEmployee,
  useEmployees,
  useOpsMutation,
  useWeek,
} from '@/features/cinema-ops/ops-api';
import { Panel, td, th, useAction } from '@/features/cinema-ops/ops-ui';
import { cinemaToday } from '@/lib/cinema-time';

const SLOT_LABELS: Record<ShiftSlot, string> = {
  [ShiftSlot.MORNING]: 'Sáng',
  [ShiftSlot.AFTERNOON]: 'Chiều',
  [ShiftSlot.EVENING]: 'Tối',
};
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

function Employees({ cinemaId }: { cinemaId: string }) {
  const { data, error, refetch } = useEmployees(cinemaId);
  const action = useAction();
  const mutate = useOpsMutation(cinemaId, (fn: () => Promise<unknown>) => fn());
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  return (
    <div className="space-y-2">
      <FormAlert message={action.error} />
      <TableScroll label="Nhân viên của rạp" busy={!data}>
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead>
            <tr>
              <th className={th}>Nhân viên</th>
              <th className={th}>Vai trò</th>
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

const key = (entry: Pick<StaffShiftEntry, 'userId' | 'date' | 'slot'>) =>
  `${entry.userId}|${entry.date}|${entry.slot}`;

/** The week's roster: tick who works which slot of which day, then save the whole week. */
function WeekRoster({ cinemaId }: { cinemaId: string }) {
  const [weekStart, setWeekStart] = useState(() => mondayOf(cinemaToday()));
  const { data: staff } = useEmployees(cinemaId);
  const { data: week, error, refetch } = useWeek(cinemaId, weekStart);
  const [edits, setEdits] = useState<Set<string> | null>(null);
  const action = useAction();
  const save = useOpsMutation(cinemaId, (entries: StaffShiftEntry[]) =>
    setWeek(cinemaId, { weekStart, entries }),
  );
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const chosen = edits ?? new Set(week?.entries.map(key));
  const active = staff?.filter((person) => !person.lockedAt) ?? [];

  const toggle = (k: string) => {
    const next = new Set(chosen);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setEdits(next);
  };
  const move = (weeks: number) => {
    setEdits(null);
    setWeekStart(addDays(weekStart, weeks * 7));
  };
  const submit = async () => {
    const entries = [...chosen].map((k) => {
      const [userId, date, slot] = k.split('|') as [string, string, ShiftSlot];
      return { userId, date, slot };
    });
    if (await action.run(() => save.mutateAsync(entries))) {
      setEdits(null);
      toast({ tone: 'success', title: 'Đã lưu lịch ca tuần' });
    }
  };

  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => move(-1)}>
          Tuần trước
        </Button>
        <span className="text-sm text-cream tabular-nums">
          {weekStart} → {days[6]}
        </span>
        <Button size="sm" variant="outline" onClick={() => move(1)}>
          Tuần sau
        </Button>
        <Button
          size="sm"
          className="ml-auto"
          disabled={!edits || action.busy}
          onClick={() => void submit()}
        >
          Lưu lịch tuần
        </Button>
      </div>
      <FormAlert message={action.error} />
      <TableScroll label="Lịch ca tuần" busy={!week}>
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead>
            <tr>
              <th className={th}>Nhân viên</th>
              {days.map((day, i) => (
                <th key={day} className={th}>
                  {WEEKDAYS[i]} {day.slice(8)}/{day.slice(5, 7)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {active.map((person) => (
              <tr key={person.id} className="border-t border-line/10">
                <td className={`${td} text-cream`}>{person.fullName}</td>
                {days.map((date) => (
                  <td key={date} className={td}>
                    <div className="flex flex-col gap-1">
                      {Object.values(ShiftSlot).map((slot) => {
                        const k = key({ userId: person.id, date, slot });
                        return (
                          <label key={slot} className="flex items-center gap-1.5 text-xs">
                            <input
                              type="checkbox"
                              checked={chosen.has(k)}
                              onChange={() => toggle(k)}
                            />
                            {SLOT_LABELS[slot]}
                          </label>
                        );
                      })}
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </div>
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
