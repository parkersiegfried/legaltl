import { SCOPES, type Scope } from '@legaltl/shared';
import { Link, useSearchParams } from 'react-router';
import { adminApi } from '../../lib/adminApi';
import { useLoad } from '../../lib/useLoad';
import { AdminError } from './AdminError';
import styles from './Admin.module.css';

const PAGE_SIZE = 50;

/** Local midnight of a yyyy-mm-dd date input, as epoch ms; `nextDay` gives the following midnight. */
function localDay(value: string | null, nextDay = false): number | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d + (nextDay ? 1 : 0)).getTime();
}

/** /admin/audit: generated explanations, filtered by date and intent (§9). */
export function AuditList() {
  const [params, setParams] = useSearchParams();
  const fromDate = params.get('from') ?? '';
  const toDate = params.get('to') ?? '';
  const intent = (SCOPES as readonly string[]).includes(params.get('intent') ?? '')
    ? (params.get('intent') as Scope)
    : undefined;
  const offset = Math.max(0, Number(params.get('offset')) || 0);
  const filters = {
    from: localDay(fromDate),
    to: localDay(toDate, true),
    intent,
    limit: PAGE_SIZE,
    offset,
  };
  const { state } = useLoad(`audit:${JSON.stringify(filters)}`, () => adminApi.audit(filters));
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('offset' in patch)) next.delete('offset');
    setParams(next, { replace: true });
  };

  return (
    <>
      <h1>Audit log</h1>
      <div className={styles.toolbar}>
        <label className={styles.field}>
          From
          <input type="date" value={fromDate} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className={styles.field}>
          To
          <input type="date" value={toDate} onChange={(e) => set({ to: e.target.value })} />
        </label>
        <label className={styles.field}>
          Intent
          <select value={intent ?? ''} onChange={(e) => set({ intent: e.target.value })}>
            <option value="">All</option>
            {SCOPES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>
      {state.status === 'loading' && <p>Loading…</p>}
      {state.status === 'error' && <AdminError error={state.error} />}
      {state.status === 'ok' && (
        <>
          <p className={styles.muted}>
            {state.data.total === 0
              ? 'No generated explanations match these filters.'
              : `Showing ${offset + 1}–${offset + state.data.items.length} of ${state.data.total}.`}
          </p>
          {state.data.items.length > 0 && (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Source</th>
                  <th>Intent</th>
                  <th>Query</th>
                  <th>Draft</th>
                </tr>
              </thead>
              <tbody>
                {state.data.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <Link to={`/admin/audit/${item.id}`}>
                        {new Date(item.createdAt).toLocaleString()}
                      </Link>
                    </td>
                    <td>{item.source}</td>
                    <td>{item.intent}</td>
                    <td>{item.queryPreview}</td>
                    <td>
                      {item.promotedPageId !== null ? (
                        <Link to={`/admin/pages/${item.promotedPageId}`}>
                          page #{item.promotedPageId}
                        </Link>
                      ) : (
                        <span className={styles.muted}>—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className={styles.toolbar}>
            <button
              type="button"
              className={`${styles.button} ${styles.secondary}`}
              disabled={offset === 0}
              onClick={() => set({ offset: String(Math.max(0, offset - PAGE_SIZE)) })}
            >
              Newer
            </button>
            <button
              type="button"
              className={`${styles.button} ${styles.secondary}`}
              disabled={offset + PAGE_SIZE >= state.data.total}
              onClick={() => set({ offset: String(offset + PAGE_SIZE) })}
            >
              Older
            </button>
          </div>
        </>
      )}
    </>
  );
}
