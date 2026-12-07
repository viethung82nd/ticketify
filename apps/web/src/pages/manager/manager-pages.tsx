import {
  addDays,
  CinemaErrorCode,
  CinemaStatus,
  cinemaReportQuerySchema,
  formatVnd,
  Role,
} from '@ticketify/shared';
import { type FormEvent, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useAuthStore } from '@/features/auth/auth-store';
import { FormAlert } from '@/features/auth/auth-card';
import { catalogErrorMessage, errorCodeOf } from '@/features/catalog/catalog-errors';
import {
  useCinemaReport,
  useManagedCinema,
  useManagedCinemas,
} from '@/features/cinemas/cinemas-api';
import { cinemaToday } from '@/lib/cinema-time';

const vnd = (amount: number) => `${formatVnd(amount)} ₫`;

/** `/manager`: the cinemas the signed-in manager runs; straight into the only one. */
export function ManagerHomePage() {
  const { data, isPending, error, refetch } = useManagedCinemas();
  const isAdmin = useAuthStore((state) => state.user?.role === Role.ADMIN);

  if (data?.length === 1) return <Navigate to={`/manager/cinemas/${data[0]!.id}`} replace />;
  return (
    <AdminShell title="Rạp của tôi" description="Các rạp bạn đang được giao quản lý.">
      {isPending ? (
        <div
          role="status"
          aria-label="Đang tải"
          className="h-32 animate-pulse rounded-2xl bg-line/5"
        />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.length === 0 ? (
        <EmptyState title="Bạn chưa được giao rạp nào">
          {isAdmin ? (
            <Link to="/admin/cinemas" className="font-semibold text-brand hover:underline">
              Mở trang Rạp để chọn một rạp
            </Link>
          ) : (
            <p className="text-sm text-muted-foreground">Liên hệ quản trị viên để được giao rạp.</p>
          )}
        </EmptyState>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((cinema) => (
            <li key={cinema.id}>
              <Link
                to={`/manager/cinemas/${cinema.id}`}
                className="block rounded-2xl border border-line/10 bg-surface p-5 outline-none hover:border-line/25 focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="block font-semibold text-cream">{cinema.name}</span>
                <span className="block text-sm text-muted-foreground">{cinema.address}</span>
                <span className="mt-2 block text-xs text-muted-foreground">
                  {cinema.roomCount} phòng ·{' '}
                  {cinema.status === CinemaStatus.ACTIVE ? 'Đang hoạt động' : 'Tạm ngưng'}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </AdminShell>
  );
}

/** Switch to another of the manager's cinemas, keeping to the same kind of page. */
function CinemaPicker({ current }: { current: string }) {
  const navigate = useNavigate();
  const { data } = useManagedCinemas();
  if (!data || data.length < 2) return null;
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">Rạp</span>
      <Select
        value={current}
        onChange={(e) => void navigate(`/manager/cinemas/${e.target.value}`)}
        className="h-10 w-56"
      >
        {data.map((cinema) => (
          <option key={cinema.id} value={cinema.id}>
            {cinema.name}
          </option>
        ))}
      </Select>
    </label>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-line/10 bg-surface p-5 shadow-card">
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
      <p className="mt-3 text-2xl font-semibold tracking-tight text-cream tabular-nums">{value}</p>
      {hint && <p className="mt-2 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Bookings, revenue, showtimes and occupancy of the showtimes starting in a range of days. */
function CinemaReportPanel({ cinemaId }: { cinemaId: string }) {
  const today = cinemaToday();
  const [range, setRange] = useState({ from: addDays(today, -6), to: today });
  const [draft, setDraft] = useState(range);
  const [formError, setFormError] = useState<string | null>(null);
  const { data, error, isPending, isFetching, refetch } = useCinemaReport(cinemaId, range);

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const parsed = cinemaReportQuerySchema.safeParse(draft);
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Khoảng ngày không hợp lệ');
      return;
    }
    setFormError(null);
    setRange(draft);
  };

  return (
    <section aria-labelledby="bao-cao" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 id="bao-cao" className="text-xl font-semibold text-cream">
          Báo cáo
        </h2>
        <form onSubmit={apply} className="flex flex-wrap items-end gap-2" aria-label="Khoảng ngày">
          <label className="space-y-1 text-sm">
            <span className="block text-muted-foreground">Từ ngày</span>
            <Input
              type="date"
              value={draft.from}
              onChange={(e) => setDraft({ ...draft, from: e.target.value })}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="block text-muted-foreground">Đến ngày</span>
            <Input
              type="date"
              value={draft.to}
              onChange={(e) => setDraft({ ...draft, to: e.target.value })}
            />
          </label>
          <Button type="submit" className="h-11 rounded-xl">
            Xem
          </Button>
        </form>
      </div>
      <FormAlert message={formError} />
      {isPending ? (
        <div
          role="status"
          aria-label="Đang tải báo cáo"
          className="h-28 animate-pulse rounded-2xl bg-line/5"
        />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <div aria-busy={isFetching} className="space-y-2">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <Stat label="Doanh thu" value={vnd(data.revenue)} hint="Chỉ thanh toán thành công" />
            <Stat label="Đơn đã xác nhận" value={String(data.confirmedBookings)} />
            <Stat
              label="Tổng số đơn"
              value={String(data.totalBookings)}
              hint="Mọi trạng thái, kể cả hết hạn, đã hủy"
            />
            <Stat
              label="Suất chiếu"
              value={String(data.showtimeCount)}
              hint="Không tính suất đã hủy"
            />
            <Stat
              label="Lấp đầy"
              value={
                data.occupancyRate === null ? '—' : `${Math.round(data.occupancyRate * 1000) / 10}%`
              }
              hint={`${data.soldSeats}/${data.sellableSeats} ghế đã bán`}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Theo ngày bắt đầu suất chiếu, {data.from} đến {data.to} (giờ Việt Nam).
          </p>
        </div>
      )}
    </section>
  );
}

/** `/manager/cinemas/:cinemaId`: the cinema's details and report. */
export function ManagerCinemaPage() {
  const { cinemaId = '' } = useParams();
  const { data: cinema, error, refetch } = useManagedCinema(cinemaId);

  if (!cinema) {
    return (
      <AdminShell title="Tổng quan rạp">
        {error ? (
          errorCodeOf(error) === CinemaErrorCode.CINEMA_NOT_FOUND ? (
            <EmptyState title={catalogErrorMessage(error)}>
              <Link to="/manager" className="font-semibold text-brand hover:underline">
                Về danh sách rạp của tôi
              </Link>
            </EmptyState>
          ) : (
            <ErrorState error={error} onRetry={() => void refetch()} />
          )
        ) : (
          <div
            role="status"
            aria-label="Đang tải"
            className="h-48 animate-pulse rounded-2xl bg-line/5"
          />
        )}
      </AdminShell>
    );
  }

  return (
    <AdminShell
      title={cinema.name}
      description={`${cinema.code} · ${cinema.address}`}
      actions={<CinemaPicker current={cinema.id} />}
    >
      <div className="space-y-8 pb-10">
        {cinema.status === CinemaStatus.INACTIVE && (
          <p role="status" className="rounded-xl border border-line/15 bg-line/5 px-4 py-3 text-sm">
            Rạp đang tạm ngưng: khách không thấy rạp và không đặt vé mới được. Đơn đã có vẫn giữ
            nguyên.
          </p>
        )}
        <dl className="grid gap-4 rounded-2xl border border-line/10 bg-surface p-5 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-muted-foreground">Trạng thái</dt>
            <dd className="font-medium text-cream">
              {cinema.status === CinemaStatus.ACTIVE ? 'Đang hoạt động' : 'Tạm ngưng'}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Số phòng</dt>
            <dd className="font-medium text-cream">
              <Link to={`/manager/cinemas/${cinema.id}/rooms`} className="hover:underline">
                {cinema.roomCount} phòng
              </Link>
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Liên hệ</dt>
            <dd className="font-medium text-cream">
              {[cinema.phone, cinema.email].filter(Boolean).join(' · ') || '—'}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Quản lý</dt>
            <dd className="font-medium text-cream">{cinema.manager?.fullName ?? 'Chưa có'}</dd>
          </div>
        </dl>
        <CinemaReportPanel key={cinema.id} cinemaId={cinema.id} />
      </div>
    </AdminShell>
  );
}
