import { randomBytes } from 'node:crypto';
import type {
  ApiError,
  AppConfig,
  DocumentInfo,
  DocumentKind,
  SessionStatusResponse,
} from '@legaltl/shared';
import type { SessionDocuments } from '../pipeline/query';
import type { PipelineLogger } from '../pipeline/stageLog';

/** A validated, extracted document. Held in memory only, never written to disk or logs (§8.4). */
export interface StoredDocument {
  kind: DocumentKind;
  /** The bytes the client should render: the upload, or the OCR'd PDF. */
  bytes: Uint8Array;
  text: string;
  pageCount: number;
  ocr: boolean;
}

export type DocumentState =
  | { status: 'empty' }
  | { status: 'processing'; info: DocumentInfo }
  | { status: 'ready'; document: StoredDocument }
  | { status: 'failed'; info: DocumentInfo; error: ApiError };

export type PurgeReason = 'expired' | 'closed' | 'shutdown';

/** Identifies one upload; only the newest committed upload may change the session's document. */
export interface UploadTicket {
  sessionId: string;
  seq: number;
  /** Aborted when the session is purged or a newer upload is committed: stop extracting. */
  signal: AbortSignal;
}

interface Session {
  id: string;
  state: DocumentState;
  expiryTimer: NodeJS.Timeout;
  closeTimer: NodeJS.Timeout | null;
  /** Running OCR job for the committed upload, aborted when the document is replaced or purged. */
  job: AbortController | null;
  uploadSeq: number;
  committedSeq: number;
  /** Uploads begun but not yet committed or ended, by seq. */
  pending: Map<number, AbortController>;
}

export interface SessionStoreOptions {
  settings: AppConfig['session'];
  log: PipelineLogger;
}

export function documentInfo(document: StoredDocument): DocumentInfo {
  return { kind: document.kind, pageCount: document.pageCount, ocr: document.ocr };
}

/**
 * In-memory session store (§8.4). Documents live only in this Map. A session is purged when no
 * heartbeat arrives for `expireAfterSeconds`, or `closeGraceSeconds` after a close beacon unless a
 * heartbeat arrives first (so a page reload keeps the session).
 */
export class SessionStore implements SessionDocuments {
  private readonly sessions = new Map<string, Session>();
  private readonly settings: AppConfig['session'];
  private readonly log: PipelineLogger;

  constructor({ settings, log }: SessionStoreOptions) {
    this.settings = settings;
    this.log = log;
  }

  get size(): number {
    return this.sessions.size;
  }

  has(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  create(): string {
    const id = randomBytes(16).toString('hex');
    this.sessions.set(id, {
      id,
      state: { status: 'empty' },
      expiryTimer: this.expiryTimer(id),
      closeTimer: null,
      job: null,
      uploadSeq: 0,
      committedSeq: 0,
      pending: new Map(),
    });
    this.log.info({ sessionId: id }, 'session.created');
    return id;
  }

  /** Keep the session alive and cancel a pending close. Returns false for an unknown session. */
  heartbeat(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    clearTimeout(session.expiryTimer);
    session.expiryTimer = this.expiryTimer(sessionId);
    if (session.closeTimer) {
      clearTimeout(session.closeTimer);
      session.closeTimer = null;
      this.log.info({ sessionId }, 'session.close_cancelled');
    }
    return true;
  }

  /** Schedule a purge in `closeGraceSeconds`. Returns false for an unknown session. */
  close(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    session.closeTimer ??= unref(
      setTimeout(() => this.purge(sessionId, 'closed'), this.settings.closeGraceSeconds * 1000),
    );
    return true;
  }

  /** Delete the session and its document. Logs the ID and reason only, never content. */
  purge(sessionId: string, reason: PurgeReason): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    clearTimeout(session.expiryTimer);
    if (session.closeTimer) clearTimeout(session.closeTimer);
    session.job?.abort();
    for (const upload of session.pending.values()) upload.abort();
    session.pending.clear();
    this.sessions.delete(sessionId);
    this.log.info({ sessionId, reason }, 'session.purged');
  }

  /** Purge every session (server shutdown). */
  purgeAll(): void {
    for (const id of [...this.sessions.keys()]) this.purge(id, 'shutdown');
  }

  state(sessionId: string): DocumentState | undefined {
    return this.sessions.get(sessionId)?.state;
  }

  status(sessionId: string): SessionStatusResponse | undefined {
    const state = this.state(sessionId);
    if (!state) return undefined;
    switch (state.status) {
      case 'empty':
        return { status: 'empty' };
      case 'processing':
        return { status: 'processing', document: state.info };
      case 'ready':
        return { status: 'ready', document: documentInfo(state.document) };
      case 'failed':
        return { status: 'failed', document: state.info, error: state.error };
    }
  }

  /** The ready document, or null when there is none (yet); undefined for an unknown session. */
  getDocument(sessionId: string): StoredDocument | null | undefined {
    const state = this.state(sessionId);
    if (!state) return undefined;
    return state.status === 'ready' ? state.document : null;
  }

  getDocumentText(sessionId: string): string | null | undefined {
    const document = this.getDocument(sessionId);
    return document === undefined ? undefined : (document?.text ?? null);
  }

  /** Start an upload. Nothing changes until the upload is committed. Call `endUpload` after. */
  beginUpload(sessionId: string): UploadTicket | undefined {
    const session = this.sessions.get(sessionId);
    if (!session) return undefined;
    session.uploadSeq += 1;
    const controller = new AbortController();
    session.pending.set(session.uploadSeq, controller);
    return { sessionId, seq: session.uploadSeq, signal: controller.signal };
  }

  /** Forget an upload that finished (committed or not). */
  endUpload(ticket: UploadTicket): void {
    this.sessions.get(ticket.sessionId)?.pending.delete(ticket.seq);
  }

  /**
   * Replace the session's document with an accepted upload (§3.1): the previous document, or a
   * running OCR job, is dropped. Returns false, changing nothing, when the session is gone or a
   * newer upload was already committed. A `processing` commit gets an AbortSignal for its job.
   */
  commitUpload(
    ticket: UploadTicket,
    state: Extract<DocumentState, { status: 'ready' | 'processing' }>,
  ): { signal: AbortSignal | null } | false {
    const session = this.sessions.get(ticket.sessionId);
    if (!session || ticket.seq < session.committedSeq) return false;
    session.job?.abort();
    // Older uploads still being read can no longer be committed: stop their work.
    for (const [seq, upload] of session.pending) {
      if (seq < ticket.seq) {
        upload.abort();
        session.pending.delete(seq);
      }
    }
    const replaced = session.state.status !== 'empty';
    session.committedSeq = ticket.seq;
    session.state = state;
    session.job = state.status === 'processing' ? new AbortController() : null;
    if (replaced) this.log.info({ sessionId: session.id }, 'session.document_replaced');
    return { signal: session.job?.signal ?? null };
  }

  /**
   * Finish the OCR job of a committed upload. Ignored (returns false) when the session is gone or
   * the upload has since been replaced.
   */
  finishProcessing(
    ticket: UploadTicket,
    state: Extract<DocumentState, { status: 'ready' | 'failed' }>,
  ): boolean {
    const session = this.sessions.get(ticket.sessionId);
    if (!session || session.committedSeq !== ticket.seq || session.state.status !== 'processing') {
      return false;
    }
    session.state = state;
    session.job = null;
    return true;
  }

  private expiryTimer(sessionId: string): NodeJS.Timeout {
    return unref(
      setTimeout(() => this.purge(sessionId, 'expired'), this.settings.expireAfterSeconds * 1000),
    );
  }
}

function unref(timer: NodeJS.Timeout): NodeJS.Timeout {
  timer.unref();
  return timer;
}
