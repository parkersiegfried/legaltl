import { Navigate, useLocation } from 'react-router';
import { ErrorNotice } from '../../components/ErrorNotice';
import type { UiError } from '../../lib/api';

/** Shows an admin API error; an expired or missing login goes to the sign-in page instead. */
export function AdminError({ error }: { error: UiError }) {
  const location = useLocation();
  if (error.code === 'UNAUTHORIZED') {
    return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  }
  return <ErrorNotice error={error} />;
}
