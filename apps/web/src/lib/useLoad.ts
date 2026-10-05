import { useEffect, useState } from 'react';
import { UiError } from './api';

export type Load<T> =
  { status: 'loading' } | { status: 'ok'; data: T } | { status: 'error'; error: UiError };

/**
 * Load data for `key` (re-runs when it changes). `reload()` fetches again; meanwhile the last
 * loaded data stays on screen instead of flashing "Loading…".
 */
export function useLoad<T>(
  key: string,
  load: () => Promise<T>,
): { state: Load<T>; reload: () => void } {
  const [version, setVersion] = useState(0);
  const requestKey = `${key}#${version}`;
  const [result, setResult] = useState<{ key: string; state: Load<T> } | null>(null);

  useEffect(() => {
    let cancelled = false;
    load().then(
      (data) => !cancelled && setResult({ key: requestKey, state: { status: 'ok', data } }),
      (err: unknown) =>
        !cancelled &&
        setResult({ key: requestKey, state: { status: 'error', error: UiError.from(err) } }),
    );
    return () => {
      cancelled = true;
    };
    // `requestKey` identifies the request; `load` is a new closure on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const fresh = result?.key === requestKey;
  const sameKey = result?.key.startsWith(`${key}#`) ?? false;
  const state: Load<T> =
    result && (fresh || (sameKey && result.state.status === 'ok'))
      ? result.state
      : { status: 'loading' };
  return { state, reload: () => setVersion((v) => v + 1) };
}
