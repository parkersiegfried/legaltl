import { useEffect, useRef } from 'react';
import type { SidebarContent } from '../lib/routeResult';
import { ErrorBoundary } from './ErrorBoundary';
import styles from './Sidebar.module.css';
import { WikiRenderer } from './WikiRenderer';

export interface SidebarProps {
  content: SidebarContent | null;
  open: boolean;
  onToggle: () => void;
}

/** Right sidebar: a wiki page scrolled to the matched section, or a generated explanation. */
export function Sidebar({ content, open, onToggle }: SidebarProps) {
  const bodyRef = useRef<HTMLDivElement>(null);

  // Scroll on every new result (each has its own requestId), even if it is the same page.
  const anchor = content?.kind === 'wiki' ? content.sectionAnchor : null;
  const requestId = content?.requestId;
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || !open) return;
    const target = anchor ? body.querySelector(`#${CSS.escape(anchor)}`) : null;
    if (target) target.scrollIntoView({ block: 'start' });
    else body.scrollTop = 0;
  }, [anchor, requestId, open]);

  if (!open) {
    return (
      <aside
        className={`${styles.sidebar} ${styles.collapsed}`}
        aria-label="Explanation sidebar"
        data-tutorial-area="sidebar"
      >
        <button type="button" className={styles.toggle} onClick={onToggle} title="Show sidebar">
          «
        </button>
      </aside>
    );
  }

  return (
    <aside className={styles.sidebar} aria-label="Explanation sidebar" data-tutorial-area="sidebar">
      <header className={styles.header}>
        <h2 className={styles.title}>
          {content ? (content.kind === 'wiki' ? content.title : 'Explanation') : 'Explanations'}
        </h2>
        {content?.kind === 'wiki' && (
          <a
            className={styles.link}
            href={`/wiki/${content.slug}${content.sectionAnchor ? `#${content.sectionAnchor}` : ''}`}
            target="_blank"
            rel="noopener"
          >
            Open in wiki
          </a>
        )}
        <button type="button" className={styles.toggle} onClick={onToggle} title="Hide sidebar">
          »
        </button>
      </header>
      <div className={styles.body} ref={bodyRef}>
        {content ? (
          // A result that cannot be displayed stays in the sidebar; the rest of the app keeps
          // working (and keeps the session alive).
          <ErrorBoundary
            key={content.requestId}
            fallback={(err) => (
              <p className={styles.empty} role="alert">
                This explanation could not be displayed ({err.message}). Try asking again.
              </p>
            )}
          >
            <WikiRenderer
              disclaimerMd={content.disclaimerMd}
              markdown={content.markdown}
              stickyDisclaimer
              newTabLinks
            />
          </ErrorBoundary>
        ) : (
          <p className={styles.empty}>
            Highlight text in the document, or ask a question in the chat. Explanations open here.
          </p>
        )}
      </div>
    </aside>
  );
}
