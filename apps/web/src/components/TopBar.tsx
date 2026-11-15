import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import styles from './TopBar.module.css';

export type TabKey = 'home' | 'translator' | 'tutorial' | 'wiki';

export const TABS: readonly { key: TabKey; label: string; to: string }[] = [
  { key: 'home', label: 'Home', to: '/' },
  { key: 'translator', label: 'Translator', to: '/translate' },
  { key: 'tutorial', label: 'Tutorial', to: '/tutorial' },
  { key: 'wiki', label: 'Wiki', to: '/wiki' },
];

/** The tab marked active on a route (§12.1); a wiki page view marks Wiki. Null elsewhere. */
export function activeTab(pathname: string): TabKey | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (path === '/') return 'home';
  if (path === '/translate') return 'translator';
  if (path === '/tutorial') return 'tutorial';
  if (path === '/wiki' || path.startsWith('/wiki/')) return 'wiki';
  return null;
}

export interface TopBarProps {
  /**
   * The translator's tabs: leaving is a full page load, which ends the session like closing the
   * tab (§8.4), and the wiki opens in a new tab so the open document is kept.
   */
  translator?: boolean;
  /** Shown at the right end of the bar, e.g. the translator's file picker (§13.1). */
  children?: ReactNode;
}

/** The site tabs shown at the top of every public page (§12.1, §13.1). */
export function TopBar({ translator = false, children }: TopBarProps) {
  const active = activeTab(useLocation().pathname);
  return (
    <header className={styles.bar}>
      <nav aria-label="Site" className={styles.tabs}>
        {TABS.map((tab) => {
          const current = tab.key === active;
          const props = {
            className: `${styles.tab} ${current ? styles.active : ''}`,
            'aria-current': current ? ('page' as const) : undefined,
          };
          if (!translator) {
            return (
              <Link key={tab.key} to={tab.to} {...props}>
                {tab.label}
              </Link>
            );
          }
          const newTab = tab.key === 'wiki';
          return (
            <a
              key={tab.key}
              href={tab.to}
              {...props}
              {...(newTab && { target: '_blank', rel: 'noopener' })}
            >
              {tab.label}
            </a>
          );
        })}
      </nav>
      {children && <div className={styles.actions}>{children}</div>}
    </header>
  );
}
