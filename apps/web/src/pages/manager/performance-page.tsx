import { ReportPreset, SALES_CHANNEL_LABELS, SalesChannel } from '@ticketify/shared';
import { useState } from 'react';
import { useParams } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import { FormAlert } from '@/features/auth/auth-card';
import {
  downloadPerformance,
  type PerformanceQuery,
  usePerformance,
} from '@/features/cinema-ops/ops-api';
import { Panel, td, th, useAction, vnd } from '@/features/cinema-ops/ops-ui';

const PRESET_LABELS: Record<ReportPreset, string> = {
  [ReportPreset.TODAY]: 'Hôm nay',
  [ReportPreset.THIS_WEEK]: 'Tuần này',
  [ReportPreset.THIS_MONTH]: 'Tháng này',
  [ReportPreset.CUSTOM]: 'Tùy chọn',
};

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-line/10 bg-surface p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-2 text-xl font-semibold text-cream tabular-nums">{value}</p>
    </div>
  );
}

/** `/manager/cinemas/:cinemaId/performance` (UC-M11). */
export function ManagerPerformancePage() {
  const { cinemaId = '' } = useParams();
  const [draft, setDraft] = useState<PerformanceQuery>({ preset: ReportPreset.THIS_WEEK });
  const [query, setQuery] = useState(draft);
  const { data, error, refetch, isFetching } = usePerformance(cinemaId, query);
  const action = useAction();
  const custom = draft.preset === ReportPreset.CUSTOM;

  return (
    <AdminShell
      title="Hiệu suất rạp"
      description="Doanh thu, vé, lấp đầy, giờ cao điểm; xuất Excel hoặc PDF."
    >
      <div className="space-y-6 pb-10">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(custom ? draft : { ...draft, from: undefined, to: undefined });
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <label className="space-y-1 text-sm">
            <span className="block text-muted-foreground">Khoảng</span>
            <Select
              value={draft.preset}
              onChange={(e) => setDraft({ ...draft, preset: e.target.value as ReportPreset })}
              className="w-40"
            >
              {Object.values(ReportPreset).map((value) => (
                <option key={value} value={value}>
                  {PRESET_LABELS[value]}
                </option>
              ))}
            </Select>
          </label>
          {custom && (
            <>
              <label className="space-y-1 text-sm">
                <span className="block text-muted-foreground">Từ ngày</span>
                <Input
                  type="date"
                  required
                  value={draft.from ?? ''}
                  onChange={(e) => setDraft({ ...draft, from: e.target.value })}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="block text-muted-foreground">Đến ngày</span>
                <Input
                  type="date"
                  required
                  value={draft.to ?? ''}
                  onChange={(e) => setDraft({ ...draft, to: e.target.value })}
                />
              </label>
            </>
          )}
          <label className="space-y-1 text-sm">
            <span className="block text-muted-foreground">Kênh</span>
            <Select
              value={draft.channel ?? ''}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  channel: (e.target.value || undefined) as SalesChannel | undefined,
                })
              }
              className="w-36"
            >
              <option value="">Tất cả</option>
              {Object.values(SalesChannel).map((value) => (
                <option key={value} value={value}>
                  {SALES_CHANNEL_LABELS[value]}
                </option>
              ))}
            </Select>
          </label>
          <Button type="submit">Xem</Button>
          <Button
            type="button"
            variant="outline"
            disabled={action.busy}
            onClick={() => void action.run(() => downloadPerformance(cinemaId, query, 'xlsx'))}
          >
            Xuất Excel
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={action.busy}
            onClick={() => void action.run(() => downloadPerformance(cinemaId, query, 'pdf'))}
          >
            Xuất PDF
          </Button>
        </form>
        <FormAlert message={action.error} />
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : !data ? (
          <div
            role="status"
            aria-label="Đang tải"
            className="h-32 animate-pulse rounded-2xl bg-line/5"
          />
        ) : (
          <div aria-busy={isFetching} className="space-y-6">
            <p className="text-sm text-muted-foreground">
              {data.cinemaName} · {data.report.from} đến {data.report.to}
              {data.empty && ' · Chưa có giao dịch trong khoảng này.'}
            </p>
            <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
              <Figure label="Doanh thu" value={vnd(data.report.totals.revenue)} />
              <Figure label="Vé bán" value={String(data.report.totals.tickets)} />
              <Figure label="Doanh thu combo" value={vnd(data.report.totals.comboRevenue)} />
              <Figure label="Bắp nước tại quầy" value={vnd(data.concessionRevenue)} />
              <Figure label="Chi tiêu F&B / vé" value={data.spp === null ? '—' : vnd(data.spp)} />
              <Figure
                label="Lấp đầy"
                value={
                  data.report.occupancy.rate === null
                    ? '—'
                    : `${Math.round(data.report.occupancy.rate * 100)}%`
                }
              />
            </div>
            <Panel title="Theo phim">
              <TableScroll label="Doanh thu theo phim">
                <table className="w-full min-w-[600px] text-left text-sm">
                  <thead>
                    <tr>
                      <th className={th}>Phim</th>
                      <th className={th}>Vé</th>
                      <th className={th}>Doanh thu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.report.byMovie.map((row) => (
                      <tr key={row.movieId} className="border-t border-line/10">
                        <td className={`${td} text-cream`}>{row.movieTitle}</td>
                        <td className={`${td} tabular-nums`}>{row.tickets}</td>
                        <td className={`${td} tabular-nums`}>{vnd(row.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            </Panel>
            <Panel title="Giờ cao điểm">
              {data.peakHours.length === 0 ? (
                <p className="text-sm text-muted-foreground">Chưa có vé bán.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {data.peakHours.map((row) => {
                    const max = Math.max(...data.peakHours.map((p) => p.tickets));
                    return (
                      <li key={row.hour} className="flex items-center gap-3">
                        <span className="w-12 tabular-nums text-muted-foreground">
                          {String(row.hour).padStart(2, '0')}:00
                        </span>
                        <span
                          aria-hidden
                          className="h-3 rounded bg-brand"
                          style={{ width: `${(row.tickets / max) * 60}%` }}
                        />
                        <span className="tabular-nums text-cream">{row.tickets} vé</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </div>
        )}
      </div>
    </AdminShell>
  );
}
