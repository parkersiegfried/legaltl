import type { WikiIndexResponse } from '@legaltl/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ErrorNotice } from '../components/ErrorNotice';
import { api, UiError } from '../lib/api';
import styles from './Wiki.module.css';

type Load =
  | { status: 'loading' }
  | { status: 'ok'; index: WikiIndexResponse }
  | { status: 'error'; error: UiError };

function PageList({ pages }: { pages: WikiIndexResponse['untagged'] }) {
  return (
    <ul>
      {pages.map((p) => (
        <li key={p.slug}>
          <Link to={`/wiki/${p.slug}`}>{p.title}</Link>
        </li>
      ))}
    </ul>
  );
}

/** /wiki: published pages grouped by dimension, then tag (§9). */
export function WikiIndex() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    api
      .wikiIndex(controller.signal)
      .then((index) => setLoad({ status: 'ok', index }))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoad({ status: 'error', error: UiError.from(err) });
      });
    return () => controller.abort();
  }, []);

  return (
    <main className={styles.page}>
      <nav className={styles.crumbs}>
        <Link to="/">Home</Link>
      </nav>
      <h1>Wiki</h1>
      {load.status === 'loading' && <p>Loading…</p>}
      {load.status === 'error' && <ErrorNotice error={load.error} />}
      {load.status === 'ok' &&
        (load.index.dimensions.length === 0 && load.index.untagged.length === 0 ? (
          <p>No pages have been published yet.</p>
        ) : (
          <>
            {load.index.dimensions.map((dim) => (
              <section key={dim.key}>
                <h2>{dim.label}</h2>
                {dim.tags.map((tag) => (
                  <div key={tag.key}>
                    <h3>{tag.label}</h3>
                    <PageList pages={tag.pages} />
                  </div>
                ))}
              </section>
            ))}
            {load.index.untagged.length > 0 && (
              <section>
                <h2>Other pages</h2>
                <PageList pages={load.index.untagged} />
              </section>
            )}
          </>
        ))}
    </main>
  );
}
