import { useCallback, useSyncExternalStore } from 'react';
import type { CarouselApi } from '@/components/ui/carousel';

export interface CarouselPosition {
  /** 1-based snap the carousel rests on; 0 before Embla is ready. */
  current: number;
  /** Number of snaps; 0 before Embla is ready. */
  total: number;
  canPrev: boolean;
  canNext: boolean;
}

/**
 * Where an Embla carousel stands, kept in step with its 'select' and 'reInit' events, for
 * controls that live outside the <Carousel> tree (a panel header, for instance).
 */
export function useCarouselPosition(api: CarouselApi): CarouselPosition {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!api) return () => undefined;
      api.on('select', notify);
      api.on('reInit', notify);
      return () => {
        api.off('select', notify);
        api.off('reInit', notify);
      };
    },
    [api],
  );
  const current = useSyncExternalStore(subscribe, () => (api ? api.selectedScrollSnap() + 1 : 0));
  const total = useSyncExternalStore(subscribe, () => (api ? api.scrollSnapList().length : 0));
  const canPrev = useSyncExternalStore(subscribe, () => api?.canScrollPrev() ?? false);
  const canNext = useSyncExternalStore(subscribe, () => api?.canScrollNext() ?? false);
  return { current, total, canPrev, canNext };
}
