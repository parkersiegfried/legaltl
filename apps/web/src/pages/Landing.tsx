import type { LandingContent } from '@legaltl/shared';
import { Link } from 'react-router';
import { ErrorNotice } from '../components/ErrorNotice';
import { WikiRenderer } from '../components/WikiRenderer';
import { api } from '../lib/api';
import { useLoad } from '../lib/useLoad';
import styles from './Landing.module.css';

/** The landing page's content, as an admin last saved it (§12.2). */
export function LandingView({ landing }: { landing: LandingContent }) {
  return (
    <>
      <h1 className={styles.headline}>{landing.headline}</h1>
      {landing.introMd.trim() && (
        <div className={styles.intro}>
          <WikiRenderer disclaimerMd={null} markdown={landing.introMd} />
        </div>
      )}
      <div className={styles.actions}>
        <Link to="/translate" className={styles.primary}>
          {landing.translatorButtonLabel}
        </Link>
        <Link to="/tutorial" className={styles.secondary}>
          {landing.tutorialButtonLabel}
        </Link>
      </div>
      {landing.footerMd.trim() && (
        <footer className={styles.footer}>
          <WikiRenderer disclaimerMd={null} markdown={landing.footerMd} />
        </footer>
      )}
    </>
  );
}

/** `/`: the landing page, with the way into the translator and into the tutorial (§12.1). */
export function Landing() {
  const { state, reload } = useLoad('site-content', () => api.siteContent());
  return (
    <main className={styles.page}>
      {state.status === 'loading' && <p className={styles.muted}>Loading…</p>}
      {state.status === 'error' && (
        <>
          <ErrorNotice error={state.error} />
          <p>
            <button type="button" onClick={reload}>
              Try again
            </button>{' '}
            or <Link to="/translate">open the translator</Link>.
          </p>
        </>
      )}
      {state.status === 'ok' && <LandingView landing={state.data.landing} />}
    </main>
  );
}
