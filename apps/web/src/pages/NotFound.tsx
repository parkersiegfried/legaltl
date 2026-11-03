import { Link } from 'react-router';
import styles from './Wiki.module.css';

/** Any URL the app does not know. */
export function NotFound() {
  return (
    <main className={styles.page}>
      <h1>Page not found</h1>
      <p>There is nothing at this address.</p>
      <p>
        <Link to="/translate">Open the translator</Link> or <Link to="/wiki">browse the wiki</Link>.
      </p>
    </main>
  );
}

/** Shown instead of a blank page when rendering fails somewhere unexpected. */
export function CrashNotice({ error }: { error: Error }) {
  return (
    <main className={styles.page} role="alert">
      <h1>Something went wrong</h1>
      <p>This page stopped working: {error.message}</p>
      <p>
        <button type="button" onClick={() => window.location.reload()}>
          Reload the page
        </button>{' '}
        If you had a document open, reload within a minute to get it back.
      </p>
    </main>
  );
}
