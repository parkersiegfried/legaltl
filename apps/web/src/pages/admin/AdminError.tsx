import { Navigate, useLocation } from 'react-router';
import { ErrorNotice } from '../../components/ErrorNotice';
import type { UiError } from '../../lib/api';

/**
 * Shows an admin API error. An expired or missing login goes to the sign-in page, unless
 * `keepPage` is set (an action on a form that may hold unsaved changes): then the page stays as
 * it is and offers sign-in in a new tab, after which the action can be retried.
 */
export function AdminError({ error, keepPage = false }: { error: UiError; keepPage?: boolean }) {
  const location = useLocation();
  if (error.code === 'UNAUTHORIZED') {
    if (!keepPage)
      return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
    return (
      <>
        <ErrorNotice error={error} />
        <p>
          Your sign-in has ended. Nothing on this page was lost:{' '}
          <a href="/admin/login" target="_blank" rel="noopener">
            sign in again in a new tab
          </a>
          , then come back and try again.
        </p>
      </>
    );
  }
  return <ErrorNotice error={error} />;
}
