import { zodResolver } from '@hookform/resolvers/zod';
import {
  type AdminCinema,
  CINEMA_LIMITS,
  CinemaErrorCode,
  CinemaStatus,
  type CreateCinemaRequest,
  createCinemaRequestSchema,
  Role,
} from '@ticketify/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Loader2, Plus } from 'lucide-react';
import { Fragment, useState } from 'react';
import { type FieldPath, useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import { useAdminUsers } from '@/features/admin-users/admin-users-api';
import { FormAlert } from '@/features/auth/auth-card';
import { catalogErrorMessage, errorCodeOf, errorFieldsOf } from '@/features/catalog/catalog-errors';
import {
  assignCinemaManager,
  cinemaKeys,
  createCinema,
  removeCinemaManager,
  setCinemaStatus,
  updateCinema,
  useAdminCinema,
  useAdminCinemas,
} from '@/features/cinemas/cinemas-api';
import { cinemaDate } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

const STATUS_LABELS: Record<CinemaStatus, string> = {
  [CinemaStatus.ACTIVE]: 'Đang hoạt động',
  [CinemaStatus.INACTIVE]: 'Tạm ngưng',
};

const blankToNull = (value: string | null) => (value?.trim() ? value : null);
const blankToUndefined = (value: string) => value || undefined;

/**
 * The unlocked CINEMA_MANAGER accounts, for the manager pickers.
 * shortcut: first 20 by the users list order; add a search box when there are more managers.
 */
/** 1440 → "00:00", 1500 → "01:00". */
const minutesToTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** "01:00" → 1500: a time before 06:00 is after midnight; an empty value keeps midnight. */
function timeToClosingMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  if (h === undefined || m === undefined || Number.isNaN(h) || Number.isNaN(m)) {
    return CINEMA_LIMITS.closingMinutesDefault;
  }
  const minutes = h * 60 + m;
  return minutes < 6 * 60 ? minutes + 24 * 60 : Math.max(minutes, CINEMA_LIMITS.closingMinutesMin);
}

function useManagerOptions() {
  const users = useAdminUsers({ role: Role.CINEMA_MANAGER });
  return { ...users, options: (users.data?.items ?? []).filter((user) => !user.lockedAt) };
}

/** Create a cinema (`cinema` absent) or edit one's contact details (the code never changes). */
function CinemaForm({ cinema, onDone }: { cinema?: AdminCinema; onDone: () => void }) {
  const queryClient = useQueryClient();
  const managers = useManagerOptions();
  const [formError, setFormError] = useState<string | null>(null);
  // As the time input shows it; before 06:00 means after midnight (the bulk schedule warns past it).
  const [closing, setClosing] = useState(
    minutesToTime(cinema?.closingMinutes ?? CINEMA_LIMITS.closingMinutesDefault),
  );
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(createCinemaRequestSchema),
    defaultValues: {
      code: cinema?.code ?? '',
      name: cinema?.name ?? '',
      address: cinema?.address ?? '',
      city: cinema?.city ?? 'TP. Hồ Chí Minh',
      phone: cinema?.phone ?? null,
      email: cinema?.email ?? null,
    },
  });

  const onSubmit = async ({ code, managerId, ...rest }: CreateCinemaRequest) => {
    setFormError(null);
    const details = { ...rest, closingMinutes: timeToClosingMinutes(closing) };
    try {
      if (cinema) await updateCinema(cinema.id, details);
      else await createCinema({ code, managerId, ...details });
      await queryClient.invalidateQueries({ queryKey: cinemaKeys.all });
      onDone();
    } catch (error) {
      if (errorCodeOf(error) === CinemaErrorCode.CINEMA_CODE_TAKEN) {
        setError('code', { message: catalogErrorMessage(error) });
        return;
      }
      if (errorCodeOf(error) === CinemaErrorCode.NOT_A_CINEMA_MANAGER) {
        setError('managerId', { message: catalogErrorMessage(error) });
        return;
      }
      const fields = errorFieldsOf(error).filter((field): field is FieldPath<CreateCinemaRequest> =>
        ['code', 'name', 'address', 'city', 'phone', 'email'].includes(field),
      );
      for (const field of fields) setError(field, { message: 'Giá trị không hợp lệ' });
      setFormError(catalogErrorMessage(error));
    }
  };

  return (
    <form
      noValidate
      aria-label={cinema ? `Sửa ${cinema.name}` : 'Thêm rạp'}
      onSubmit={(e) => void handleSubmit(onSubmit)(e)}
      className="mb-6 max-w-3xl space-y-5 rounded-2xl border border-line/10 bg-surface p-6"
    >
      <h2 className="text-lg font-semibold text-cream">
        {cinema ? `Sửa ${cinema.name}` : 'Thêm rạp'}
      </h2>
      <FormAlert message={formError} />
      <div className="grid gap-5 sm:grid-cols-[10rem_1fr]">
        <FormField
          label="Mã rạp"
          error={errors.code}
          hint={cinema ? 'Không đổi được.' : 'A–Z, 0–9, “-”; 2–20 ký tự.'}
        >
          <Input
            placeholder="THUDUC"
            readOnly={Boolean(cinema)}
            maxLength={20}
            className="uppercase"
            {...register('code')}
          />
        </FormField>
        <FormField label="Tên rạp" error={errors.name}>
          <Input
            placeholder="Ticketify Thủ Đức"
            maxLength={CINEMA_LIMITS.nameMax}
            {...register('name')}
          />
        </FormField>
      </div>
      <FormField label="Địa chỉ" error={errors.address}>
        <Input maxLength={CINEMA_LIMITS.addressMax} {...register('address')} />
      </FormField>
      <FormField label="Thành phố" error={errors.city}>
        <Input maxLength={CINEMA_LIMITS.cityMax} {...register('city')} />
      </FormField>
      <div className="grid gap-5 sm:grid-cols-2">
        <FormField label="Số điện thoại" error={errors.phone} hint="Không bắt buộc.">
          <Input inputMode="tel" {...register('phone', { setValueAs: blankToNull })} />
        </FormField>
        <FormField label="Email" error={errors.email} hint="Không bắt buộc.">
          <Input
            type="email"
            maxLength={CINEMA_LIMITS.emailMax}
            {...register('email', { setValueAs: blankToNull })}
          />
        </FormField>
        <FormField
          label="Giờ đóng cửa"
          hint="Từ 10:00 đến 06:00 sáng hôm sau. Tạo suất hàng loạt cảnh báo phim kết thúc sau giờ này."
        >
          <Input type="time" value={closing} onChange={(e) => setClosing(e.target.value)} />
        </FormField>
      </div>
      {!cinema && (
        <FormField
          label="Quản lý rạp"
          error={errors.managerId}
          hint="Có người quản lý thì rạp mở hoạt động ngay; chưa có thì rạp ở trạng thái tạm ngưng."
        >
          <Select
            disabled={managers.isPending}
            {...register('managerId', { setValueAs: blankToUndefined })}
          >
            <option value="">— Chưa giao —</option>
            {managers.options.map((user) => (
              <option key={user.id} value={user.id}>
                {user.fullName} ({user.email})
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <div className="flex gap-2">
        <Button
          type="submit"
          disabled={isSubmitting}
          className="h-11 rounded-xl px-5 font-semibold"
        >
          {isSubmitting && <Loader2 className="animate-spin" aria-hidden />}
          {cinema ? 'Lưu' : 'Tạo rạp'}
        </Button>
        <Button type="button" variant="outline" className="h-11 rounded-xl px-5" onClick={onDone}>
          Hủy
        </Button>
      </div>
    </form>
  );
}

/** Assign or replace the manager; past managers below, newest first. */
function ManagerPanel({ cinema }: { cinema: AdminCinema }) {
  const queryClient = useQueryClient();
  const managers = useManagerOptions();
  const detail = useAdminCinema(cinema.id);
  const [userId, setUserId] = useState('');
  const refresh = () => queryClient.invalidateQueries({ queryKey: cinemaKeys.all });
  const assign = useMutation({
    mutationFn: () => assignCinemaManager(cinema.id, userId),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: () => removeCinemaManager(cinema.id),
    onSuccess: refresh,
  });
  const error = assign.error ?? remove.error;
  const choices = managers.options.filter((user) => user.id !== cinema.manager?.userId);

  return (
    <div className="space-y-4 py-2">
      <FormAlert message={error ? catalogErrorMessage(error) : null} />
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (userId) assign.mutate();
        }}
      >
        <label className="min-w-64 flex-1 space-y-1.5 text-sm">
          <span className="block font-medium text-cream">
            {cinema.manager ? 'Thay người quản lý' : 'Giao người quản lý'}
          </span>
          <Select value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">{managers.isPending ? 'Đang tải…' : '— Chọn Quản lý rạp —'}</option>
            {choices.map((user) => (
              <option key={user.id} value={user.id}>
                {user.fullName} ({user.email})
              </option>
            ))}
          </Select>
        </label>
        <Button type="submit" disabled={!userId || assign.isPending} className="h-11 rounded-xl">
          {assign.isPending && <Loader2 className="animate-spin" aria-hidden />}
          {cinema.manager ? 'Thay' : 'Giao'}
        </Button>
        {cinema.manager && cinema.status === CinemaStatus.INACTIVE && (
          <Button
            type="button"
            variant="outline"
            disabled={remove.isPending}
            className="h-11 rounded-xl"
            onClick={() => remove.mutate()}
          >
            Gỡ quản lý
          </Button>
        )}
      </form>
      {!managers.isPending && managers.options.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Chưa có tài khoản Quản lý rạp nào. Đổi vai trò một người dùng ở trang{' '}
          <Link to="/admin/users" className="font-semibold text-brand hover:underline">
            Người dùng
          </Link>{' '}
          trước.
        </p>
      )}
      <div>
        <h3 className="mb-1 text-sm font-medium text-cream">Lịch sử quản lý</h3>
        {detail.isPending ? (
          <div
            role="status"
            aria-label="Đang tải"
            className="h-6 animate-pulse rounded bg-line/5"
          />
        ) : detail.error ? (
          <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
        ) : detail.data.managerHistory.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa từng có người quản lý.</p>
        ) : (
          <ul className="space-y-1 text-sm text-muted-foreground">
            {detail.data.managerHistory.map((m) => (
              <li key={`${m.userId}-${m.assignedAt}`}>
                <span className="text-cream">{m.fullName}</span> ({m.email}) · từ{' '}
                {cinemaDate(m.assignedAt)}
                {m.unassignedAt ? ` đến ${cinemaDate(m.unassignedAt)}` : ' · đang quản lý'}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function CinemaRow({ cinema, onEdit }: { cinema: AdminCinema; onEdit: () => void }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const next = cinema.status === CinemaStatus.ACTIVE ? CinemaStatus.INACTIVE : CinemaStatus.ACTIVE;
  const status = useMutation({
    mutationFn: () => setCinemaStatus(cinema.id, next),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: cinemaKeys.all }),
  });
  const panelId = `cinema-${cinema.id}`;

  return (
    <Fragment>
      <tr className="align-top">
        <td className="px-4 py-3 font-mono text-cream">{cinema.code}</td>
        <td className="px-4 py-3">
          <span className="block font-medium text-cream">{cinema.name}</span>
          <span className="block text-xs text-muted-foreground">{cinema.address}</span>
          {(cinema.phone ?? cinema.email) && (
            <span className="block text-xs text-muted-foreground">
              {[cinema.phone, cinema.email].filter(Boolean).join(' · ')}
            </span>
          )}
        </td>
        <td className="px-4 py-3">
          {cinema.manager ? (
            <>
              <span className="block text-cream">{cinema.manager.fullName}</span>
              <span className="block text-xs break-all text-muted-foreground">
                {cinema.manager.email}
              </span>
            </>
          ) : (
            <span className="text-destructive">Chưa có</span>
          )}
        </td>
        <td className="px-4 py-3 tabular-nums">{cinema.roomCount}</td>
        <td className="px-4 py-3">
          <span
            className={cn(
              'inline-block rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap',
              cinema.status === CinemaStatus.ACTIVE
                ? 'bg-brand/15 text-brand'
                : 'bg-line/10 text-muted-foreground',
            )}
          >
            {STATUS_LABELS[cinema.status]}
          </span>
          {status.error && (
            <p role="alert" className="mt-1 max-w-56 text-xs text-destructive">
              {catalogErrorMessage(status.error)}
            </p>
          )}
        </td>
        <td className="px-4 py-3">
          <div className="flex flex-wrap justify-end gap-1">
            <Button size="sm" variant="ghost" className="rounded-lg" onClick={onEdit}>
              Sửa
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="rounded-lg"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen(!open)}
            >
              Quản lý
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="rounded-lg"
              disabled={status.isPending}
              onClick={() => status.mutate()}
            >
              {next === CinemaStatus.ACTIVE ? 'Mở hoạt động' : 'Tạm ngưng'}
            </Button>
            <Button asChild size="sm" variant="ghost" className="rounded-lg">
              <Link to={`/manager/cinemas/${cinema.id}`}>
                Trang rạp
                <ExternalLink aria-hidden />
              </Link>
            </Button>
          </div>
        </td>
      </tr>
      {open && (
        <tr id={panelId}>
          <td colSpan={6} className="bg-line/[0.03] px-4 pb-4">
            <ManagerPanel cinema={cinema} />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

/** `/admin/cinemas`: every cinema, its manager and status (docs/product/multi-cinema.md). */
export function AdminCinemasPage() {
  const { data, isPending, error, refetch } = useAdminCinemas();
  // `null`: no form; 'new': create; otherwise the cinema being edited.
  const [editing, setEditing] = useState<AdminCinema | 'new' | null>(null);

  return (
    <AdminShell
      title="Rạp"
      description="Mỗi rạp đang hoạt động luôn có đúng một người quản lý. Rạp tạm ngưng không hiện với khách và không nhận đặt vé mới."
      actions={
        <Button className="h-10 rounded-xl px-4 font-semibold" onClick={() => setEditing('new')}>
          <Plus aria-hidden />
          Thêm rạp
        </Button>
      }
    >
      {editing && (
        <CinemaForm
          key={editing === 'new' ? 'new' : editing.id}
          cinema={editing === 'new' ? undefined : editing}
          onDone={() => setEditing(null)}
        />
      )}
      {isPending ? (
        <div
          role="status"
          aria-label="Đang tải"
          className="h-48 animate-pulse rounded-2xl bg-line/5"
        />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.length === 0 ? (
        <EmptyState title="Chưa có rạp nào" />
      ) : (
        <TableScroll label="Danh sách rạp">
          <table className="w-full min-w-[900px] text-left text-sm">
            <caption className="sr-only">Danh sách rạp</caption>
            <thead className="border-b border-line/10 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-3">
                  Mã
                </th>
                <th scope="col" className="px-4 py-3">
                  Rạp
                </th>
                <th scope="col" className="px-4 py-3">
                  Quản lý
                </th>
                <th scope="col" className="px-4 py-3">
                  Phòng
                </th>
                <th scope="col" className="px-4 py-3">
                  Trạng thái
                </th>
                <th scope="col" className="px-4 py-3">
                  <span className="sr-only">Thao tác</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/5">
              {data.map((cinema) => (
                <CinemaRow key={cinema.id} cinema={cinema} onEdit={() => setEditing(cinema)} />
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </AdminShell>
  );
}
