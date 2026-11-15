import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { WikiRenderer } from '../../components/WikiRenderer';
import { UiError } from '../../lib/api';
import { adminApi } from '../../lib/adminApi';
import { useLoad } from '../../lib/useLoad';
import { AdminError } from './AdminError';
import styles from './Admin.module.css';

/** /admin/audit/:id: every field of one record, and "Promote to draft" (§9). */
export function AuditDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { state } = useLoad(`audit:${id}`, async () => ({
    record: await adminApi.auditRecord(Number(id)),
    messages: await adminApi.messages(),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);

  if (state.status === 'loading') return <p>Loading…</p>;
  if (state.status === 'error') return <AdminError error={state.error} />;
  const { record, messages } = state.data;

  const promote = async () => {
    setBusy(true);
    setError(null);
    try {
      const { pageId, droppedTags } = await adminApi.promote(record.id);
      void navigate(`/admin/pages/${pageId}`, { state: { droppedTags } });
    } catch (err) {
      setError(UiError.from(err));
      setBusy(false);
    }
  };

  const field = (label: string, value: React.ReactNode) => (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );

  return (
    <>
      <p>
        <Link to="/admin/audit">← Audit log</Link>
      </p>
      <h1>Audit record #{record.id}</h1>
      <div className={styles.toolbar}>
        {record.promotedPageId !== null ? (
          <Link to={`/admin/pages/${record.promotedPageId}`} className={styles.button}>
            Open draft page #{record.promotedPageId}
          </Link>
        ) : (
          <button
            type="button"
            className={styles.button}
            disabled={busy}
            onClick={() => void promote()}
          >
            Promote to draft
          </button>
        )}
      </div>
      {error && <AdminError error={error} />}
      <dl className={styles.grid2}>
        {field('Created', new Date(record.createdAt).toLocaleString())}
        {field('Request ID', <code>{record.requestId}</code>)}
        {field('Source', record.source)}
        {field('Intent', record.intent)}
        {field('Tags', record.tags.join(', ') || '—')}
        {field('Classifier model', record.classifierModel)}
        {field('Generator model', record.generatorModel)}
        {field(
          'Prompt versions',
          Object.entries(record.promptVersions)
            .map(([k, v]) => `${k}: ${v}`)
            .join(', '),
        )}
      </dl>
      <h2>Query</h2>
      <pre className={styles.pre}>{record.queryText}</pre>
      <h2>Excerpt</h2>
      {record.excerpt === null ? (
        <p className={styles.muted}>None (chat question).</p>
      ) : (
        <pre className={styles.pre}>{record.excerpt}</pre>
      )}
      <h2>Output</h2>
      <p className={styles.muted}>Shown with the current disclaimer from the Messages tab.</p>
      <div className={styles.preview}>
        <WikiRenderer disclaimerMd={messages.disclaimerMd} markdown={record.outputMd} />
      </div>
      <details>
        <summary>Markdown source</summary>
        <pre className={styles.pre}>{record.outputMd}</pre>
      </details>
    </>
  );
}
