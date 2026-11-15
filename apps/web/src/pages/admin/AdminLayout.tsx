import { NavLink, Outlet, useNavigate } from 'react-router';
import { adminApi } from '../../lib/adminApi';
import { useLoad } from '../../lib/useLoad';
import { AdminError } from './AdminError';
import styles from './Admin.module.css';

const navClass = ({ isActive }: { isActive: boolean }) =>
  `${styles.navLink} ${isActive ? styles.navLinkActive : ''}`;

/** Admin shell: checks the login, then shows the navigation and the current admin page. */
export function AdminLayout() {
  const navigate = useNavigate();
  const { state } = useLoad('me', () => adminApi.me());
  if (state.status === 'loading') return <p className={styles.main}>Loading…</p>;
  if (state.status === 'error') {
    return (
      <div className={styles.main}>
        <AdminError error={state.error} />
      </div>
    );
  }
  return (
    <div className={styles.layout}>
      <nav className={styles.nav} aria-label="Admin">
        <span className={styles.brand}>Legalese Translator admin</span>
        <NavLink to="/admin/pages" className={navClass}>
          Pages
        </NavLink>
        <NavLink to="/admin/vocabulary" className={navClass}>
          Vocabulary
        </NavLink>
        <NavLink to="/admin/audit" className={navClass}>
          Audit log
        </NavLink>
        <NavLink to="/admin/tutorial" className={navClass}>
          Tutorial
        </NavLink>
        <NavLink to="/admin/messages" className={navClass}>
          Messages
        </NavLink>
        <span className={styles.spacer} />
        <a href="/wiki" target="_blank" rel="noopener" className={styles.navLink}>
          Public wiki
        </a>
        <button
          type="button"
          className={`${styles.button} ${styles.secondary}`}
          onClick={() => void adminApi.logout().finally(() => navigate('/admin/login'))}
        >
          Sign out
        </button>
      </nav>
      <main className={styles.main}>
        <Outlet />
      </main>
    </div>
  );
}
