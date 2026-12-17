import {
  type AdminCinema,
  AdminUserErrorCode,
  type AdminUser,
  AdminUserStatus,
  AdminUserType,
  AuthErrorCode,
  CinemaErrorCode,
  CinemaOpsErrorCode,
  createEmployeeRequestSchema,
  MANAGEABLE_STAFF_ROLES,
  type ManageableStaffRole,
  MemberTier,
  Role,
  SCOPED_ROLES,
} from '@ticketify/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { cn } from 'cn';
import { ChevronDown, Lock, LockOpen, Plus, TriangleAlert } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { AdminShell } from '@/components/admin/admin-shell';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import { toast } from '@/components/ui/toast-store';
import {
  adminUserKeys,
  lockUser,
  setUserCinema,
  setUserRole,
  unlockUser,
  useAdminUsers,
} from '@/features/admin-users/admin-users-api';
import { ROLE_LABELS } from '@/features/admin-users/role-labels';
import { useAuthStore } from '@/features/auth/auth-store';
import { FormAlert } from '@/features/auth/auth-card';
import { assignCinemaManager, cinemaKeys, useAdminCinemas } from '@/features/cinemas/cinemas-api';
import { createEmployee } from '@/features/cinema-ops/ops-api';
import { apiErrorOf } from '@/lib/api-error';

const ERRORS: Record<string, string> = {
  [AdminUserErrorCode.CANNOT_CHANGE_SELF]: 'Không thể tự khóa hoặc tự đổi vai trò của mình.',
  [AdminUserErrorCode.LAST_ADMIN]: 'Không thể bỏ quản trị viên cuối cùng.',
  [AdminUserErrorCode.NOT_SCOPED_ROLE]: 'Vai trò này không gắn với một rạp hay phòng.',
  [AdminUserErrorCode.USER_OUT_OF_SCOPE]: 'Tài khoản này ngoài rạp bạn quản lý.',
  [AdminUserErrorCode.STAFF_HAS_CINEMA]: 'Nhân viên đã thuộc một rạp khác.',
  [CinemaErrorCode.USER_MANAGES_CINEMA]:
    'Người này đang quản lý rạp. Hãy giao rạp cho người khác (trang Rạp) trước khi đổi vai trò.',
  [CinemaErrorCode.NOT_A_CINEMA_MANAGER]: 'Chỉ tài khoản quản lý rạp chưa bị khóa mới nhận rạp.',
  [AuthErrorCode.EMAIL_TAKEN]: 'Email này đã có tài khoản.',
};
const messageOf = (error: unknown) => {
  const apiError = apiErrorOf(error);
  // Its message names the counter the employee still has open (UC-M10).
  if (apiError?.code === CinemaOpsErrorCode.STAFF_TILL_OPEN) return apiError.message;
  return ERRORS[apiError?.code ?? ''] ?? 'Không lưu được. Vui lòng thử lại.';
};

const TIER_LABELS: Record<MemberTier, string> = {
  [MemberTier.MEMBER]: 'Thành viên',
  [MemberTier.VIP]: 'VIP',
  [MemberTier.VVIP]: 'VVIP',
};

/** Roles an admin can give on the staff tab; USER is never offered there. */
const STAFF_ROLE_OPTIONS = [
  Role.CINEMA_MANAGER,
  Role.POS_STAFF,
  Role.TICKET_CHECKER,
  Role.ADMIN,
] as const;
const ROLE_FILTERS = [Role.CINEMA_MANAGER, Role.POS_STAFF, Role.TICKET_CHECKER] as const;

// Big enough for every employee of a chain this size; the tree needs them on one page.
// shortcut: one page of 100 staff, upgrade to per-cinema requests past that.
const STAFF_PAGE_SIZE = 100;

const useRefresh = () => {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: adminUserKeys.all });
};

function ErrorLine({ error }: { error: unknown }) {
  return error ? (
    <p role="alert" className="mt-1 text-sm text-destructive">
      {messageOf(error)}
    </p>
  ) : null;
}

function Person({ user, children }: { user: AdminUser; children?: ReactNode }) {
  return (
    <>
      <p className="font-medium text-cream">{user.fullName}</p>
      <p className="text-xs text-muted-foreground">
        {user.email}
        {user.phone && ` · ${user.phone}`}
      </p>
      {children}
    </>
  );
}

/** Lock with a reason, or unlock; both audited by the API. */
function LockControl({ user, isSelf }: { user: AdminUser; isSelf: boolean }) {
  const refresh = useRefresh();
  const [reason, setReason] = useState('');
  const [open, setOpen] = useState(false);
  const lock = useMutation({
    mutationFn: () => lockUser(user.id, reason),
    onSuccess: async () => {
      setOpen(false);
      setReason('');
      await refresh();
    },
  });
  const unlock = useMutation({ mutationFn: () => unlockUser(user.id), onSuccess: refresh });
  if (user.lockedAt) {
    return (
      <div className="space-y-1">
        <Button
          size="sm"
          variant="outline"
          className="rounded-lg"
          disabled={unlock.isPending}
          onClick={() => unlock.mutate()}
        >
          <LockOpen aria-hidden />
          Mở khóa
        </Button>
        <ErrorLine error={unlock.error} />
      </div>
    );
  }
  if (!open) {
    return (
      <Button
        size="sm"
        variant="ghost"
        className="rounded-lg"
        disabled={isSelf}
        onClick={() => setOpen(true)}
      >
        <Lock aria-hidden />
        Khóa
      </Button>
    );
  }
  return (
    <form
      className="space-y-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (reason.trim()) lock.mutate();
      }}
    >
      <div className="flex gap-1">
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Lý do khóa"
          aria-label={`Lý do khóa ${user.fullName}`}
          className="h-9 w-36"
          autoFocus
        />
        <Button
          size="sm"
          variant="destructive"
          className="rounded-lg"
          disabled={!reason.trim() || lock.isPending}
        >
          Khóa
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="rounded-lg"
          onClick={() => setOpen(false)}
        >
          Hủy
        </Button>
      </div>
      <ErrorLine error={lock.error} />
    </form>
  );
}

function StatusBadge({ user }: { user: AdminUser }) {
  return user.lockedAt ? (
    <span className="text-sm font-medium text-destructive" title={user.lockedReason ?? undefined}>
      Đã khóa{user.lockedReason && `: ${user.lockedReason}`}
    </span>
  ) : (
    <span className="text-sm text-muted-foreground">Đang hoạt động</span>
  );
}

/**
 * Read-only: the cinema's manager picks a ticket checker's rooms (owner, 12/12); a manager and a
 * counter seller (S14) work at the whole cinema.
 */
function Scope({ user, cinemaId }: { user: AdminUser; cinemaId: string | null }) {
  const rooms = user.rooms.map((room) => room.name).join(', ');
  const text =
    user.role === Role.ADMIN
      ? 'Toàn hệ thống'
      : user.role === Role.CINEMA_MANAGER || user.role === Role.POS_STAFF
        ? cinemaId
          ? 'Toàn bộ rạp'
          : '—'
        : !SCOPED_ROLES.includes(user.role)
          ? 'Mọi phòng (tài khoản cũ)'
          : rooms || (cinemaId ? 'Toàn bộ rạp' : '—');
  return <span className={cinemaId && rooms ? 'text-cream' : 'text-muted-foreground'}>{text}</span>;
}

/** The "Chưa gắn rạp" block: give an employee their cinema, or a manager a cinema nobody runs. */
function AssignCinema({ user, cinemas }: { user: AdminUser; cinemas: AdminCinema[] }) {
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  const manager = user.role === Role.CINEMA_MANAGER;
  const assign = useMutation({
    mutationFn: async (cinemaId: string) => {
      if (manager) await assignCinemaManager(cinemaId, user.id);
      else await setUserCinema(user.id, cinemaId);
    },
    onSuccess: async () => {
      await Promise.all([refresh(), queryClient.invalidateQueries({ queryKey: cinemaKeys.all })]);
    },
  });
  if (!manager && !SCOPED_ROLES.includes(user.role)) {
    return <span className="text-xs text-muted-foreground">Đổi sang vai trò theo rạp trước</span>;
  }
  // A manager only takes a cinema nobody runs: replacing someone stays on the Rạp page.
  const options = manager ? cinemas.filter((cinema) => cinema.manager === null) : cinemas;
  return (
    <div>
      <Select
        value=""
        disabled={assign.isPending || options.length === 0}
        aria-label={`Gán rạp cho ${user.fullName}`}
        className="h-9 w-44 text-sm"
        onChange={(e) => e.target.value && assign.mutate(e.target.value)}
      >
        <option value="">{options.length === 0 ? 'Không còn rạp trống' : 'Gán rạp…'}</option>
        {options.map((cinema) => (
          <option key={cinema.id} value={cinema.id}>
            {cinema.name}
          </option>
        ))}
      </Select>
      <ErrorLine error={assign.error} />
    </div>
  );
}

function StaffRow({
  user,
  cinemaId,
  isSelf,
  lead,
  indent,
  assign,
}: {
  user: AdminUser;
  cinemaId: string | null;
  isSelf: boolean;
  lead?: boolean;
  indent?: boolean;
  assign?: ReactNode;
}) {
  const refresh = useRefresh();
  const role = useMutation({
    mutationFn: (next: Role) => setUserRole(user.id, next),
    onSuccess: refresh,
  });
  const options: readonly Role[] = STAFF_ROLE_OPTIONS.includes(user.role as never)
    ? STAFF_ROLE_OPTIONS
    : [user.role, ...STAFF_ROLE_OPTIONS];
  return (
    <tr className={cn('align-top', lead && 'bg-brand/5')}>
      <td className={cn('px-4 py-3', indent && 'pl-10')}>
        <div className={cn(indent && 'border-l-2 border-line/15 pl-3')}>
          <Person user={user}>
            {lead && (
              <span className="mt-1 inline-flex rounded-md bg-brand/15 px-2 py-0.5 text-xs font-medium text-brand">
                Quản lý rạp
              </span>
            )}
          </Person>
          <ErrorLine error={role.error} />
        </div>
      </td>
      <td className="px-4 py-3">
        <Select
          value={user.role}
          disabled={isSelf || role.isPending}
          aria-label={`Vai trò của ${user.fullName}`}
          className="h-9 w-44 text-sm"
          onChange={(e) => role.mutate(e.target.value as Role)}
        >
          {options.map((value) => (
            <option key={value} value={value}>
              {ROLE_LABELS[value]}
            </option>
          ))}
        </Select>
      </td>
      <td className="px-4 py-3 text-sm">
        <Scope user={user} cinemaId={cinemaId} />
      </td>
      {assign !== undefined && <td className="px-4 py-3">{assign}</td>}
      <td className="px-4 py-3">
        <StatusBadge user={user} />
        <div className="mt-1">
          <LockControl key={user.lockedAt ?? ''} user={user} isSelf={isSelf} />
        </div>
      </td>
    </tr>
  );
}

function StaffTable({
  label,
  assign,
  children,
}: {
  label: string;
  assign?: boolean;
  children: ReactNode;
}) {
  const th = 'px-4 py-2 font-medium';
  return (
    <TableScroll label={label}>
      {/* Fixed widths: every block's columns line up with the others. */}
      <table className="w-full min-w-[960px] table-fixed text-left text-sm">
        <caption className="sr-only">{label}</caption>
        <thead className="border-b border-line/10 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className={th}>
              Nhân sự
            </th>
            <th scope="col" className={cn(th, 'w-52')}>
              Vai trò
            </th>
            <th scope="col" className={cn(th, 'w-60')}>
              Phòng phụ trách
            </th>
            {assign && (
              <th scope="col" className={cn(th, 'w-52')}>
                Rạp
              </th>
            )}
            <th scope="col" className={cn(th, 'w-56')}>
              Tài khoản
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/5">{children}</tbody>
      </table>
    </TableScroll>
  );
}

function Block({
  title,
  meta,
  action,
  tone,
  children,
}: {
  title: ReactNode;
  meta: string;
  action?: ReactNode;
  tone?: 'warning';
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section
      className={cn(
        'rounded-2xl border bg-surface shadow-card',
        tone === 'warning' ? 'border-amber-400/50' : 'border-line/10',
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex items-center gap-2 text-left"
        >
          <ChevronDown
            className={cn(
              'size-4 text-muted-foreground transition-transform',
              !open && '-rotate-90',
            )}
            aria-hidden
          />
          <span className="text-base font-semibold text-cream">{title}</span>
          <span className="text-sm text-muted-foreground">· {meta}</span>
        </button>
        {action}
      </header>
      {open && <div className="border-t border-line/10">{children}</div>}
    </section>
  );
}

function StaffTab({
  selfId,
  onCreate,
}: {
  selfId: string | undefined;
  onCreate: (cinemaId: string) => void;
}) {
  const [q, setQ] = useState('');
  const [cinemaId, setCinemaId] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const cinemas = useAdminCinemas();
  const { data, isPending, error, refetch } = useAdminUsers({
    type: AdminUserType.STAFF,
    q,
    cinemaId: cinemaId || undefined,
    role: role || undefined,
    pageSize: STAFF_PAGE_SIZE,
  });
  const filtered = Boolean(q || cinemaId || role);
  const users = data?.items ?? [];
  const unassigned = users.filter((u) => u.role !== Role.ADMIN && u.cinemas.length === 0);
  const admins = users.filter((u) => u.role === Role.ADMIN);
  const shown = (cinemas.data ?? []).filter((cinema) => !cinemaId || cinema.id === cinemaId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Tìm tên, email, số điện thoại"
          aria-label="Tìm nhân sự"
          className="h-10 w-72"
        />
        <Select
          value={cinemaId}
          aria-label="Lọc theo cụm rạp"
          className="h-10 w-56"
          onChange={(e) => setCinemaId(e.target.value)}
        >
          <option value="">Tất cả cụm rạp</option>
          {cinemas.data?.map((cinema) => (
            <option key={cinema.id} value={cinema.id}>
              {cinema.name}
            </option>
          ))}
        </Select>
        <Select
          value={role}
          aria-label="Lọc theo vai trò"
          className="h-10 w-48"
          onChange={(e) => setRole(e.target.value as Role | '')}
        >
          <option value="">Tất cả vai trò</option>
          {ROLE_FILTERS.map((value) => (
            <option key={value} value={value}>
              {ROLE_LABELS[value]}
            </option>
          ))}
        </Select>
      </div>

      {isPending || cinemas.isPending ? (
        <div
          role="status"
          aria-label="Đang tải"
          className="h-48 animate-pulse rounded-2xl bg-line/5"
        />
      ) : !data || !cinemas.data ? (
        <ErrorState error={error ?? cinemas.error} onRetry={() => void refetch()} />
      ) : users.length === 0 && filtered ? (
        <EmptyState title="Không có nhân sự phù hợp" />
      ) : (
        <>
          {data.total > users.length && (
            <p role="status" className="text-sm text-muted-foreground">
              Đang hiện {users.length}/{data.total} tài khoản. Hãy lọc theo rạp hoặc tìm theo tên.
            </p>
          )}
          {unassigned.length > 0 && (
            <Block
              tone="warning"
              title={
                <span className="flex items-center gap-2">
                  <TriangleAlert className="size-4 text-amber-500" aria-hidden />
                  Chưa gắn rạp
                </span>
              }
              meta={`${unassigned.length} tài khoản cần gán rạp`}
            >
              <StaffTable label="Nhân sự chưa gắn rạp" assign>
                {unassigned.map((user) => (
                  <StaffRow
                    key={user.id}
                    user={user}
                    cinemaId={null}
                    isSelf={user.id === selfId}
                    assign={<AssignCinema user={user} cinemas={cinemas.data} />}
                  />
                ))}
              </StaffTable>
            </Block>
          )}
          {shown.map((cinema) => {
            const members = users.filter((u) => u.cinemas.some((c) => c.id === cinema.id));
            if (filtered && members.length === 0) return null;
            const managers = members.filter((u) => u.role === Role.CINEMA_MANAGER);
            const staff = members.filter((u) => u.role !== Role.CINEMA_MANAGER);
            return (
              <Block
                key={cinema.id}
                title={cinema.name}
                meta={`${members.length} nhân sự`}
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-lg"
                    onClick={() => onCreate(cinema.id)}
                  >
                    <Plus aria-hidden />
                    Thêm nhân viên
                  </Button>
                }
              >
                {members.length === 0 ? (
                  <p className="px-5 py-4 text-sm text-muted-foreground">
                    Rạp chưa có quản lý hay nhân viên.
                  </p>
                ) : (
                  <StaffTable label={`Nhân sự ${cinema.name}`}>
                    {managers.map((user) => (
                      <StaffRow
                        key={user.id}
                        user={user}
                        cinemaId={cinema.id}
                        isSelf={user.id === selfId}
                        lead
                      />
                    ))}
                    {staff.map((user) => (
                      <StaffRow
                        key={user.id}
                        user={user}
                        cinemaId={cinema.id}
                        isSelf={user.id === selfId}
                        indent={managers.length > 0}
                      />
                    ))}
                  </StaffTable>
                )}
              </Block>
            );
          })}
          {admins.length > 0 && !cinemaId && (
            <Block title="Quản trị hệ thống" meta={`${admins.length} tài khoản`}>
              <StaffTable label="Quản trị viên">
                {admins.map((user) => (
                  <StaffRow key={user.id} user={user} cinemaId={null} isSelf={user.id === selfId} />
                ))}
              </StaffTable>
            </Block>
          )}
        </>
      )}
    </div>
  );
}

function CustomersTab() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<AdminUserStatus | ''>('');
  const [page, setPage] = useState(1);
  const { data, isPending, error, refetch } = useAdminUsers({
    type: AdminUserType.CUSTOMER,
    q,
    status: status || undefined,
    page,
  });
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const th = 'px-4 py-3 font-medium';
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
          placeholder="Tìm tên, email, số điện thoại"
          aria-label="Tìm khách hàng"
          className="h-10 w-72"
        />
        <Select
          value={status}
          aria-label="Lọc theo trạng thái"
          className="h-10 w-48"
          onChange={(e) => {
            setStatus(e.target.value as AdminUserStatus | '');
            setPage(1);
          }}
        >
          <option value="">Tất cả trạng thái</option>
          <option value={AdminUserStatus.ACTIVE}>Đang hoạt động</option>
          <option value={AdminUserStatus.LOCKED}>Đã khóa</option>
        </Select>
      </div>
      {isPending ? (
        <div
          role="status"
          aria-label="Đang tải"
          className="h-48 animate-pulse rounded-2xl bg-line/5"
        />
      ) : !data ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState title="Không có khách hàng phù hợp" />
      ) : (
        <>
          <TableScroll label="Danh sách khách hàng">
            <table className="w-full min-w-[820px] text-left text-sm">
              <caption className="sr-only">Danh sách khách hàng</caption>
              <thead className="border-b border-line/10 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className={th}>
                    Khách hàng
                  </th>
                  <th scope="col" className={th}>
                    Hạng thành viên
                  </th>
                  <th scope="col" className={cn(th, 'text-right')}>
                    Điểm tích lũy
                  </th>
                  <th scope="col" className={cn(th, 'text-right')}>
                    Số vé đã đặt
                  </th>
                  <th scope="col" className={th}>
                    Trạng thái
                  </th>
                  <th scope="col" className={th}>
                    <span className="sr-only">Thao tác</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/5">
                {data.items.map((user) => (
                  <tr key={user.id} className="align-top">
                    <td className="px-4 py-3">
                      <Person user={user} />
                    </td>
                    <td className="px-4 py-3 text-cream">{TIER_LABELS[user.tier]}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {user.pointsBalance.toLocaleString('vi-VN')}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {user.ticketCount.toLocaleString('vi-VN')}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge user={user} />
                    </td>
                    <td className="px-4 py-3">
                      <LockControl key={user.lockedAt ?? ''} user={user} isSelf={false} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Trước
            </Button>
            Trang {page}/{pages} · {data.total} khách hàng
            <Button
              size="sm"
              variant="outline"
              disabled={page >= pages}
              onClick={() => setPage(page + 1)}
            >
              Sau
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/** A POS_STAFF or TICKET_CHECKER account, created straight into a cinema (audited by the API). */
function NewStaffDialog({ cinemaId, onClose }: { cinemaId: string | null; onClose: () => void }) {
  const cinemas = useAdminCinemas();
  const refresh = useRefresh();
  const empty = {
    cinemaId: cinemaId ?? '',
    fullName: '',
    email: '',
    phone: '',
    role: MANAGEABLE_STAFF_ROLES[0] as ManageableStaffRole,
    password: '',
  };
  const [draft, setDraft] = useState(empty);
  const [problem, setProblem] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: ({
      cinema,
      body,
    }: {
      cinema: string;
      body: Parameters<typeof createEmployee>[1];
    }) => createEmployee(cinema, body),
    onSuccess: async () => {
      await refresh();
      toast({ tone: 'success', title: 'Đã tạo tài khoản nhân viên' });
      onClose();
    },
    onError: (error) => setProblem(messageOf(error)),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.cinemaId) return setProblem('Hãy chọn cụm rạp');
    const { cinemaId: cinema, ...rest } = draft;
    const parsed = createEmployeeRequestSchema.safeParse({
      ...rest,
      phone: rest.phone || undefined,
    });
    if (!parsed.success)
      return setProblem(parsed.error.issues[0]?.message ?? 'Thông tin chưa hợp lệ');
    setProblem(null);
    create.mutate({ cinema, body: parsed.data });
  };
  const field = (
    key: 'fullName' | 'email' | 'phone' | 'password',
    label: string,
    type = 'text',
  ) => (
    <label className="block space-y-1 text-sm">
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
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="max-w-lg">
        <AlertDialogTitle>Tạo tài khoản nhân viên</AlertDialogTitle>
        <AlertDialogDescription>
          Nhân viên quầy hoặc soát vé, thuộc một cụm rạp. Quản lý rạp được giao ở trang Rạp.
        </AlertDialogDescription>
        <form onSubmit={submit} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-sm">
              <span className="block text-muted-foreground">Cụm rạp</span>
              <Select
                value={draft.cinemaId}
                onChange={(e) => setDraft({ ...draft, cinemaId: e.target.value })}
              >
                <option value="">Chọn rạp…</option>
                {cinemas.data?.map((cinema) => (
                  <option key={cinema.id} value={cinema.id}>
                    {cinema.name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block space-y-1 text-sm">
              <span className="block text-muted-foreground">Vai trò</span>
              <Select
                value={draft.role}
                onChange={(e) =>
                  setDraft({ ...draft, role: e.target.value as ManageableStaffRole })
                }
              >
                {MANAGEABLE_STAFF_ROLES.map((value) => (
                  <option key={value} value={value}>
                    {ROLE_LABELS[value]}
                  </option>
                ))}
              </Select>
            </label>
            {field('fullName', 'Họ tên')}
            {field('phone', 'Điện thoại')}
            {field('email', 'Email', 'email')}
            {field('password', 'Mật khẩu ban đầu', 'password')}
          </div>
          <FormAlert message={problem} />
          <div className="flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button type="button" variant="ghost">
                Hủy
              </Button>
            </AlertDialogCancel>
            <Button type="submit" disabled={create.isPending}>
              Tạo tài khoản
            </Button>
          </div>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const TABS = [
  { id: AdminUserType.STAFF, label: 'Nhân sự & Phân quyền' },
  { id: AdminUserType.CUSTOMER, label: 'Khách hàng' },
] as const;

/**
 * `/admin/users` (UC-A08): staff grouped by cinema (manager first, employees under them) and
 * customers on their own tab. Every change is audited by the API.
 */
export function AdminUsersPage() {
  const selfId = useAuthStore((state) => state.user?.id);
  const [tab, setTab] = useState<AdminUserType>(AdminUserType.STAFF);
  // undefined: closed; null: open without a cinema chosen.
  const [creating, setCreating] = useState<string | null | undefined>(undefined);
  return (
    <AdminShell
      title="Người dùng"
      description="Nhân sự theo cụm rạp và khách hàng mua vé. Admin gán nhân viên vào rạp; phòng phụ trách do quản lý rạp phân. Mọi thay đổi đều được ghi nhật ký."
      actions={
        <Button onClick={() => setCreating(null)}>
          <Plus aria-hidden />
          Tạo tài khoản nhân viên
        </Button>
      }
    >
      <div
        role="tablist"
        aria-label="Nhóm người dùng"
        className="mb-6 flex gap-6 border-b border-line/10"
      >
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`tab-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls={`panel-${item.id}`}
            onClick={() => setTab(item.id)}
            className={cn(
              '-mb-px border-b-2 pb-3 text-sm font-medium transition-colors',
              tab === item.id
                ? 'border-brand text-cream'
                : 'border-transparent text-muted-foreground hover:text-cream',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === AdminUserType.STAFF ? (
          <StaffTab selfId={selfId} onCreate={setCreating} />
        ) : (
          <CustomersTab />
        )}
      </div>
      {creating !== undefined && (
        <NewStaffDialog cinemaId={creating} onClose={() => setCreating(undefined)} />
      )}
    </AdminShell>
  );
}
