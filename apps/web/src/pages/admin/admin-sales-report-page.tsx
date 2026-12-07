import {
  addDays,
  formatVnd,
  RoomFormat,
  SALES_CHANNEL_LABELS,
  SalesChannel,
  type SalesFigures,
  type SalesReportQuery,
  salesReportQuerySchema,
} from '@ticketify/shared';
import { Download } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { AdminShell } from '@/components/admin/admin-shell';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import { downloadSalesExport, useSalesReport } from '@/features/admin-reports/sales-report-api';
import { useAdminMovies } from '@/features/catalog/use-catalog';
import { ROOM_FORMAT_LABELS } from '@/features/rooms/room-format';
import { useRooms } from '@/features/rooms/use-rooms';
import { cinemaToday } from '@/lib/cinema-time';

const vnd = (amount: number) => `${formatVnd(amount)} ₫`;
const dmy = (date: string) => date.split('-').reverse().join('/');

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-line/10 bg-surface p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-cream tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function FiguresTable({
  caption,
  first,
  rows,
}: {
  caption: string;
  first: string;
  rows: (SalesFigures & { key: string; label: string })[];
}) {
  return (
    <TableScroll label={caption}>
      <table className="w-full min-w-[760px] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-line/10 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-3">
              {first}
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Đơn
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Vé
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Doanh thu vé
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Combo
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Voucher
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Doanh thu thuần
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/5 tabular-nums">
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row" className="px-4 py-2 font-normal text-cream">
                {row.label}
              </th>
              <td className="px-4 py-2 text-right">{row.bookings}</td>
              <td className="px-4 py-2 text-right">{row.tickets}</td>
              <td className="px-4 py-2 text-right">{vnd(row.ticketRevenue)}</td>
              <td className="px-4 py-2 text-right">{vnd(row.comboRevenue)}</td>
              <td className="px-4 py-2 text-right">−{vnd(row.voucherDiscount)}</td>
              <td className="px-4 py-2 text-right font-semibold text-cream">{vnd(row.revenue)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

/** `/admin/reports` (UC-A10): revenue by tickets, combos and vouchers, with xlsx and PDF exports. */
export function AdminSalesReportPage() {
  const today = cinemaToday();
  const [query, setQuery] = useState<SalesReportQuery>({ from: addDays(today, -6), to: today });
  const [draft, setDraft] = useState<Record<string, string>>({ from: query.from, to: query.to });
  const [formError, setFormError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<'xlsx' | 'pdf' | null>(null);
  const [downloadError, setDownloadError] = useState(false);
  const { data, isPending, error, refetch, isFetching } = useSalesReport(query);
  const movies = useAdminMovies({ pageSize: 50 });
  const rooms = useRooms('/admin');

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const filters = Object.fromEntries(Object.entries(draft).filter(([, value]) => value !== ''));
    const parsed = salesReportQuerySchema.safeParse(filters);
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Bộ lọc không hợp lệ');
      return;
    }
    setFormError(null);
    setQuery(parsed.data);
  };

  const download = async (format: 'xlsx' | 'pdf') => {
    setDownloading(format);
    setDownloadError(false);
    try {
      await downloadSalesExport(query, format);
    } catch {
      setDownloadError(true);
    } finally {
      setDownloading(null);
    }
  };

  const set = (key: string) => (event: { target: { value: string } }) =>
    setDraft({ ...draft, [key]: event.target.value });

  return (
    <AdminShell
      title="Báo cáo doanh thu"
      description="Doanh thu theo vé, combo và giảm giá; theo phim và theo ngày. Tối đa 92 ngày mỗi báo cáo."
    >
      <form
        onSubmit={apply}
        aria-label="Bộ lọc báo cáo"
        className="mb-6 grid gap-3 rounded-2xl border border-line/10 bg-surface p-4 sm:grid-cols-3 lg:grid-cols-[1fr_1fr_2fr_1.5fr_1fr_1fr_auto]"
      >
        <label className="space-y-1.5 text-sm">
          <span className="block font-medium text-cream">Từ ngày</span>
          <Input type="date" value={draft.from ?? ''} onChange={set('from')} />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="block font-medium text-cream">Đến ngày</span>
          <Input type="date" value={draft.to ?? ''} onChange={set('to')} />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="block font-medium text-cream">Phim</span>
          <Select value={draft.movieId ?? ''} onChange={set('movieId')}>
            <option value="">Tất cả</option>
            {(movies.data?.items ?? []).map((movie) => (
              <option key={movie.id} value={movie.id}>
                {movie.title}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="block font-medium text-cream">Phòng</span>
          <Select value={draft.roomId ?? ''} onChange={set('roomId')}>
            <option value="">Tất cả</option>
            {(rooms.data ?? []).map((room) => (
              <option key={room.id} value={room.id}>
                {room.cinema.name} · {room.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="block font-medium text-cream">Định dạng</span>
          <Select value={draft.roomFormat ?? ''} onChange={set('roomFormat')}>
            <option value="">Tất cả</option>
            {Object.values(RoomFormat).map((format) => (
              <option key={format} value={format}>
                {ROOM_FORMAT_LABELS[format]}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="block font-medium text-cream">Kênh bán</span>
          <Select value={draft.channel ?? ''} onChange={set('channel')}>
            <option value="">Tất cả</option>
            {Object.values(SalesChannel).map((channel) => (
              <option key={channel} value={channel}>
                {SALES_CHANNEL_LABELS[channel]}
              </option>
            ))}
          </Select>
        </label>
        <div className="flex items-end">
          <Button type="submit" className="h-11 rounded-xl">
            Xem
          </Button>
        </div>
        {formError && (
          <p role="alert" className="text-sm text-destructive sm:col-span-full">
            {formError}
          </p>
        )}
      </form>

      {isPending ? (
        <div
          role="status"
          aria-label="Đang tải"
          className="h-64 animate-pulse rounded-2xl bg-line/5"
        />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {dmy(data.from)} – {dmy(data.to)}
              {isFetching ? ' · đang tải…' : ''}
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="rounded-xl"
                disabled={downloading !== null}
                onClick={() => void download('xlsx')}
              >
                <Download aria-hidden />
                Excel
              </Button>
              <Button
                variant="outline"
                className="rounded-xl"
                disabled={downloading !== null}
                onClick={() => void download('pdf')}
              >
                <Download aria-hidden />
                PDF
              </Button>
            </div>
          </div>
          {downloadError && (
            <p role="alert" className="text-sm text-destructive">
              Không tải được tệp. Vui lòng thử lại.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile
              label="Doanh thu thuần"
              value={vnd(data.totals.revenue)}
              hint={`${data.totals.bookings} đơn · ${data.totals.tickets} vé`}
            />
            <Tile label="Doanh thu vé" value={vnd(data.totals.ticketRevenue)} />
            <Tile
              label="Combo / giảm giá voucher"
              value={vnd(data.totals.comboRevenue)}
              hint={`Voucher −${vnd(data.totals.voucherDiscount)}`}
            />
            <Tile
              label="Tỷ lệ lấp đầy"
              value={
                data.occupancy.rate === null ? '—' : `${(data.occupancy.rate * 100).toFixed(1)}%`
              }
              hint={`${data.occupancy.soldSeats}/${data.occupancy.totalSeats} ghế · ${data.occupancy.showtimes} suất`}
            />
          </div>
          {(data.totals.refunded > 0 || data.totals.refundOwed > 0) && (
            <p className="text-sm text-muted-foreground">
              Thanh toán trùng (không tính vào doanh thu): đã hoàn {vnd(data.totals.refunded)}, còn
              phải hoàn {vnd(data.totals.refundOwed)}.
            </p>
          )}
          <section aria-labelledby="by-movie" className="space-y-3">
            <h2 id="by-movie" className="font-display text-lg text-cream">
              Theo phim
            </h2>
            {data.byMovie.length === 0 ? (
              <EmptyState title="Không có doanh thu trong kỳ" />
            ) : (
              <FiguresTable
                caption="Doanh thu theo phim"
                first="Phim"
                rows={data.byMovie.map((movie) => ({
                  ...movie,
                  key: movie.movieId,
                  label: movie.movieTitle,
                }))}
              />
            )}
          </section>
          <section aria-labelledby="by-day" className="space-y-3">
            <h2 id="by-day" className="font-display text-lg text-cream">
              Theo ngày
            </h2>
            <FiguresTable
              caption="Doanh thu theo ngày"
              first="Ngày"
              rows={data.byDay.map((day) => ({ ...day, key: day.date, label: dmy(day.date) }))}
            />
          </section>
        </div>
      )}
    </AdminShell>
  );
}
