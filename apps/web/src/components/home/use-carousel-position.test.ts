import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CarouselApi } from '@/components/ui/carousel';
import { useCarouselPosition } from './use-carousel-position';

/** The part of Embla the hook uses, with a snap index the test can move. */
function fakeEmbla(snaps: number) {
  const listeners = new Map<string, Set<() => void>>();
  let selected = 0;
  const api = {
    on: (event: string, fn: () => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)?.add(fn);
      return api;
    },
    off: (event: string, fn: () => void) => {
      listeners.get(event)?.delete(fn);
      return api;
    },
    selectedScrollSnap: () => selected,
    scrollSnapList: () => Array.from({ length: snaps }, (_, i) => i / snaps),
    canScrollPrev: () => selected > 0,
    canScrollNext: () => selected < snaps - 1,
  };
  const select = (index: number) => {
    selected = index;
    listeners.get('select')?.forEach((fn) => fn());
  };
  const listenerCount = () => [...listeners.values()].reduce((n, set) => n + set.size, 0);
  return { api: api as unknown as CarouselApi, select, listenerCount };
}

describe('useCarouselPosition', () => {
  it('is empty until Embla is ready', () => {
    const { result } = renderHook(() => useCarouselPosition(undefined));
    expect(result.current).toEqual({ current: 0, total: 0, canPrev: false, canNext: false });
  });

  it('follows the selected snap', () => {
    const embla = fakeEmbla(4);
    const { result } = renderHook(() => useCarouselPosition(embla.api));
    expect(result.current).toEqual({ current: 1, total: 4, canPrev: false, canNext: true });

    act(() => embla.select(3));
    expect(result.current).toEqual({ current: 4, total: 4, canPrev: true, canNext: false });
  });

  it('stops listening when unmounted', () => {
    const embla = fakeEmbla(3);
    const { unmount } = renderHook(() => useCarouselPosition(embla.api));
    expect(embla.listenerCount()).toBeGreaterThan(0);
    unmount();
    expect(embla.listenerCount()).toBe(0);
  });
});
