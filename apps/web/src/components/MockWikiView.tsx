import type { WikiIndexResponse } from '@legaltl/shared';
import type { Load } from '../lib/useLoad';
import { WikiIndexList } from '../pages/WikiIndex';
import { ErrorNotice } from './ErrorNotice';
import styles from './MockWikiView.module.css';

/** Step 5: the public wiki's index, live, shown in place and not clickable (§12.3). */
export function MockWikiView({ index }: { index: Load<WikiIndexResponse> }) {
  return (
    <div className={styles.wiki} data-tutorial-area="wiki" inert>
      <div className={styles.bar}>
        <span className={styles.address}>/wiki</span>
      </div>
      <div className={styles.page}>
        <h1>Wiki</h1>
        {index.status === 'loading' && <p>Loading…</p>}
        {index.status === 'error' && <ErrorNotice error={index.error} />}
        {index.status === 'ok' && <WikiIndexList index={index.data} links={false} />}
      </div>
    </div>
  );
}
