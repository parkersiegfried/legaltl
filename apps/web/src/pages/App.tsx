import { healthResponseSchema } from '@legaltl/shared';
import { useEffect, useState } from 'react';
import styles from './App.module.css';

type ServerStatus = 'checking' | 'ok' | 'unreachable';

// Placeholder shell until Phase 5 builds the real layout.
export function App() {
  const [status, setStatus] = useState<ServerStatus>('checking');

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/health', { signal: controller.signal })
      .then(async (res) => {
        healthResponseSchema.parse(await res.json());
        setStatus('ok');
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          console.error(err);
          setStatus('unreachable');
        }
      });
    return () => controller.abort();
  }, []);

  return (
    <main className={styles.shell}>
      <h1>Legalese Translator</h1>
      <p>Server: {status}</p>
    </main>
  );
}
