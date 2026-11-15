import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ErrorNotice } from '../../components/ErrorNotice';
import { UiError } from '../../lib/api';
import { adminApi } from '../../lib/adminApi';
import styles from './Admin.module.css';

/** /admin/login: the shared admin password (§9). */
export function AdminLogin() {
  const navigate = useNavigate();
  const location = useLocation();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const from = (location.state as { from?: string } | null)?.from ?? '/admin/pages';

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await adminApi.login(password);
      void navigate(from.startsWith('/admin') ? from : '/admin/pages', { replace: true });
    } catch (err) {
      setError(UiError.from(err));
      setBusy(false);
    }
  };

  return (
    <main className={styles.loginPage}>
      <form
        className={styles.login}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h1>Admin sign-in</h1>
        <label className={styles.field}>
          Password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
          />
        </label>
        <button type="submit" className={styles.button} disabled={busy || !password}>
          Sign in
        </button>
        {error && <ErrorNotice error={error} />}
      </form>
    </main>
  );
}
