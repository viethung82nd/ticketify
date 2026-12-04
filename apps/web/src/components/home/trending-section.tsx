import type { TrendingMovie, TrendingWindow } from '@ticketify/shared';
import { useState } from 'react';
import { RankedMovieCard } from '@/components/catalog/movie-card';
import { PosterCarousel } from '@/components/catalog/movie-carousel';
import { SectionPanel } from '@/components/layout/section-panel';
import { useTrendingMovies } from '@/features/catalog/use-catalog';
import { cn } from '@/lib/utils';

const TABS: { window: TrendingWindow; label: string }[] = [
  { window: 'week', label: '7 ngày qua' },
  { window: 'day', label: '24 giờ qua' },
];

const PANEL_ID = 'top-ban-chay-danh-sach';

/** One card fewer per view than the other rows: the rank number needs the room. */
const RANKED_ITEM = 'basis-1/2 sm:basis-1/3 lg:basis-1/4 xl:basis-1/5';

const itemKey = (item: TrendingMovie) => item.movie.id;
const rankedCard = (item: TrendingMovie) => <RankedMovieCard item={item} />;

/** Window tabs in the panel header. */
function WindowTabs({
  value,
  onChange,
}: {
  value: TrendingWindow;
  onChange: (window: TrendingWindow) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Khoảng thời gian"
      className="flex gap-1 rounded-lg border border-white/8 bg-surface p-1"
    >
      {TABS.map((tab) => {
        const active = tab.window === value;
        return (
          <button
            key={tab.window}
            type="button"
            role="tab"
            id={`top-ban-chay-${tab.window}`}
            aria-selected={active}
            aria-controls={PANEL_ID}
            onClick={() => onChange(tab.window)}
            className={cn(
              'h-8 rounded-md px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
              active
                ? 'bg-brand text-brand-foreground'
                : 'text-muted-foreground hover:bg-white/6 hover:text-cream',
            )}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

/** "Top bán chạy": the ten movies that sold the most tickets, as numbered posters. */
export function TrendingSection() {
  const [range, setRange] = useState<TrendingWindow>('week');
  const { data, isPending, error, refetch } = useTrendingMovies({ window: range, limit: 10 });

  return (
    <div className="mx-auto max-w-7xl px-4 pt-16 sm:px-6">
      <SectionPanel
        id="top-ban-chay"
        title="Top bán chạy"
        description="Xếp theo số vé đã bán; phim mới ra rạp bổ sung khi chưa đủ"
        action={<WindowTabs value={range} onChange={setRange} />}
      >
        <div id={PANEL_ID} role="tabpanel" aria-labelledby={`top-ban-chay-${range}`}>
          <PosterCarousel
            label="Top bán chạy"
            items={data?.items}
            itemKey={itemKey}
            renderItem={rankedCard}
            isPending={isPending}
            error={error}
            onRetry={() => void refetch()}
            empty="Chưa có phim nào để xếp hạng."
            itemClassName={RANKED_ITEM}
          />
        </div>
      </SectionPanel>
    </div>
  );
}
