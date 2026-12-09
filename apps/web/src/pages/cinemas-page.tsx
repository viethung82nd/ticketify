import type { PublicCinema } from '@ticketify/shared';
import { MapPin, Phone } from 'lucide-react';
import { Link } from 'react-router';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { useCinemas } from '@/features/cinemas/cinemas-api';
import { usePageTitle } from '@/lib/page-title';

const byCity = (cinemas: PublicCinema[]): [string, PublicCinema[]][] => {
  const groups = new Map<string, PublicCinema[]>();
  for (const cinema of cinemas)
    groups.set(cinema.city, [...(groups.get(cinema.city) ?? []), cinema]);
  return [...groups].sort(([a], [b]) => a.localeCompare(b, 'vi'));
};

/** "Hệ thống rạp": every ACTIVE cinema, grouped by city. */
export function CinemasPage() {
  usePageTitle('Hệ thống rạp');
  const { data, isPending, error, refetch } = useCinemas();

  let body;
  if (isPending) {
    body = (
      <div
        role="status"
        aria-label="Đang tải danh sách rạp"
        className="h-40 animate-pulse rounded-2xl bg-line/5"
      />
    );
  } else if (error) {
    body = <ErrorState error={error} onRetry={() => void refetch()} />;
  } else if (data.length === 0) {
    body = <EmptyState title="Chưa có rạp nào" />;
  } else {
    body = (
      <div className="space-y-10">
        {byCity(data).map(([city, cinemas]) => (
          <section key={city} aria-labelledby={`city-${city}`}>
            <h2 id={`city-${city}`} className="mb-4 font-serif text-2xl font-semibold text-cream">
              {city}
            </h2>
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {cinemas.map((cinema) => (
                <li key={cinema.id}>
                  <Link
                    to={`/cinemas/${cinema.id}`}
                    className="block h-full rounded-2xl border border-line/8 bg-surface p-5 transition-colors hover:border-line/25 hover:bg-surface-raised"
                  >
                    <p className="font-serif text-lg font-semibold text-cream">{cinema.name}</p>
                    <p className="mt-2 flex gap-2 text-sm text-muted-foreground">
                      <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
                      {cinema.address}
                    </p>
                    {cinema.phone && (
                      <p className="mt-1 flex gap-2 text-sm text-muted-foreground">
                        <Phone className="mt-0.5 size-4 shrink-0" aria-hidden />
                        {cinema.phone}
                      </p>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <h1 className="mb-8 font-serif text-4xl font-semibold text-cream">Hệ thống rạp</h1>
      {body}
    </div>
  );
}
