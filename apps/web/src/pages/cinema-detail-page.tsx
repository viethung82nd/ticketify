import { formatVnd, MovieStatus, type PriceRule } from '@ticketify/shared';
import { MapPin, Phone } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { MovieGrid } from '@/components/catalog/movie-grid';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { TableScroll } from '@/components/ui/table-scroll';
import { errorCodeOf } from '@/features/catalog/catalog-errors';
import { useMovies } from '@/features/catalog/use-catalog';
import {
  useCinema,
  useCinemaPriceRules,
  useCinemaSpecialShowtimes,
} from '@/features/cinemas/cinemas-api';
import {
  DAY_LABELS,
  SEAT_LABELS,
  SLOT_LABELS,
  WEEKDAY_LABELS,
} from '@/features/pricing/price-labels';
import { ROOM_FORMAT_LABELS } from '@/features/rooms/room-format';
import { cinemaDate, cinemaTime, longDayLabel } from '@/lib/cinema-time';
import { usePageTitle } from '@/lib/page-title';
import { cn } from '@/lib/utils';

const TABS = [
  { id: 'now', label: 'Đang chiếu' },
  { id: 'soon', label: 'Sắp chiếu' },
  { id: 'special', label: 'Suất đặc biệt' },
  { id: 'prices', label: 'Bảng giá vé' },
] as const;
type TabId = (typeof TABS)[number]['id'];

function SpecialTab({ cinemaId }: { cinemaId: string }) {
  const { data, isPending, error, refetch } = useCinemaSpecialShowtimes(cinemaId, true);
  if (isPending)
    return (
      <div
        role="status"
        aria-label="Đang tải"
        className="h-24 animate-pulse rounded-xl bg-line/5"
      />
    );
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (data.length === 0) {
    return (
      <EmptyState title="Chưa có suất đặc biệt">
        <p>Suất đặc biệt không áp dụng giá thành viên và voucher.</p>
      </EmptyState>
    );
  }
  return (
    <ul className="divide-y divide-line/10 rounded-xl border border-line/8 bg-surface">
      {data.map((showtime) => (
        <li key={showtime.id}>
          <Link
            to={`/showtimes/${showtime.id}/book`}
            className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface-raised"
          >
            <span className="font-medium text-cream">{showtime.movie.title}</span>
            <span className="text-sm text-muted-foreground">
              {longDayLabel(cinemaDate(showtime.startsAt))}, {cinemaTime(showtime.startsAt)} ·{' '}
              {showtime.room.name}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** What a rule asks for, in words: "Ghế VIP · Thứ Ba · Giờ vàng". */
function conditionsOf(rule: PriceRule): string {
  const parts = [
    rule.roomFormat && ROOM_FORMAT_LABELS[rule.roomFormat],
    rule.seatType && SEAT_LABELS[rule.seatType],
    rule.dayOfWeek !== null && WEEKDAY_LABELS[rule.dayOfWeek],
    rule.dayType && DAY_LABELS[rule.dayType],
    rule.timeSlot && SLOT_LABELS[rule.timeSlot],
    rule.membersOnly && 'Chỉ thành viên',
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'Mọi suất';
}

function PricesTab({ cinemaId }: { cinemaId: string }) {
  const { data, isPending, error, refetch } = useCinemaPriceRules(cinemaId, true);
  if (isPending)
    return (
      <div
        role="status"
        aria-label="Đang tải"
        className="h-24 animate-pulse rounded-xl bg-line/5"
      />
    );
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (data.length === 0) return <EmptyState title="Chưa có bảng giá" />;
  return (
    <TableScroll label="Bảng giá vé">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Bảng giá vé</caption>
        <thead>
          <tr className="border-b border-line/10 text-muted-foreground">
            <th scope="col" className="py-2 pr-4 font-medium">
              Áp dụng cho
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Luật
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Giá
            </th>
          </tr>
        </thead>
        <tbody>
          {data.map((rule) => (
            <tr key={rule.id} className="border-b border-line/5">
              <td className="py-2 pr-4 text-cream">{conditionsOf(rule)}</td>
              <td className="py-2 pr-4 text-muted-foreground">{rule.name}</td>
              <td className="py-2 text-right font-medium text-cream tabular-nums">
                {formatVnd(rule.price)} ₫
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

/** One cinema: contact details and four tabs (now showing, coming soon, special, prices). */
export function CinemaDetailPage() {
  const { id = '' } = useParams();
  const [tab, setTab] = useState<TabId>('now');
  const cinema = useCinema(id);
  usePageTitle(cinema.data?.name ?? 'Rạp');
  const nowShowing = useMovies({ cinemaId: id, status: MovieStatus.NOW_SHOWING, pageSize: 50 });
  const comingSoon = useMovies({ status: MovieStatus.COMING_SOON, pageSize: 50 });

  if (cinema.isPending) {
    return (
      <div
        role="status"
        aria-label="Đang tải rạp"
        className="mx-auto h-40 max-w-7xl animate-pulse rounded-2xl bg-line/5"
      />
    );
  }
  if (errorCodeOf(cinema.error) === 'CINEMA_NOT_FOUND') {
    return (
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <EmptyState title="Không tìm thấy rạp">
          <Link to="/cinemas" className="text-brand underline">
            Xem hệ thống rạp
          </Link>
        </EmptyState>
      </div>
    );
  }
  if (cinema.error)
    return <ErrorState error={cinema.error} onRetry={() => void cinema.refetch()} />;

  const c = cinema.data;
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <h1 className="font-serif text-4xl font-semibold text-cream">{c.name}</h1>
      <p className="mt-3 flex gap-2 text-muted-foreground">
        <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
        {c.address}
      </p>
      {c.phone && (
        <p className="mt-1 flex gap-2 text-muted-foreground">
          <Phone className="mt-0.5 size-4 shrink-0" aria-hidden />
          {c.phone}
        </p>
      )}

      <div
        role="tablist"
        aria-label="Thông tin rạp"
        className="mt-8 flex gap-1 overflow-x-auto border-b border-line/10"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            id={`tab-${t.id}`}
            type="button"
            aria-selected={tab === t.id}
            aria-controls="cinema-panel"
            onClick={() => setTab(t.id)}
            className={cn(
              '-mb-px shrink-0 border-b-2 px-4 py-2.5 text-sm font-medium',
              tab === t.id
                ? 'border-brand text-cream'
                : 'border-transparent text-muted-foreground hover:text-cream',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="cinema-panel" aria-labelledby={`tab-${tab}`} className="pt-6">
        {tab === 'now' && (
          <MovieGrid
            movies={nowShowing.data?.items}
            isPending={nowShowing.isPending}
            error={nowShowing.error}
            onRetry={() => void nowShowing.refetch()}
            empty="Rạp chưa có suất chiếu nào đang mở bán."
          />
        )}
        {tab === 'soon' && (
          <MovieGrid
            movies={comingSoon.data?.items}
            isPending={comingSoon.isPending}
            error={comingSoon.error}
            onRetry={() => void comingSoon.refetch()}
            empty="Chưa có phim sắp chiếu."
          />
        )}
        {tab === 'special' && <SpecialTab cinemaId={id} />}
        {tab === 'prices' && <PricesTab cinemaId={id} />}
      </div>
    </div>
  );
}
