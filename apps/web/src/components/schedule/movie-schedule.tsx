import type { ShowtimeListItem } from '@ticketify/shared';
import { Armchair, Clock } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { ErrorState } from '@/components/catalog/query-states';
import { DateChips } from '@/components/schedule/date-chips';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { useCinemas } from '@/features/cinemas/cinemas-api';
import { useFavoriteCinemaId } from '@/features/cinemas/favorite-cinema';
import { useMovieShowtimeDates, useMovieShowtimes } from '@/features/showtimes/showtimes-api';
import { cinemaTime, cinemaToday, longDayLabel, nextDays } from '@/lib/cinema-time';
import { cn } from '@/lib/utils';

/** Days offered as chips, from today. Days further out are reached via "nearest day". */
const CHIP_DAYS = 7;

/** The scheduled day closest to `selected`, preferring a later one on a tie. */
function nearestDate(dates: string[], selected: string): string | undefined {
  const later = dates.find((date) => date > selected);
  const earlier = [...dates].reverse().find((date) => date < selected);
  if (!earlier) return later;
  if (!later) return earlier;
  const distance = (date: string) =>
    Math.abs(new Date(`${date}T00:00:00Z`).getTime() - new Date(`${selected}T00:00:00Z`).getTime());
  return distance(later) <= distance(earlier) ? later : earlier;
}

/** Showtimes (already by start) grouped by city, then cinema, each in order of first showtime. */
function groupByCityAndCinema(
  showtimes: ShowtimeListItem[],
  cityOf: (cinemaId: string) => string,
): [string, [ShowtimeListItem['cinema'], ShowtimeListItem[]][]][] {
  type Entry = [ShowtimeListItem['cinema'], ShowtimeListItem[]];
  const cities = new Map<string, Map<string, Entry>>();
  for (const showtime of showtimes) {
    const city = cityOf(showtime.cinema.id);
    const cinemas = cities.get(city) ?? new Map<string, Entry>();
    const entry: Entry = cinemas.get(showtime.cinema.id) ?? [showtime.cinema, []];
    entry[1].push(showtime);
    cinemas.set(showtime.cinema.id, entry);
    cities.set(city, cinemas);
  }
  return [...cities].map(([city, cinemas]) => [city, [...cinemas.values()]]);
}

/** One showtime; opens its seat map (`/showtimes/:id/book`, sign-in required) unless sold out. */
function ShowtimeCard({ showtime }: { showtime: ShowtimeListItem }) {
  const soldOut = showtime.availableSeats === 0;
  const label = `${cinemaTime(showtime.startsAt)}, ${showtime.cinema.name}, ${showtime.room.name}, ${
    showtime.isSpecial ? 'suất đặc biệt, ' : ''
  }${soldOut ? 'hết chỗ' : `còn ${showtime.availableSeats} ghế, chọn ghế`}`;
  const body = (
    <>
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-medium tracking-[-0.01em] tabular-nums">
          {cinemaTime(showtime.startsAt)}
        </span>
        <span className="text-sm text-muted-foreground tabular-nums">
          – {cinemaTime(showtime.endsAt)}
        </span>
      </div>
      <p className="mt-1 text-sm font-medium">
        {showtime.room.name}
        {showtime.isSpecial && (
          <span className="ml-2 text-xs font-normal text-brand">Suất đặc biệt</span>
        )}
      </p>
      <p className="text-xs text-muted-foreground">{showtime.cinema.name}</p>
      <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
        <Armchair className="size-4" strokeWidth={1.5} aria-hidden />
        {soldOut ? 'Hết chỗ' : `Còn ${showtime.availableSeats}/${showtime.totalSeats} ghế`}
      </p>
    </>
  );
  const card = 'block rounded-xl border p-4 transition-colors';
  return (
    <li data-showtime={showtime.id}>
      {soldOut ? (
        // No name on a plain div (it would be ignored): its visible text says it all.
        <div className={cn(card, 'border-line/5 bg-line/[0.03] text-muted-foreground')}>{body}</div>
      ) : (
        <Link
          to={`/showtimes/${showtime.id}/book`}
          aria-label={label}
          className={cn(
            card,
            'border-line/8 bg-surface text-cream outline-none hover:border-line/25 hover:bg-surface-raised focus-visible:ring-3 focus-visible:ring-ring/50',
          )}
        >
          {body}
        </Link>
      )}
    </li>
  );
}

/**
 * "Lịch chiếu" on the movie page: a cinema (all by default), day chips and that day's showtimes,
 * each opening its seat map.
 */
export function MovieSchedule({ movieId }: { movieId: string }) {
  const today = cinemaToday();
  const [selected, setSelected] = useState(today);
  // Until the visitor picks one, their favourite cinema (if any) is the filter.
  const favoriteCinemaId = useFavoriteCinemaId();
  const [picked, setPicked] = useState<string | null>(null);
  const cinemaId = picked ?? favoriteCinemaId;
  const cinemas = useCinemas();
  const showtimes = useMovieShowtimes(movieId, selected, cinemaId);
  const dates = useMovieShowtimeDates(movieId, cinemaId);

  const scheduled = new Set(dates.data?.dates ?? []);
  const chips = nextDays(today, CHIP_DAYS);
  if (!chips.includes(selected)) chips.push(selected);

  /**
   * One short line for a screen reader when the day's list arrives, instead of a live region
   * around the whole list (which reads every card). Errors have their own alert.
   */
  const summary = showtimes.isSuccess
    ? showtimes.data.length === 0
      ? `Không có suất chiếu vào ${longDayLabel(selected)}.`
      : `${showtimes.data.length} suất chiếu ${longDayLabel(selected)}.`
    : '';

  const cityOf = (cinemaId: string) => cinemas.data?.find((c) => c.id === cinemaId)?.city ?? 'Khác';

  let body;
  if (showtimes.isPending) {
    body = (
      <div role="status" aria-label="Đang tải lịch chiếu" className="grid gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl bg-line/5" />
        ))}
      </div>
    );
  } else if (showtimes.error) {
    body = <ErrorState error={showtimes.error} onRetry={() => void showtimes.refetch()} />;
  } else if (showtimes.data.length === 0) {
    const nearest = nearestDate(dates.data?.dates ?? [], selected);
    body = (
      <div className="rounded-xl border border-dashed border-line/15 px-6 py-10 text-center">
        <p className="font-medium text-cream">Không có suất chiếu vào {longDayLabel(selected)}.</p>
        {nearest ? (
          <p className="mt-2 text-sm text-muted-foreground">
            Ngày gần nhất có suất chiếu:{' '}
            <Button
              variant="link"
              className="h-auto p-0 text-sm font-semibold text-brand"
              onClick={() => setSelected(nearest)}
            >
              {longDayLabel(nearest)}
            </Button>
          </p>
        ) : (
          dates.isSuccess && (
            <p className="mt-2 text-sm text-muted-foreground">Phim chưa có lịch chiếu nào.</p>
          )
        )}
      </div>
    );
  } else {
    body = (
      <div aria-label={`Suất chiếu ${longDayLabel(selected)}`} className="space-y-6">
        {groupByCityAndCinema(showtimes.data, cityOf).map(([city, cinemasOfCity]) => (
          <section key={city} className="space-y-4">
            <h3 className="font-serif text-xl font-semibold text-cream">{city}</h3>
            {cinemasOfCity.map(([cinema, list]) => (
              <div key={cinema.id} className="space-y-2">
                <h4 className="text-sm font-semibold text-muted-foreground">{cinema.name}</h4>
                <ul className="grid gap-3 sm:grid-cols-4">
                  {list.map((showtime) => (
                    <ShowtimeCard key={showtime.id} showtime={showtime} />
                  ))}
                </ul>
              </div>
            ))}
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {(cinemas.data?.length ?? 0) > 1 && (
        <div className="max-w-sm space-y-2">
          <label htmlFor="chon-rap" className="block text-sm font-medium text-cream">
            Chọn rạp
          </label>
          <Select id="chon-rap" value={cinemaId} onChange={(e) => setPicked(e.target.value)}>
            <option value="">Tất cả rạp</option>
            {[...new Set(cinemas.data?.map((c) => c.city))].map((city) => (
              <optgroup key={city} label={city}>
                {cinemas.data
                  ?.filter((c) => c.city === city)
                  .map((cinema) => (
                    <option key={cinema.id} value={cinema.id}>
                      {cinema.name} — {cinema.address}
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        </div>
      )}
      <DateChips
        label="Chọn ngày chiếu"
        dates={chips}
        selected={selected}
        today={today}
        withShowtimes={dates.isSuccess ? scheduled : undefined}
        onSelect={setSelected}
      />
      <div aria-busy={showtimes.isFetching}>{body}</div>
      <p role="status" className="sr-only">
        {summary}
      </p>
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Clock className="size-3.5" aria-hidden />
        Giờ chiếu theo giờ Việt Nam (GMT+7). Chọn một suất để xem sơ đồ ghế; đăng nhập khi giữ ghế.
      </p>
    </div>
  );
}
