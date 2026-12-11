import { CATALOG_LIMITS } from '@ticketify/shared';
import { ArrowRight, Search } from 'lucide-react';
import type { FormEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { cn } from '@/lib/utils';

/**
 * Title search in the header. Submitting opens `/movies?q=…`, keeping the status and genre
 * filters when the visitor is already on the movie list; an empty search clears `q`.
 */
export function HeaderSearch({
  className,
  onSearch,
}: {
  className?: string;
  /** Called after navigating, e.g. to close the mobile menu. */
  onSearch?: () => void;
}) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const onMovies = pathname === '/movies';
  const current = onMovies ? (params.get('q') ?? '') : '';

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const field = new FormData(event.currentTarget).get('q');
    const text = typeof field === 'string' ? field.trim() : '';
    const next = new URLSearchParams(onMovies ? params : undefined);
    next.delete('page');
    if (text) next.set('q', text);
    else next.delete('q');
    const search = next.toString();
    void navigate(search ? `/movies?${search}` : '/movies');
    onSearch?.();
  };

  return (
    <form
      role="search"
      onSubmit={handleSubmit}
      className={cn(
        'flex h-11 items-center gap-2 rounded-full pr-1.5 pl-4 transition-shadow focus-within:ring-2 focus-within:ring-ring/40',
        className,
      )}
    >
      <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      {/* Re-mounted when the URL's `q` changes, so the box shows the search on screen. */}
      <input
        key={current}
        name="q"
        type="search"
        defaultValue={current}
        maxLength={CATALOG_LIMITS.searchMax}
        placeholder="Tìm phim theo tên"
        aria-label="Tìm phim theo tên"
        className="h-full min-w-0 flex-1 bg-transparent text-sm text-cream outline-none placeholder:text-muted-foreground"
      />
      <button
        type="submit"
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand text-brand-foreground transition-[background-color,transform] hover:bg-brand/90 active:scale-95"
      >
        <ArrowRight className="size-4" aria-hidden />
        <span className="sr-only">Tìm</span>
      </button>
    </form>
  );
}
