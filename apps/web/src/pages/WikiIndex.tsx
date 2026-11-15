import type { WikiIndexResponse } from '@legaltl/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ErrorNotice } from '../components/ErrorNotice';
import { TopBar } from '../components/TopBar';
import { api, UiError } from '../lib/api';
import styles from './Wiki.module.css';

type Load =
  | { status: 'loading' }
  | { status: 'ok'; index: WikiIndexResponse }
  | { status: 'error'; error: UiError };

function PageList({ pages, links }: { pages: WikiIndexResponse['untagged']; links: boolean }) {
  return (
    <ul className={styles.pageList}>
      {pages.map((p) => (
        <li key={p.slug}>{links ? <Link to={`/wiki/${p.slug}`}>{p.title}</Link> : p.title}</li>
      ))}
    </ul>
  );
}

/**
 * The wiki index's content: pages grouped by dimension, then tag. Without `links`, page titles are
 * plain text (the tutorial's mock wiki view, §12.3).
 */
export function WikiIndexList({
  index,
  links = true,
}: {
  index: WikiIndexResponse;
  links?: boolean;
}) {
  if (index.dimensions.length === 0 && index.untagged.length === 0) {
    return <p>No pages have been published yet.</p>;
  }
  return (
    <>
      {index.dimensions.map((dim) => (
        <section key={dim.key} className={styles.dimension}>
          <h2 className={styles.dimensionLabel}>{dim.label}</h2>
          {dim.tags.map((tag) => (
            <div key={tag.key} className={styles.tagGroup}>
              <h3 className={styles.tag}>{tag.label}</h3>
              <PageList pages={tag.pages} links={links} />
            </div>
          ))}
        </section>
      ))}
      {index.untagged.length > 0 && (
        <section className={styles.dimension}>
          <h2 className={styles.dimensionLabel}>Other pages</h2>
          <PageList pages={index.untagged} links={links} />
        </section>
      )}
    </>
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
    <>
      <TopBar />
      <main className={styles.page}>
        <h1>Wiki</h1>
        {load.status === 'loading' && <p>Loading…</p>}
        {load.status === 'error' && <ErrorNotice error={load.error} />}
        {load.status === 'ok' && <WikiIndexList index={load.index} />}
      </main>
    </>
  );
}
