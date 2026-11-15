import type { WikiPageResponse } from '@legaltl/shared';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ErrorNotice } from '../components/ErrorNotice';
import { TopBar } from '../components/TopBar';
import { WikiRenderer } from '../components/WikiRenderer';
import { api, UiError } from '../lib/api';
import styles from './Wiki.module.css';

type Load = { slug: string } & (
  | { status: 'loading' }
  | { status: 'ok'; page: WikiPageResponse }
  | { status: 'error'; error: UiError }
);

/** /wiki/:slug: one published page with WIKI_DISCLAIMER (§9). */
export function WikiPage() {
  const { slug = '' } = useParams();
  const [loaded, setLoaded] = useState<Load | null>(null);
  // A result for a previous slug counts as still loading.
  const load: Load = loaded?.slug === slug ? loaded : { slug, status: 'loading' };

  useEffect(() => {
    const controller = new AbortController();
    api
      .wikiPage(slug, controller.signal)
      .then((page) => setLoaded({ slug, status: 'ok', page }))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setLoaded({ slug, status: 'error', error: UiError.from(err) });
        }
      });
    return () => controller.abort();
  }, [slug]);

  // Scroll to #section once the page has rendered (the browser tried before it existed).
  useEffect(() => {
    if (load.status !== 'ok' || !window.location.hash) return;
    const raw = window.location.hash.slice(1);
    let id = raw;
    try {
      id = decodeURIComponent(raw);
    } catch {
      // Malformed percent-encoding: look the hash up as written.
    }
    document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, [load.status, slug]);

  return (
    <>
      <TopBar />
      <main className={styles.page}>
        <nav className={styles.crumbs}>
          <Link to="/wiki">← All pages</Link>
        </nav>
        {load.status === 'loading' && <p>Loading…</p>}
        {load.status === 'error' && <ErrorNotice error={load.error} />}
        {load.status === 'ok' && (
          <article>
            <h1>{load.page.title}</h1>
            <WikiRenderer disclaimerMd={load.page.disclaimerMd} markdown={load.page.markdown} />
          </article>
        )}
      </main>
    </>
  );
}
