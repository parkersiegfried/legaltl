import { isExternalButtonLink, type LandingContent } from '@legaltl/shared';
import { Link } from 'react-router';
import { AsciiGlobe } from '../components/AsciiGlobe';
import { ErrorNotice } from '../components/ErrorNotice';
import { TopBar } from '../components/TopBar';
import { WikiRenderer } from '../components/WikiRenderer';
import { api } from '../lib/api';
import { parseHeadline } from '../lib/headline';
import { useLoad } from '../lib/useLoad';
import styles from './Landing.module.css';

/**
 * The admin-set third button (§12.2): hidden until both its label and link are set; another site
 * opens in a new tab. The link was validated on save (app path or http(s) URL only).
 */
function ThirdButton({ label, link }: { label: string; link: string }) {
  if (!label || !link) return null;
  if (isExternalButtonLink(link)) {
    return (
      <a href={link} target="_blank" rel="noopener noreferrer" className={styles.button}>
        {label}
      </a>
    );
  }
  return (
    <Link to={link} className={styles.button}>
      {label}
    </Link>
  );
}

/** The headline, with its `*text*` words in the italic serif accent face (§12.2). Text only. */
export function Headline({ text }: { text: string }) {
  return (
    <h1 className={styles.headline}>
      {parseHeadline(text).map((segment, i) =>
        segment.accent ? (
          <em key={i} className={styles.accent}>
            {segment.text}
          </em>
        ) : (
          segment.text
        ),
      )}
    </h1>
  );
}

/**
 * The landing page's content, as an admin last saved it (§12.2), in front of the globe, which runs
 * off the bottom-right corner of the window (§13.4).
 */
export function LandingView({ landing }: { landing: LandingContent }) {
  return (
    <>
      <AsciiGlobe />
      <div className={styles.text}>
        <Headline text={landing.headline} />
        {landing.introMd.trim() && (
          <div className={styles.intro}>
            <WikiRenderer disclaimerMd={null} markdown={landing.introMd} />
          </div>
        )}
        <div className={styles.actions}>
          <Link to="/translate" className={styles.button}>
            {landing.translatorButtonLabel}
          </Link>
          <Link to="/tutorial" className={styles.button}>
            {landing.tutorialButtonLabel}
          </Link>
          <ThirdButton label={landing.thirdButtonLabel} link={landing.thirdButtonLink} />
        </div>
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
    <>
      <TopBar />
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
    </>
  );
}
