import { ChevronDown } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { Link } from 'react-router';
import { useGenres } from '@/features/catalog/use-catalog';
import { cn } from '@/lib/utils';

const itemClass =
  'block rounded-lg px-3 py-2 text-sm text-muted-foreground outline-none data-highlighted:bg-secondary data-highlighted:text-cream';

/** "Thể loại" in the header: all movies, then one link per genre. */
export function GenreMenu({ triggerClassName }: { triggerClassName: string }) {
  const genres = useGenres();

  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className={cn('flex items-center gap-1', triggerClassName)}>
        Thể loại
        <ChevronDown className="size-4" aria-hidden />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={10}
          className="z-50 w-80 rounded-xl border border-white/8 bg-popover p-2 shadow-[0_8px_24px_rgb(0_0_0/0.45)] data-[state=open]:animate-in data-[state=open]:fade-in-0"
        >
          <DropdownMenu.Item asChild>
            <Link to="/movies" className={cn(itemClass, 'font-medium text-cream')}>
              Tất cả phim
            </Link>
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-white/8" />
          {genres.isPending && <p className="px-3 py-2 text-sm text-muted-foreground">Đang tải…</p>}
          {genres.isError && (
            <p className="px-3 py-2 text-sm text-muted-foreground">Chưa tải được thể loại.</p>
          )}
          <div className="grid grid-cols-2">
            {genres.data?.map((genre) => (
              <DropdownMenu.Item key={genre.id} asChild>
                <Link to={`/movies?genre=${genre.slug}`} className={itemClass}>
                  {genre.name}
                </Link>
              </DropdownMenu.Item>
            ))}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
