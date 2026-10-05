import { api, UiError } from './api';

const STORAGE_KEY = 'legaltl.sessionId';
const LOCK_PREFIX = 'legaltl-session-';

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

/**
 * Per-page ownership of session IDs, held as Web Locks until the page goes away. A duplicated tab
 * inherits a copy of sessionStorage, so it would resume the same session; it finds the lock taken
 * and starts its own session instead. Module-level, so the two clients React StrictMode creates in
 * development share one claim.
 */
const claims = new Map<string, Promise<boolean>>();

/**
 * Lock ownership is advisory: if the Locks API fails or never answers, the tab keeps its stored
 * session (as without the API) rather than hanging.
 */
const LOCK_ANSWER_MS = 1000;

export function claimSession(id: string, { retries = 8, retryMs = 250 } = {}): Promise<boolean> {
  const existing = claims.get(id);
  if (existing) return existing;
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return Promise.resolve(true);
  const tryOnce = () =>
    new Promise<boolean>((resolve) => {
      const unanswered = setTimeout(() => resolve(true), LOCK_ANSWER_MS);
      const answer = (owned: boolean) => {
        clearTimeout(unanswered);
        resolve(owned);
      };
      try {
        locks
          .request(`${LOCK_PREFIX}${id}`, { ifAvailable: true }, (lock) => {
            answer(lock !== null);
            // Hold the lock for the life of the page.
            return lock ? new Promise<never>(() => {}) : undefined;
          })
          .catch(() => answer(true));
      } catch {
        answer(true);
      }
    });
  const claim = (async () => {
    // On reload the old page releases its lock as it unloads; wait up to ~2 s in case that is
    // late, so a reload never mistakes itself for a duplicated tab.
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (await tryOnce()) return true;
      if (attempt < retries) await new Promise((r) => setTimeout(r, retryMs));
    }
    return false;
  })();
  claims.set(id, claim);
  return claim;
}

export interface SessionCallbacks {
  /** A session is ready. `resumed`: it existed before this page loaded (reload), so it may hold a document. */
  onReady(sessionId: string, info: { resumed: boolean }): void;
  /**
   * The server no longer knows the session (it expired, e.g. after the computer slept, or the
   * server restarted), so a new one was started and the server-side document is gone.
   */
  onReplaced(sessionId: string): void;
  /** Reported once per outage; the client keeps retrying. */
  onError(error: UiError): void;
}

const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 30_000;

/**
 * The browser side of §8.4. The session ID lives in `sessionStorage` (per tab, cleared when the
 * tab closes). A heartbeat runs every `heartbeatSeconds`; on `pagehide` a close beacon asks the
 * server to purge the session after its grace period, which the next heartbeat cancels if the
 * page was only reloaded. If the server can't be reached at load, the client keeps retrying.
 */
export class SessionClient {
  private sessionId: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelay = RETRY_MIN_MS;
  private stopped = false;
  private starting: Promise<void> | null = null;
  private renewing: Promise<void> | null = null;
  private beating = false;
  private reportedOutage = false;
  private readonly callbacks: SessionCallbacks;

  constructor(callbacks: SessionCallbacks) {
    this.callbacks = callbacks;
  }

  get id(): string | null {
    return this.sessionId;
  }

  /** Resume the tab's session, or create one; retries until it succeeds. Call `stop()` to detach. */
  async start(): Promise<void> {
    window.addEventListener('pagehide', this.onPageHide);
    window.addEventListener('pageshow', this.onPageShow);
    await this.attempt();
  }

  /** If there is no session yet, try again now instead of waiting for the next retry. */
  retryNow(): Promise<void> {
    if (this.sessionId || this.stopped) return Promise.resolve();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    return this.attempt();
  }

  /** Detach timers and listeners. Does not close the server session. */
  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.timer = null;
    this.retryTimer = null;
    window.removeEventListener('pagehide', this.onPageHide);
    window.removeEventListener('pageshow', this.onPageShow);
  }

  /**
   * Replace `failedId` with a new session after the server reported it unknown. Concurrent calls
   * share one replacement, and a call for an ID that was already replaced does nothing.
   */
  renew(failedId: string): Promise<void> {
    if (this.stopped || this.sessionId !== failedId) return this.renewing ?? Promise.resolve();
    this.renewing ??= this.createSession()
      .then((created) => {
        if (created) this.ready(created.sessionId, created.heartbeatSeconds, 'replaced');
      })
      .catch((err: unknown) => this.report(err))
      .finally(() => {
        this.renewing = null;
      });
    return this.renewing;
  }

  private attempt(): Promise<void> {
    this.starting ??= this.startOnce().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async startOnce(): Promise<void> {
    try {
      const stored = readStoredId();
      if (stored && (await claimSession(stored))) {
        try {
          const { heartbeatSeconds } = await api.heartbeat(stored);
          this.ready(stored, heartbeatSeconds, 'resumed');
          return;
        } catch (err) {
          if (!(err instanceof UiError && err.code === 'SESSION_NOT_FOUND')) throw err;
        }
      }
      const created = await this.createSession();
      if (created) this.ready(created.sessionId, created.heartbeatSeconds, 'new');
    } catch (err) {
      if (this.stopped) return;
      this.report(err);
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        void this.attempt();
      }, this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 2, RETRY_MAX_MS);
    }
  }

  /** POST /api/session; null when this client was stopped meanwhile (the orphan is closed). */
  private async createSession() {
    const created = await api.createSession();
    if (this.stopped) {
      api.closeBeacon(created.sessionId);
      return null;
    }
    storeId(created.sessionId);
    void claimSession(created.sessionId);
    return created;
  }

  private ready(sessionId: string, heartbeatSeconds: number, kind: 'new' | 'resumed' | 'replaced') {
    if (this.stopped) return;
    this.sessionId = sessionId;
    this.reportedOutage = false;
    this.retryDelay = RETRY_MIN_MS;
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => void this.beat(), heartbeatSeconds * 1000);
    if (kind === 'replaced') this.callbacks.onReplaced(sessionId);
    else this.callbacks.onReady(sessionId, { resumed: kind === 'resumed' });
  }

  private report(err: unknown) {
    if (this.stopped || this.reportedOutage) return;
    this.reportedOutage = true;
    this.callbacks.onError(UiError.from(err));
  }

  private async beat(): Promise<void> {
    const id = this.sessionId;
    if (!id || this.stopped || this.beating) return;
    this.beating = true;
    try {
      await api.heartbeat(id);
    } catch (err) {
      if (err instanceof UiError && err.code === 'SESSION_NOT_FOUND') await this.renew(id);
      // Other failures (server briefly down) are retried by the next heartbeat.
    } finally {
      this.beating = false;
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
