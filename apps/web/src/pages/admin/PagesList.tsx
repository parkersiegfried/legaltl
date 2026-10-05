import { PAGE_STATUSES, SCOPES, type PageStatus, type Scope } from '@legaltl/shared';
import { Link, useSearchParams } from 'react-router';
import { adminApi } from '../../lib/adminApi';
import { useLoad } from '../../lib/useLoad';
import { AdminError } from './AdminError';
import styles from './Admin.module.css';

const date = (ms: number) => new Date(ms).toLocaleString();

/** /admin/pages: wiki pages with status and scope filters (§9). */
export function PagesList() {
  const [params, setParams] = useSearchParams();
  const status = (PAGE_STATUSES as readonly string[]).includes(params.get('status') ?? '')
    ? (params.get('status') as PageStatus)
    : undefined;
  const scope = (SCOPES as readonly string[]).includes(params.get('scope') ?? '')
    ? (params.get('scope') as Scope)
    : undefined;
  const { state } = useLoad(`pages:${status}:${scope}`, () => adminApi.pages({ status, scope }));
  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <>
      <h1>Pages</h1>
      <div className={styles.toolbar}>
        <label className={styles.field}>
          Status
          <select value={status ?? ''} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">All</option>
            {PAGE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          Scope
          <select value={scope ?? ''} onChange={(e) => setFilter('scope', e.target.value)}>
            <option value="">All</option>
            {SCOPES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <span className={styles.spacer} />
        <Link to="/admin/pages/new" className={styles.button}>
          New page
        </Link>
      </div>
      {state.status === 'loading' && <p>Loading…</p>}
      {state.status === 'error' && <AdminError error={state.error} />}
      {state.status === 'ok' &&
        (state.data.pages.length === 0 ? (
          <p className={styles.muted}>No pages match these filters.</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Title</th>
                <th>Slug</th>
                <th>Scope</th>
                <th>Status</th>
                <th>Tags</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {state.data.pages.map((page) => (
                <tr key={page.id}>
                  <td>
                    <Link to={`/admin/pages/${page.id}`}>{page.title}</Link>
                  </td>
                  <td className={styles.muted}>{page.slug}</td>
                  <td>{page.scope}</td>
                  <td>{page.status}</td>
                  <td className={styles.muted}>{page.tags.join(', ') || '—'}</td>
                  <td className={styles.muted}>{date(page.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
    </>
  );
}
