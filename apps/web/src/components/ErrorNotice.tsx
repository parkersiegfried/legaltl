import type { UiError } from '../lib/api';
import styles from './ErrorNotice.module.css';

/** An error as the user sees it: always the message, plus the code and requestId when known. */
export function ErrorNotice({ error }: { error: UiError }) {
  return (
    <div role="alert" className={styles.error}>
      <p className={styles.message}>{error.message}</p>
      {(error.code || error.requestId) && (
        <p className={styles.meta}>
          {error.code && (
            <>
              Code: <code>{error.code}</code>
            </>
          )}
          {error.code && error.requestId && ' · '}
          {error.requestId && (
            <>
              Request ID: <code>{error.requestId}</code>
            </>
          )}
        </p>
      )}
    </div>
  );
}
