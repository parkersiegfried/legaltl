import { describe, expect, it } from 'vitest';
import { REDUCED_MOTION_QUERY, reducedMotionStore } from './reducedMotion';

function fakeMedia(initial: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: initial,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  const queries: string[] = [];
  const source = {
    matchMedia: (q: string) => {
      queries.push(q);
      return query as unknown as MediaQueryList;
    },
  };
  const change = (matches: boolean) => {
    query.matches = matches;
    for (const listener of listeners) listener();
  };
  return { source, change, listeners, queries };
}

describe('reducedMotionStore', () => {
  it('reads the prefers-reduced-motion media query', () => {
    const media = fakeMedia(true);
    expect(reducedMotionStore(media.source).getSnapshot()).toBe(true);
    expect(media.queries).toEqual([REDUCED_MOTION_QUERY]);
    expect(reducedMotionStore(fakeMedia(false).source).getSnapshot()).toBe(false);
  });

  it('follows changes while subscribed, and stops after unsubscribing', () => {
    const media = fakeMedia(false);
    const store = reducedMotionStore(media.source);
    let notified = 0;
    const unsubscribe = store.subscribe(() => notified++);
    media.change(true);
    expect(notified).toBe(1);
    expect(store.getSnapshot()).toBe(true);
    unsubscribe();
    expect(media.listeners.size).toBe(0);
    media.change(false);
    expect(notified).toBe(1);
  });

  it('is false without matchMedia (no browser)', () => {
    const store = reducedMotionStore(undefined);
    expect(store.getSnapshot()).toBe(false);
    expect(() => store.subscribe(() => {})()).not.toThrow();
  });
});
