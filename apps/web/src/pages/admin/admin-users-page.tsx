import {
  AdminUserErrorCode,
  type AdminUser,
  CinemaErrorCode,
  Role,
  SCOPED_ROLES,
} from '@ticketify/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Lock, LockOpen } from 'lucide-react';
import { useState } from 'react';
import { AdminShell } from '@/components/admin/admin-shell';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import {
  adminUserKeys,
  lockUser,
  setUserRole,
  setUserRooms,
  unlockUser,
  useAdminUsers,
} from '@/features/admin-users/admin-users-api';
import { useAuthStore } from '@/features/auth/auth-store';
import { ROLE_LABELS } from '@/features/admin-users/role-labels';
import { useRooms } from '@/features/rooms/use-rooms';
import { apiErrorOf } from '@/lib/api-error';

const ERRORS: Record<string, string> = {
  [AdminUserErrorCode.CANNOT_CHANGE_SELF]: 'Không thể tự khóa hoặc tự đổi vai trò của mình.',
  [AdminUserErrorCode.LAST_ADMIN]: 'Không thể bỏ quản trị viên cuối cùng.',
  [AdminUserErrorCode.INVALID_ROOMS]: 'Có phòng không còn tồn tại. Hãy tải lại trang.',
  [AdminUserErrorCode.NOT_SCOPED_ROLE]: 'Vai trò này không có phạm vi phòng.',
  [CinemaErrorCode.USER_MANAGES_CINEMA]:
    'Người này đang quản lý rạp. Hãy giao rạp cho người khác (trang Rạp) trước khi đổi vai trò.',
};
const messageOf = (error: unknown) =>
  ERRORS[apiErrorOf(error)?.code ?? ''] ?? 'Không lưu được. Vui lòng thử lại.';

function RoomsEditor({ user, onDone }: { user: AdminUser; onDone: () => void }) {
  const rooms = useRooms('/admin');
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState(() => new Set(user.rooms.map((room) => room.id)));
  const save = useMutation({
    mutationFn: () => setUserRooms(user.id, [...selected]),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: adminUserKeys.all });
      onDone();
    },
  });
  return (
    <div className="space-y-2">
      <fieldset className="flex flex-wrap gap-3 text-sm">
        <legend className="sr-only">Phòng của {user.fullName}</legend>
        {(rooms.data ?? []).map((room) => (
          <label key={room.id} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={selected.has(room.id)}
              onChange={(e) =>
                setSelected((current) => {
                  const next = new Set(current);
                  if (e.target.checked) next.add(room.id);
                  else next.delete(room.id);
                  return next;
                })
              }
            />
            {room.cinema.name} · {room.name}
          </label>
        ))}
      </fieldset>
      <div className="flex gap-1">
        <Button
          size="sm"
          className="rounded-lg"
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          Lưu phòng
        </Button>
        <Button size="sm" variant="ghost" className="rounded-lg" onClick={onDone}>
          Hủy
        </Button>
      </div>
      {save.error && (
        <p role="alert" className="text-sm text-destructive">
          {messageOf(save.error)}
        </p>
      )}
    </div>
  );
}

function UserRow({ user, isSelf }: { user: AdminUser; isSelf: boolean }) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: adminUserKeys.all });
  const [editingRooms, setEditingRooms] = useState(false);
  const [reason, setReason] = useState('');
  const [locking, setLocking] = useState(false);
  const role = useMutation({
    mutationFn: (next: Role) => setUserRole(user.id, next),
    onSuccess: refresh,
  });
  const lock = useMutation({
    mutationFn: () => lockUser(user.id, reason),
    onSuccess: async () => {
      setLocking(false);
      setReason('');
      await refresh();
    },
  });
  const unlock = useMutation({ mutationFn: () => unlockUser(user.id), onSuccess: refresh });
  const error = role.error ?? lock.error ?? unlock.error;
  const scoped = SCOPED_ROLES.includes(user.role);

  return (
    <tr className="align-top">
      <td className="px-4 py-3">
        <p className="font-medium text-cream">{user.fullName}</p>
        <p className="text-xs text-muted-foreground">{user.email}</p>
        {user.phone && <p className="text-xs text-muted-foreground">{user.phone}</p>}
        {error && (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {messageOf(error)}
          </p>
        )}
      </td>
      <td className="px-4 py-3">
        <Select
          value={user.role}
          disabled={isSelf || role.isPending}
          aria-label={`Vai trò của ${user.fullName}`}
          className="h-9 w-48 text-sm"
          onChange={(e) => role.mutate(e.target.value as Role)}
        >
          {Object.values(Role).map((value) => (
            <option key={value} value={value}>
              {ROLE_LABELS[value]}
            </option>
          ))}
        </Select>
      </td>
      <td className="px-4 py-3 text-sm">
        {!scoped ? (
          <span className="text-muted-foreground">
            {user.role === Role.USER ? '—' : 'Mọi phòng'}
          </span>
        ) : editingRooms ? (
          <RoomsEditor user={user} onDone={() => setEditingRooms(false)} />
        ) : (
          <div className="space-y-1">
            <p className="text-cream">
              {user.rooms.length === 0
                ? 'Chưa có phòng'
                : user.rooms.map((room) => room.name).join(', ')}
            </p>
            <Button
              variant="link"
              size="sm"
              className="h-auto p-0"
              onClick={() => setEditingRooms(true)}
            >
              Chọn phòng
            </Button>
          </div>
        )}
      </td>
      <td className="px-4 py-3 text-sm">
        {user.lockedAt ? (
          <div className="space-y-1">
            <p className="font-medium text-destructive">Đã khóa: {user.lockedReason}</p>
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
          </div>
        ) : locking ? (
          <form
            className="flex gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              if (reason.trim()) lock.mutate();
            }}
          >
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Lý do khóa"
              aria-label={`Lý do khóa ${user.fullName}`}
              className="h-9 w-40"
            />
            <Button
              size="sm"
              variant="destructive"
              className="rounded-lg"
              disabled={!reason.trim() || lock.isPending}
            >
              Khóa
            </Button>
          </form>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            className="rounded-lg"
            disabled={isSelf}
            onClick={() => setLocking(true)}
          >
            <Lock aria-hidden />
            Khóa
          </Button>
        )}
      </td>
    </tr>
  );
}

/** `/admin/users` (UC-A08): roles, room scopes and account locks, every change audited. */
export function AdminUsersPage() {
  const selfId = useAuthStore((state) => state.user?.id);
  const [q, setQ] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [page, setPage] = useState(1);
  const { data, isPending, error, refetch } = useAdminUsers({ q, role: role || undefined, page });
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <AdminShell
      title="Người dùng"
      description="Đổi vai trò, chọn phòng cho nhân viên theo phòng, khóa hoặc mở khóa tài khoản. Mọi thay đổi đều được ghi nhật ký."
    >
      <div className="mb-4 flex flex-wrap gap-2">
        <Input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
          placeholder="Tìm email, tên, số điện thoại"
          aria-label="Tìm người dùng"
          className="h-10 w-72"
        />
        <Select
          value={role}
          aria-label="Lọc theo vai trò"
          className="h-10 w-56"
          onChange={(e) => {
            setRole(e.target.value as Role | '');
            setPage(1);
          }}
        >
          <option value="">Mọi vai trò</option>
          {Object.values(Role).map((value) => (
            <option key={value} value={value}>
              {ROLE_LABELS[value]}
            </option>
          ))}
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
        <EmptyState title="Không có người dùng phù hợp" />
      ) : (
        <>
          <TableScroll label="Danh sách người dùng">
            <table className="w-full min-w-[880px] text-left text-sm">
              <caption className="sr-only">Danh sách người dùng</caption>
              <thead className="border-b border-line/10 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    Người dùng
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Vai trò
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Phòng
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Tài khoản
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/5">
                {data.items.map((user) => (
                  <UserRow
                    key={`${user.id}:${user.role}:${user.lockedAt ?? ''}`}
                    user={user}
                    isSelf={user.id === selfId}
                  />
                ))}
              </tbody>
            </table>
          </TableScroll>
          <div className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Trước
            </Button>
            Trang {page}/{pages} · {data.total} người dùng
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
    </AdminShell>
  );
}
