import { useSyncExternalStore } from 'react';

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

type MediaQuerySource = { matchMedia?: (query: string) => MediaQueryList } | undefined;

/**
 * The user's "reduce motion" setting as an external store: its current value, and a
 * subscription that follows changes made while the page is open.
 */
export function reducedMotionStore(source: MediaQuerySource) {
  const query = source?.matchMedia?.(REDUCED_MOTION_QUERY) ?? null;
  return {
    subscribe: (onChange: () => void): (() => void) => {
      query?.addEventListener('change', onChange);
      return () => query?.removeEventListener('change', onChange);
    },
    getSnapshot: (): boolean => query?.matches ?? false,
  };
}

const store = reducedMotionStore(typeof window === 'undefined' ? undefined : window);

/** Whether the user asked for less motion (§12.6): the tutorial then skips its animations. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => false);
}
