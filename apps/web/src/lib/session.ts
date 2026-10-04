import { api, UiError } from './api';

const STORAGE_KEY = 'legaltl.sessionId';

function readStoredId(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeId(id: string): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Without sessionStorage a reload starts a new session; the old one expires on its own.
  }
}

export interface SessionCallbacks {
  /** A (new or resumed) session is ready. */
  onReady(sessionId: string): void;
  /**
   * The server no longer knows the session (it expired, e.g. after the computer slept), so a new
   * one was started and the server-side document is gone.
   */
  onReplaced(sessionId: string): void;
  onError(error: UiError): void;
}

/**
 * The browser side of §8.4. The session ID lives in `sessionStorage` (per tab, cleared when the
 * tab closes). A heartbeat runs every `heartbeatSeconds`; on `pagehide` a close beacon asks the
 * server to purge the session after its grace period, which the next heartbeat cancels if the
 * page was only reloaded.
 */
export class SessionClient {
  private sessionId: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private readonly callbacks: SessionCallbacks;

  constructor(callbacks: SessionCallbacks) {
    this.callbacks = callbacks;
  }

  get id(): string | null {
    return this.sessionId;
  }

  /** Resume the tab's session, or create one. Call `stop()` to detach. */
  async start(): Promise<void> {
    window.addEventListener('pagehide', this.onPageHide);
    window.addEventListener('pageshow', this.onPageShow);
    try {
      const stored = readStoredId();
      if (stored) {
        try {
          const { heartbeatSeconds } = await api.heartbeat(stored);
          this.ready(stored, heartbeatSeconds);
          return;
        } catch (err) {
          if (!(err instanceof UiError && err.code === 'SESSION_NOT_FOUND')) throw err;
        }
      }
      await this.createSession('ready');
    } catch (err) {
      if (!this.stopped) this.callbacks.onError(UiError.from(err));
    }
  }

  /** Detach timers and listeners. Does not close the server session. */
  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    window.removeEventListener('pagehide', this.onPageHide);
    window.removeEventListener('pageshow', this.onPageShow);
  }

  private async createSession(kind: 'ready' | 'replaced'): Promise<void> {
    const { sessionId, heartbeatSeconds } = await api.createSession();
    storeId(sessionId);
    this.ready(sessionId, heartbeatSeconds, kind);
  }

  private ready(sessionId: string, heartbeatSeconds: number, kind: 'ready' | 'replaced' = 'ready') {
    if (this.stopped) return;
    this.sessionId = sessionId;
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => void this.beat(), heartbeatSeconds * 1000);
    if (kind === 'ready') this.callbacks.onReady(sessionId);
    else this.callbacks.onReplaced(sessionId);
  }

  private async beat(): Promise<void> {
    const id = this.sessionId;
    if (!id || this.stopped) return;
    try {
      await api.heartbeat(id);
    } catch (err) {
      if (this.stopped) return;
      if (err instanceof UiError && err.code === 'SESSION_NOT_FOUND') {
        try {
          await this.createSession('replaced');
        } catch (createErr) {
          this.callbacks.onError(UiError.from(createErr));
        }
      }
      // Other failures (server briefly down) are retried by the next heartbeat.
    }
  }

  private readonly onPageHide = () => {
    if (this.sessionId) api.closeBeacon(this.sessionId);
  };

  // Back from the back/forward cache: heartbeat at once to cancel the close beacon's purge.
  private readonly onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) void this.beat();
  };
}
